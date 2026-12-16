import { parsePath, readSteps } from "../testing/jsonPath";
import { listSource } from "./engine";
import { chartIsReady, chartListId, listSourceOf, seriesSlot } from "./chartSpec";
import { readList, type ValueResolver } from "./lists";
import { emptyMessage, responseJson, type EmptyReason } from "./responseValue";
import type { CallResult, ChartAxis, ChartKind, ChartSpec, FieldFormat, ToolBlock, ToolCall } from "./types";
import { firstListAt, formatFieldValue, tableRows } from "./view";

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
  /**
   * The x of a point as it reads in a tooltip, the table and the summary. Worked out when asked: formatting 10,000 dates
   * costs hundreds of milliseconds, and only a few are ever shown.
   */
  xText(index: number): string;
}

export type ChartView =
  | { ok: true; data: ChartData }
  | { ok: false; reason: EmptyReason | { kind: "chart-unready" } };

const isBlank = (v: unknown) => v === undefined || v === null || v === "";

function numberOrNull(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** A path split once, for reading every item; null when it cannot be read (it then reads as no value, like a missing key). */
function compilePath(path: string): readonly (string | number)[] | null {
  try {
    return parsePath(path);
  } catch {
    return null;
  }
}

const readAt = (item: unknown, steps: readonly (string | number)[] | null) => (steps === null ? undefined : readSteps(item, steps));

// ---- placing x ----

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ]\d{2}:\d{2})/;
const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const LEADING_ZERO = /^[+-]?0\d/;

function daysIn(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** The moment an ISO date or date and time names, or null. A day that is not on the calendar (February 31) is not a date. */
function isoTime(v: string): number | null {
  const s = v.trim();
  // Most strings are not dates; the character test is far cheaper than the pattern at 10,000 rows.
  if (s.length < 10 || s.charCodeAt(4) !== 45 || s.charCodeAt(7) !== 45) return null;
  const m = ISO_DAY.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo)) return null;
  // A date with no time is a calendar day in local time, not midnight UTC.
  const ms = s.length === 10 ? new Date(y, mo - 1, d).getTime() : Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

/** A moment from an ISO string, or, when the format says date, from epoch seconds or milliseconds. */
function timeOf(v: unknown, epoch: boolean): number | null {
  if (typeof v === "string") return isoTime(v);
  if (epoch && typeof v === "number" && Number.isFinite(v)) {
    const ms = Math.abs(v) < 1e11 ? v * 1000 : v;
    return Number.isNaN(new Date(ms).getTime()) ? null : ms;
  }
  return null;
}

/** A number from a number or a plain numeric string. Unless the format says number, "02134" is a code, not 2134. */
function numberAt(v: unknown, forced: boolean): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.trim();
  return PLAIN_NUMBER.test(s) && (forced || !LEADING_ZERO.test(s)) ? Number(s) : null;
}

const NUMBER_FORMATS: readonly FieldFormat[] = ["number", "money", "percent", "bytes", "duration"];

/** Reads every value as `read` does, or returns null at the first that it cannot (one stray word makes the whole axis categories). */
function allOf(raws: readonly unknown[], read: (v: unknown) => number | null): number[] | null {
  const out = new Array<number>(raws.length);
  for (let i = 0; i < raws.length; i++) {
    const k = read(raws[i]);
    if (k === null) return null;
    out[i] = k;
  }
  return out;
}

/** How the x values are placed: dates on a time axis, numbers on a number axis, anything else one after another. */
function placeX(raws: readonly unknown[], axis: ChartAxis): { xKind: XKind; keys: number[] | null } {
  const f = axis.format;
  if (raws.length > 0 && f !== "yes-no" && f !== "link") {
    const forced = NUMBER_FORMATS.includes(f);
    const times = forced ? null : allOf(raws, (v) => timeOf(v, f === "date" || f === "relative"));
    if (times) return { xKind: "time", keys: times };
    const numbers = f === "date" || f === "relative" ? null : allOf(raws, (v) => numberAt(v, forced));
    if (numbers) return { xKind: "linear", keys: numbers };
  }
  return { xKind: "category", keys: null };
}

/** The indexes 0..n-1 ordered by key, ties in their given order; null when they already are, which is the usual case. */
function orderBy(keys: readonly number[]): number[] | null {
  let sorted = true;
  for (let i = 1; i < keys.length && sorted; i++) if (keys[i] < keys[i - 1]) sorted = false;
  if (sorted) return null;
  return keys.map((_, i) => i).sort((a, b) => keys[a] - keys[b]);
}

/** The points of a chart from the items of its list. Pure: what is in `items` is what is drawn. */
export function chartData(spec: ChartSpec, items: readonly unknown[]): ChartData {
  const { x, y } = listSourceOf(spec);
  const series = y.filter((s) => s.path.trim() !== "");
  // Each path is split once and each value read once; nothing is formatted here (see ChartData.xText).
  const xSteps = compilePath(x.path);
  const ySteps = series.map((s) => compilePath(s.path));
  const raws: unknown[] = [];
  const ys: (number | null)[][] = [];
  for (const item of items) {
    const raw = readAt(item, xSteps);
    if (isBlank(raw)) continue;
    raws.push(raw);
    ys.push(ySteps.map((steps) => numberOrNull(readAt(item, steps))));
  }
  const { xKind, keys } = placeX(raws, x);
  // A number or date axis puts the points in x order (a stable sort: points that share an x keep the order the list gave them).
  const order = keys ? orderBy(keys) : null;
  const at = (i: number) => (order ? order[i] : i);
  const points: ChartPoint[] = raws.map((_, i) => ({ x: keys ? keys[at(i)] : i, y: ys[at(i)] }));
  return {
    kind: spec.kind,
    stacked: spec.stacked === true,
    xKind,
    xLabel: x.label || x.path.replace(/^\$\.?/, ""),
    xFormat: x.format,
    series: series.map((s, i) => ({ label: s.label || s.path.replace(/^\$\.?/, ""), slot: seriesSlot(s, i), format: s.format })),
    points,
    skipped: items.length - raws.length,
    xText: (i) => formatFieldValue(raws[at(i)], x.format),
  };
}

/** The items a chart reads: its list through readList, or, with no list chosen, what a table with no list shows. */
function chartItems(spec: ChartSpec, call: ToolCall, result: CallResult | undefined, resolve?: ValueResolver): { ok: true; items: unknown[] } | { ok: false; reason: EmptyReason } {
  const body = responseJson(result);
  if (!body.ok || !result) return { ok: false, reason: body.ok ? { kind: "no-list" } : body.reason };
  const listId = chartListId(spec);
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
  const first = data.xText(0);
  const last = data.xText(n - 1);
  const range = `${n} ${n === 1 ? "point" : "points"}${n > 1 ? ` from ${first} to ${last}` : ` at ${first}`}.`;
  return `${head}: ${range} ${data.series.map((_, i) => `${seriesText(data, i)}.`).join(" ")}`.trim();
}
