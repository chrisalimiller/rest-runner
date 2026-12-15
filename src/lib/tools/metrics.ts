import { readPath } from "../testing/jsonPath";
import { listSource, pickRows, readCallValue } from "./engine";
import { toneFor } from "./formatRules";
import { chooseItem, findList } from "./lists";
import { isMetaPath } from "./responseValue";
import { blockTakesTrack, fieldCanTrack } from "./trackable";
import type { BlockField, CallResult, FieldFormat, MetricPoint, Tool, ToolBlock, ToolCall } from "./types";
import { valueText } from "./valueText";
import { callView, formatFieldValue, tableRows } from "./view";

/**
 * A small numeric history for the values a tool marks "Keep history". Everything here is a plain function of its input:
 * which readings a lookup holds, how long they are kept, the series a block or chart reads, the text of a change and the
 * alerts a run raises. The database is in metricsStore.ts; the clock and the storage are passed in.
 */

/** At most this many readings are kept for one value. The oldest go first. */
export const MAX_POINTS_PER_METRIC = 1000;

/** A reading older than this is removed. */
export const MAX_METRIC_AGE_MS = 90 * 24 * 60 * 60 * 1000;

/** A table column is tracked for its first rows only, so a long table cannot write thousands of readings per run. */
export const MAX_TRACKED_ROWS = 50;

/** How many readings the inline sparkline draws (the one on screen included). */
export const SPARKLINE_POINTS = 30;

// ---- what a lookup holds ----

