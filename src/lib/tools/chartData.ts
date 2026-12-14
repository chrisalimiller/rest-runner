import { readPath } from "../testing/jsonPath";
import { listSource } from "./engine";
import { chartIsReady, seriesSlot } from "./chartSpec";
import { readList, type ValueResolver } from "./lists";
import { emptyMessage, responseJson, type EmptyReason } from "./responseValue";
import type { CallResult, ChartAxis, ChartKind, ChartSpec, FieldFormat, ToolBlock, ToolCall } from "./types";
import { firstListAt, formatFieldValue, sortKey, tableRows } from "./view";

/**
 * What a Chart block draws, as plain numbers. `chartView` reads the block's source (a list, through the same readList path a
 * table uses) and turns each item into one point; chartLayout.ts turns those points into geometry. No drawing happens here.
 */

/** How the x values are placed: on a time axis, on a number axis, or one after another (a category per point). */
export type XKind = "time" | "linear" | "category";

export interface ChartSeriesInfo {
  label: string;
  /** Colour slot, 1 to CHART_SLOTS. */
  slot: number;
  format: FieldFormat;
}

export interface ChartPoint {
  /** Milliseconds for a time axis, the number for a number axis, the place (0, 1, 2…) for a category. */
  x: number;
  /** The x value as it reads in a tooltip and the table. */
  xText: string;
  /** One value per series, null where the item has no number there. */
  y: (number | null)[];
}

export interface ChartData {
  kind: ChartKind;
  stacked: boolean;
  xKind: XKind;
  xLabel: string;
  xFormat: FieldFormat;
  series: ChartSeriesInfo[];
  /** In x order for a time or number axis, in list order for categories. */
  points: ChartPoint[];
  /** Items left out because they have no x value. */
  skipped: number;
}

export type ChartView =
  | { ok: true; data: ChartData }
  | { ok: false; reason: EmptyReason | { kind: "chart-unready" } };

const DAY_TEXT = /^\d{4}-\d{2}-\d{2}/;