/** The number a value reads as: a finite number, or text that is one ("12.5"). Anything else (null, a flag, "n/a", NaN) is not a reading. */
export function numericValue(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * What names one tracked value: the block, the field's path, the list the field reads (when it does), and the item of the
 * list or row of the table (when there is one). JSON, so no two different values can share a key. The chart block builds
 * the same key to ask for a series.
 */
export function metricKey(blockId: string, field: Pick<BlockField, "path" | "list">, item?: string): string {
  const parts: (string | null)[] = [blockId, field.path.trim(), field.list?.listId ?? null, item ?? null];
  while (parts.length > 2 && parts[parts.length - 1] === null) parts.pop();
  return JSON.stringify(parts);
}

/** One value a lookup holds, with what the alerts need to know about its field. */
export interface Sample {
  metricKey: string;
  value: number;
  field: BlockField;
  /** What a notice calls it: the block's title, or the field's label, and the row or item. */
  name: string;
}

/** The text that names an item: its label path read from it, else its place in the list ("#2"). */
function itemKey(labelPath: string | undefined, item: unknown, index: number): string {
  const path = labelPath?.trim() ?? "";
  if (path === "") return `#${index}`;
  try {
    return valueText(readPath(item, path)) ?? `#${index}`;
  } catch {
    return `#${index}`;
  }
}

/** The item a single value was read from, when the call has several to choose from: the picked row, or the item of the field's list. */
function readFrom(call: ToolCall, result: CallResult, f: BlockField): string | undefined {
  if (isMetaPath(f.path)) return undefined;
  if (f.list) {
    const rule = f.list.item;
    // The size of a list is one value of the list, not of an item of it. (all, each and rows are not tracked at all.)
    if (rule?.kind === "count" || rule?.kind === "all" || rule?.kind === "each" || rule?.kind === "rows") return undefined;
    const chosen = chooseItem(listSource(call, result), f.list.listId, rule);
    return chosen.ok ? itemKey(findList(call, f.list.listId)?.labelPath, chosen.item, chosen.index) : undefined;
  }
  if (call.pickRow && result.picked) return itemKey(call.pickRow.labelPath, pickRows(call, result)?.[result.picked.index], result.picked.index);
  return undefined;
}

function label(block: ToolBlock, f: BlockField): string {
  return (block.type === "number" ? block.title : "") || f.label || f.path;
}

function singleSample(block: ToolBlock, call: ToolCall, result: CallResult, f: BlockField): Sample[] {
  const read = readCallValue(call, result, f.path, f.list);
  const value = read.ok ? numericValue(read.value) : null;
  if (value === null) return [];
  const item = readFrom(call, result, f);
  return [{ metricKey: metricKey(block.id, f, item), value, field: f, name: item === undefined ? label(block, f) : `${label(block, f)} · ${item}` }];
}

function tableSamples(block: ToolBlock, call: ToolCall, result: CallResult, f: BlockField): Sample[] {
  const labelPath = block.listId !== undefined ? findList(call, block.listId)?.labelPath : call.pickRow?.labelPath;
  const used = new Set<string>();
  const out: Sample[] = [];
  tableRows(call, result, block.listId)
    .slice(0, MAX_TRACKED_ROWS)
    .forEach((row, i) => {
      let raw: unknown;
      try {
        raw = readPath(row, f.path);
      } catch {
        return;
      }
      const value = numericValue(raw);
      if (value === null) return;
      let item = itemKey(labelPath, row, i);
      // Two rows with the same label must not write over each other's reading.
      if (used.has(item)) item = `${item}#${i}`;
      used.add(item);
      out.push({ metricKey: metricKey(block.id, f, item), value, field: f, name: `${label(block, f)} · ${item}` });
    });
  return out;
}

/** The readings one block holds, from the answer of its call. None when the call has no good answer: a failed value is never a reading. */
export function blockSamples(block: ToolBlock, call: ToolCall | undefined, result: CallResult | undefined): Sample[] {
  if (!call || !result || !blockTakesTrack(block.type) || callView({ result, sending: false, lookingUp: false }).kind !== "ok") return [];
  // A Number block shows its first field only.
  const fields = block.type === "number" ? block.fields.slice(0, 1) : block.fields;
  return fields.flatMap((f) => {
    if (f.track !== true || !fieldCanTrack(block.type, f)) return [];
    return block.type === "table" ? tableSamples(block, call, result, f) : singleSample(block, call, result, f);
  });
}

/** Every reading a finished lookup holds, for the fields that keep a history. */
export function collectSamples(tool: Tool, results: Readonly<Record<string, CallResult>>): Sample[] {
  const calls = new Map(tool.calls.map((c) => [c.id, c]));
  return tool.blocks.flatMap((b) => (b.callId === undefined ? [] : blockSamples(b, calls.get(b.callId), results[b.callId])));
}

export function samplesToPoints(toolId: string, samples: readonly Sample[], at: number): MetricPoint[] {
  return samples.map((s) => ({ toolId, metricKey: s.metricKey, at, value: s.value }));
}

// ---- how long readings are kept ----

/**
 * The readings of one value to remove: the ones older than 90 days, and past the newest MAX_POINTS_PER_METRIC of the rest.
 * Removing them and asking again finds nothing more, so pruning on every write is safe to repeat.
 */
export function expiredPoints(points: readonly MetricPoint[], now: number): MetricPoint[] {
  const cutoff = now - MAX_METRIC_AGE_MS;
  const keep = new Set(
    points
      .filter((p) => p.at >= cutoff)
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX_POINTS_PER_METRIC),
  );
  return points.filter((p) => !keep.has(p));
}

// ---- the series a block or chart reads ----

/** Which readings to read: those from `since` to `until` (epoch ms, both ends included), and of those only the newest `last`. */
export interface SeriesRange {
  since?: number;
  until?: number;
  last?: number;
}

/** The readings in the range, oldest first. A reading is never changed or invented. */
export function selectSeries(points: readonly MetricPoint[], range: SeriesRange = {}): MetricPoint[] {
  const inRange = points.filter((p) => (range.since === undefined || p.at >= range.since) && (range.until === undefined || p.at <= range.until)).sort((a, b) => a.at - b.at);
  return range.last === undefined ? inRange : inRange.slice(Math.max(0, inRange.length - Math.max(0, range.last)));
}

// ---- the change a Number block shows ----

export interface Trend {
  /** The readings that are drawn, oldest first, the value on screen last. At most SPARKLINE_POINTS. */
  values: number[];
  /** The reading just before the one on screen. */
  previous: MetricPoint;
}

/**
 * The trend of a value on screen: `before` are the stored readings from before the one on screen (so it is right for a
 * lookup that has not been written yet, and for a saved lookup being viewed). Null when there is nothing earlier to compare with.
 */
export function trendOf(before: readonly MetricPoint[], current: number): Trend | null {
  const ordered = selectSeries(before, { last: SPARKLINE_POINTS - 1 });
  const previous = ordered[ordered.length - 1];
  return previous ? { values: [...ordered.map((p) => p.value), current], previous } : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** When a reading was taken, as the line says it: "10:42" for today, "Dec 13, 10:42" for another day. */
export function sinceLabel(at: number, now: number): string {
  const d = new Date(at);
  const n = new Date(now);
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const today = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return today ? time : `${MONTHS[d.getMonth()]} ${d.getDate()}, ${time}`;
}

const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "-" : "");

const plain = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });

/** The amount of the change, in the field's own format ("+12", "+1.5 KB", "-2.00"). A percent is a share, so its change is in points. */
function amountText(delta: number, current: number, previous: number, format: FieldFormat): string {
  if (format === "percent") {
    const shown = (v: number) => (Math.abs(v) <= 1 ? v * 100 : v);
    const d = shown(current) - shown(previous);
    return `${sign(d)}${plain(Math.abs(d))} pts`;
  }
  return `${sign(delta)}${formatFieldValue(Math.abs(delta), format === "text" ? "number" : format)}`;
}

/** "+12 (+8%) since 10:42", "-3 since Dec 13, 09:15", "No change since 10:42". The percent is left out when the old value was 0, for a percent field and when it rounds to 0. */
export function changeText(trend: Trend, format: FieldFormat, now: number): string {
  const current = trend.values[trend.values.length - 1];
  const { value: previous, at } = trend.previous;
  const since = `since ${sinceLabel(at, now)}`;
  // Floating point leaves 1e-15 where the change is 0.
  const delta = Math.abs(current - previous) < 1e-9 * Math.max(1, Math.abs(previous)) ? 0 : current - previous;
  if (delta === 0) return `No change ${since}`;
  const amount = amountText(delta, current, previous, format);
  // A change the format shows as zero ("-0.00", "+0 ms") is no change.
  const unsigned = (text: string) => text.replace(/^[+-]/, "");
  if (unsigned(amount) === unsigned(amountText(0, previous, previous, format))) return `No change ${since}`;
  if (format === "percent" || previous === 0) return `${amount} ${since}`;
  const share = plain(Math.abs((delta / previous) * 100));
  return share === "0" ? `${amount} ${since}` : `${amount} (${sign(delta)}${share}%) ${since}`;
}

/**
 * Where each value of a sparkline sits in a box of `width` by `height`, less `pad` on every side: spread evenly across the width,
 * the lowest at the bottom and the highest at the top. A flat series runs through the middle. Empty for fewer than two values.
 */
export function sparklinePoints(values: readonly number[], width: number, height: number, pad = 1): [x: number, y: number][] {
  if (values.length < 2) return [];
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const round = (n: number) => Math.round(n * 10) / 10;
  return values.map((v, i) => [round(pad + (i * (width - 2 * pad)) / (values.length - 1)), round(span === 0 ? height / 2 : pad + (1 - (v - min) / span) * (height - 2 * pad))]);
}