function numberOrNull(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const isBlank = (v: unknown) => v === undefined || v === null || v === "";

interface Keyed {
  x: number;
  xText: string;
  y: (number | null)[];
}

/** Places the x values: numbers and dates keep their order on an axis; anything else becomes a category per item. */
function placeX(raws: unknown[], axis: ChartAxis): { xKind: XKind; keys: (number | string)[] } {
  const keys = raws.map((r) => sortKey(r, axis.format));
  if (keys.every((k) => typeof k === "number")) {
    const timeFormat = axis.format === "date" || axis.format === "relative";
    const time = timeFormat || raws.every((r) => typeof r === "string" && DAY_TEXT.test(r));
    return { xKind: time ? "time" : "linear", keys: keys as number[] };
  }
  return { xKind: "category", keys: raws.map((r) => formatFieldValue(r, axis.format)) };
}

/** The points of a chart from the items of its list. Pure: what is in `items` is what is drawn. */
export function chartData(spec: ChartSpec, items: readonly unknown[]): ChartData {
  const { x, y } = spec.source;
  const series = y.filter((s) => s.path.trim() !== "");
  const rows = items.map((item) => ({ raw: readPath(item, x.path), y: series.map((s) => numberOrNull(readPath(item, s.path))) }));
  const kept = rows.filter((r) => !isBlank(r.raw));
  const { xKind, keys } = placeX(kept.map((r) => r.raw), x);
  const points: Keyed[] = kept.map((r, i) => ({ x: xKind === "category" ? i : (keys[i] as number), xText: formatFieldValue(r.raw, x.format), y: r.y }));
  // A stable sort: points that share an x stay in the order the list gave them.
  if (xKind !== "category") points.sort((a, b) => a.x - b.x);
  return {
    kind: spec.kind,
    stacked: spec.stacked === true,
    xKind,
    xLabel: x.label || x.path.replace(/^\$\.?/, ""),
    xFormat: x.format,
    series: series.map((s, i) => ({ label: s.label || s.path.replace(/^\$\.?/, ""), slot: seriesSlot(s, i), format: s.format })),
    points,
    skipped: rows.length - kept.length,
  };
}

/** The items a chart reads: its list through readList, or, with no list chosen, what a table with no list shows. */
function chartItems(spec: ChartSpec, call: ToolCall, result: CallResult | undefined, resolve?: ValueResolver): { ok: true; items: unknown[] } | { ok: false; reason: EmptyReason } {
  const body = responseJson(result);
  if (!body.ok || !result) return { ok: false, reason: body.ok ? { kind: "no-list" } : body.reason };
  const listId = spec.source.listId;
  if (listId === undefined) {
    const items = tableRows(call, result, undefined, resolve);
    // A response that holds a list with nothing in it is a chart with no points; one with no list at all is a problem to name.
    return items.length > 0 || call.pickRow || firstListAt(body.value) ? { ok: true, items } : { ok: false, reason: { kind: "no-list" } };
  }
  const read = readList(listSource(call, result, resolve), listId);
  return read.ok ? read : { ok: false, reason: { kind: "list", message: read.message } };
}

/** What a chart block shows for a finished call, or why it shows nothing. */
export function chartView(block: ToolBlock, call: ToolCall, result: CallResult | undefined, resolve?: ValueResolver): ChartView {
  const spec = block.chart;
  if (!spec || !chartIsReady(spec)) return { ok: false, reason: { kind: "chart-unready" } };
  const read = chartItems(spec, call, result, resolve);
  return read.ok ? { ok: true, data: chartData(spec, read.items) } : read;
}

const FALLBACK_FORMAT: FieldFormat = "number";

/** What the empty chart says when there is nothing to draw. */
export function chartEmptyMessage(reason: Extract<ChartView, { ok: false }>["reason"]): string {
  if (reason.kind === "chart-unready") return "Choose what to plot: a value for the x axis and at least one number to draw.";
  return reason.kind === "no-list" ? "No list in the response to draw a chart from" : emptyMessage(reason);
}

/** One series in words: where it starts and ends, and its lowest and highest value, in the series' format. */
function seriesText(data: ChartData, s: number): string {
  const info = data.series[s];
  const format = info.format === "text" ? FALLBACK_FORMAT : info.format;
  const values = data.points.map((p) => p.y[s]).filter((v): v is number => v !== null);
  if (values.length === 0) return `${info.label}: no numbers`;
  let lo = values[0];
  let hi = values[0];
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const f = (v: number) => formatFieldValue(v, format);
  return `${info.label}: first ${f(values[0])}, last ${f(values[values.length - 1])}, lowest ${f(lo)}, highest ${f(hi)}`;
}

/** What the text version of a chart says: "Line chart “Daily” of Latency by Day: 12 points from Dec 1 to Dec 12. Latency: first 120 ms, last 90 ms, lowest 80 ms, highest 130 ms." */
export function chartSummary(data: ChartData, title: string): string {
  const kindText = data.kind === "sparkline" ? "Sparkline" : `${data.kind[0].toUpperCase()}${data.kind.slice(1)} chart`;
  const names = data.series.map((s) => s.label);
  const of = names.length === 0 ? "" : names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const n = data.points.length;
  const head = `${kindText}${title ? ` “${title}”` : ""}${of ? ` of ${of}` : ""}${data.xLabel ? ` by ${data.xLabel}` : ""}`;
  if (n === 0) return `${head}: no points.`;
  const first = data.points[0].xText;
  const last = data.points[n - 1].xText;
  const range = `${n} ${n === 1 ? "point" : "points"}${n > 1 ? ` from ${first} to ${last}` : ` at ${first}`}.`;
  return `${head}: ${range} ${data.series.map((_, i) => `${seriesText(data, i)}.`).join(" ")}`.trim();
}