/** The `d` of the line through sparklinePoints. */
export function sparklinePath(values: readonly number[], width: number, height: number, pad = 1): string {
  return sparklinePoints(values, width, height, pad)
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`)
    .join(" ");
}

// ---- alerts ----

export type AlertTone = "warning" | "critical";

export interface MetricAlert {
  metricKey: string;
  tone: AlertTone;
  name: string;
  /** The value as the page shows it ("12.5", "1.5 KB"). */
  text: string;
}

const SEVERITY: Record<string, number> = { warning: 1, critical: 2 };

function severity(value: number, f: BlockField): number {
  return SEVERITY[toneFor(value, f.rules) ?? ""] ?? 0;
}

/**
 * The values whose critical or warning colour rule started to match in this run: the stored reading before it did not match (or
 * matched a milder rule), and this one does. A value that stays critical is not raised again, and a first reading has nothing
 * to compare with. `previous` holds the newest stored reading of each value; one at or after `at` is this run's own, so a run
 * recorded twice raises nothing the second time.
 */
export function newAlerts(samples: readonly Sample[], previous: ReadonlyMap<string, MetricPoint>, at: number): MetricAlert[] {
  const out: MetricAlert[] = [];
  for (const s of samples) {
    if (s.field.alert !== true) continue;
    const now = severity(s.value, s.field);
    const before = previous.get(s.metricKey);
    if (now === 0 || !before || before.at >= at || severity(before.value, s.field) >= now) continue;
    out.push({ metricKey: s.metricKey, tone: now === 2 ? "critical" : "warning", name: s.name, text: formatFieldValue(s.value, s.field.format === "text" ? "number" : s.field.format) });
  }
  return out;
}

const MAX_NAMED = 3;

/** The one notice for a run's alerts: "Sales: Error rate is now critical (12)", or a count and the first few names. Empty for none. */
export function alertMessage(toolName: string, alerts: readonly MetricAlert[]): string {
  const tool = toolName.trim() || "Tool";
  if (alerts.length === 0) return "";
  if (alerts.length === 1) return `${tool}: ${alerts[0].name} is now ${alerts[0].tone} (${alerts[0].text})`;
  const named = alerts.slice(0, MAX_NAMED).map((a) => `${a.name} (${a.tone})`);
  const more = alerts.length - named.length;
  return `${tool}: ${alerts.length} values need attention: ${named.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

// ---- writing a run ----

/** Where readings are kept. The real one is IndexedDB (metricsStore.ts); tests pass a map. */
export interface MetricsSink {
  /** The newest stored reading of each of these values (a value with none is missing from the map). */
  latest(toolId: string, keys: readonly string[]): Promise<Map<string, MetricPoint>>;
  /** Stores the readings, then removes the ones that are too old or too many. `now` is the clock the retention reads. */
  append(points: readonly MetricPoint[], now: number): Promise<void>;
}

/** Stores the readings of a finished run and returns the alerts it raises. Nothing tracked means nothing is read or written. */
export async function recordRun(sink: MetricsSink, tool: Tool, results: Readonly<Record<string, CallResult>>, at: number, now: number = at): Promise<MetricAlert[]> {
  const samples = collectSamples(tool, results);
  if (samples.length === 0) return [];
  // Without the earlier readings the run is still stored; it just cannot say what changed.
  const previous = await sink.latest(tool.id, samples.map((s) => s.metricKey)).catch(() => new Map<string, MetricPoint>());
  const alerts = newAlerts(samples, previous, at);
  await sink.append(samplesToPoints(tool.id, samples, at), now);
  return alerts;
}

/** What a session calls after a lookup or refresh finished (with the time that lookup started). */
export type RecordMetrics = (tool: Tool, results: Readonly<Record<string, CallResult>>, at: number) => Promise<void>;

/**
 * The function a session calls: stores the run, tells `onWritten` which tool got new readings (so a block reads again), and hands the
 * run's alerts to `onAlerts` only after they are stored, so a notice never comes from a run that was not kept.
 */
export function metricsRecorder(sink: MetricsSink, onAlerts: (tool: Tool, alerts: MetricAlert[]) => void, onWritten: (toolId: string) => void): RecordMetrics {
  return async (tool, results, at) => {
    const alerts = await recordRun(sink, tool, results, at, Date.now());
    onWritten(tool.id);
    if (alerts.length > 0) onAlerts(tool, alerts);
  };
}
