import { nameMasker, storedSecrets } from "../secrets";
import type { ResponseResult } from "../types";
import { childPath, guessFormat, humanize, keyIsPathSafe } from "./builder";
import { parsedBody, responseImage, type ResponseKind } from "./responseValue";
import type { BlockField, BlockType, CallResult, ChartSpec, FieldFormat, ToolCall } from "./types";
import { firstListAt } from "./view";

export interface SuggestedList {
  path: string;
  size: number;
}

export interface Suggestion {
  type: BlockType;
  title: string;
  why: string;
  fields: BlockField[];
  list?: SuggestedList;
  /** For a chart: what it draws. A chart picks its values itself, so `fields` is empty. */
  chart?: ChartSpec;
}

interface Shape {
  kind: ResponseKind | "image";
  value: unknown;
  mime?: string;
}

export interface ShapeRule {
  id: string;
  suggest: (shape: Shape) => Suggestion | null;
}

const isData = (s: Shape) => s.kind === "json" || s.kind === "csv" || s.kind === "xml";

type Scalar = string | number | boolean | null;
type Rec = Record<string, unknown>;

const isRecord = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const isScalar = (v: unknown): v is Scalar => v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean";

const MAX_COLUMNS = 6;
const MAX_FIELDS = 8;
const SAMPLE_ROWS = 10;

interface Column {
  key: string;
  value: unknown;
}

function importance(key: string): number {
  const k = key.toLowerCase();
  if (k === "id") return 0;
  return /^(name|title|label|number|code|email)$/.test(k) ? 1 : 2;
}

function scalarColumns(records: readonly Rec[]): Column[] {
  const seen = new Map<string, unknown>();
  for (const r of records) {
    for (const [key, value] of Object.entries(r)) {
      if (!keyIsPathSafe(key) || !isScalar(value)) continue;
      if (!seen.has(key) || (seen.get(key) === null && value !== null)) seen.set(key, value);
    }
  }
  return [...seen.entries()]
    .filter(([, v]) => v !== null)
    .map(([key, value], i) => ({ key, value, i }))
    .sort((a, b) => importance(a.key) - importance(b.key) || a.i - b.i)
    .map(({ key, value }) => ({ key, value }));
}

function labelFor(key: string): string {
  return humanize(key).replace(/\b(id|uuid|url|api)\b/gi, (w) => w.toUpperCase());
}

const COUNT_KEY = /(count|qty|quantity|size|length|index)/i;
const ID_KEY = /(^|_)id$|[a-z]Id$|^(uuid|zip|postcode|phone)$/i;
const EPOCH_KEY = /(_at|At|date|Date|time|Time|timestamp)$/;

function formatFor(value: unknown, key: string): FieldFormat {
  if (typeof value === "number") {
    if (ID_KEY.test(key)) return "text";
    if (COUNT_KEY.test(key)) return "number";
    if (EPOCH_KEY.test(key) && Math.abs(value) >= 1e9) return "date";
  }
  return guessFormat(value, key === "" ? "$" : childPath("$", key));
}

function fieldOf(basePath: string, c: Column): BlockField {
  const path = childPath(basePath, c.key);
  return { path, label: labelFor(c.key), format: formatFor(c.value, c.key) };
}

interface Table {
  rows: Rec[];
  list: SuggestedList;
  noun: string;
  title: string;
}

function pathOf(keys: readonly string[]): string {
  return keys.reduce((p, k) => childPath(p, k), "$");
}

function tableOf(shape: Shape): Table | null {
  const found = firstListAt(shape.value);
  if (!found || !isRecord(found.list[0])) return null;
  const rows = found.list.slice(0, SAMPLE_ROWS).filter(isRecord);
  const last = found.keys[found.keys.length - 1];
  const noun = last ? humanize(last).toLowerCase() : shape.kind === "csv" ? "rows" : "items";
  return { rows, list: { path: pathOf(found.keys), size: found.list.length }, noun, title: last ? humanize(last) : shape.kind === "csv" ? "Rows" : "Items" };
}

function recordOf(shape: Shape): { record: Rec; path: string; key: string } | null {
  let value = shape.value;
  let path = "$";
  let key = "";
  while (isRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length !== 1 || !isRecord(entries[0][1]) || !keyIsPathSafe(entries[0][0])) break;
    key = entries[0][0];
    path = childPath(path, key);
    value = entries[0][1];
  }
  return isRecord(value) ? { record: value, path, key } : null;
}

function counted(n: number, noun: string): string {
  if (n !== 1) return noun;
  if (/ies$/.test(noun)) return `${noun.slice(0, -3)}y`;
  return /[^s]s$/.test(noun) ? noun.slice(0, -1) : noun;
}

const imageRule: ShapeRule = {
  id: "image",
  suggest: (s) => (s.kind === "image" ? { type: "image", title: "Image", why: `An image (${s.mime})`, fields: [] } : null),
};

const tableRule: ShapeRule = {
  id: "table",
  suggest: (s) => {
    const t = isData(s) ? tableOf(s) : null;
    const columns = t ? scalarColumns(t.rows).slice(0, MAX_COLUMNS) : [];
    if (!t || columns.length === 0) return null;
    return { type: "table", title: t.title, why: `List of ${t.list.size} ${counted(t.list.size, t.noun)}`, fields: columns.map((c) => fieldOf("$", c)), list: t.list };
  },
};

const MIN_CHART_POINTS = 3;
const MAX_CHART_SERIES = 3;
const DAY_VALUE = /^\d{4}-\d{2}-\d{2}/;
/** Names of a number column that runs along the x axis. */
const X_KEY = /^(x|t|ts|index|step|year|month|week|day|hour|minute|period|epoch)$/i;

function isDayOrTime(c: Column): boolean {
  if (typeof c.value === "string") return DAY_VALUE.test(c.value);
  return typeof c.value === "number" && EPOCH_KEY.test(c.key) && Math.abs(c.value) >= 1e9;
}

/** Whether a column only ever goes up or only ever goes down through the rows (and is not one value throughout), so a line over it does not double back. */
function runsOneWay(rows: readonly Rec[], key: string): boolean {
  const v = rows.map((r) => r[key]);
  const same = v.every((x) => typeof x === typeof v[0] && (typeof x === "number" || typeof x === "string"));
  if (!same) return false;
  if (new Set(v).size < 2) return false;
  const up = v.every((x, i) => i === 0 || (x as number | string) >= (v[i - 1] as number | string));
  const down = v.every((x, i) => i === 0 || (x as number | string) <= (v[i - 1] as number | string));
  return up || down;
}

/** The column to put on the x axis: the first date or time, else a number named like a position (day, year, step). */
function chartX(columns: readonly Column[], rows: readonly Rec[]): Column | undefined {
  return columns.find((c) => isDayOrTime(c) && runsOneWay(rows, c.key)) ?? columns.find((c) => typeof c.value === "number" && X_KEY.test(c.key) && runsOneWay(rows, c.key));
}

/** A list over time or position with numbers to plot: a line of up to three of the numeric columns that are not ids or the x itself. */
const chartRule: ShapeRule = {
  id: "chart",
  suggest: (s) => {
    const t = isData(s) ? tableOf(s) : null;
    if (!t || t.list.size < MIN_CHART_POINTS || t.rows.length < MIN_CHART_POINTS) return null;
    const columns = scalarColumns(t.rows);
    const x = chartX(columns, t.rows);
    if (!x) return null;
    const numeric = columns.filter((c) => c.key !== x.key && typeof c.value === "number" && Number.isFinite(c.value) && !ID_KEY.test(c.key) && t.rows.every((r) => r[c.key] === undefined || r[c.key] === null || typeof r[c.key] === "number"));
    const y = numeric.slice(0, MAX_CHART_SERIES);
    if (y.length === 0) return null;
    const axis = (c: Column) => ({ path: childPath("$", c.key), label: labelFor(c.key), format: formatFor(c.value, c.key) });
    const chart: ChartSpec = { kind: "line", source: { kind: "list", x: axis(x), y: y.map(axis) } };
    return { type: "chart", title: `${t.title} by ${labelFor(x.key).toLowerCase()}`, why: `${t.list.size} points over ${labelFor(x.key).toLowerCase()}`, fields: [], list: t.list, chart };
  },
};

const fieldsRule: ShapeRule = {
  id: "fields",
  suggest: (s) => {
    if (!isData(s) || tableOf(s)) return null;
    const r = recordOf(s);
    const columns = r ? scalarColumns([r.record]) : [];
    if (!r || columns.length < 2) return null;
    return { type: "fields", title: r.key ? humanize(r.key) : "Details", why: `One record with ${columns.length} fields`, fields: columns.slice(0, MAX_FIELDS).map((c) => fieldOf(r.path, c)) };
  },
};

const STATUS_WORDS = new Set(["status", "state", "health"]);

const statusRule: ShapeRule = {
  id: "status",
  suggest: (s) => {
    const r = isData(s) ? recordOf(s) : null;
    if (!r) return null;
    const hit = scalarColumns([r.record]).find((c) => typeof c.value === "string" && c.value.trim() !== "" && c.value.length <= 40 && STATUS_WORDS.has(humanize(c.key).toLowerCase().split(" ").pop() ?? ""));
    return hit ? { type: "status", title: labelFor(hit.key), why: `Status “${hit.value}”`, fields: [{ path: childPath(r.path, hit.key), label: labelFor(hit.key), format: "text" }] } : null;
  },
};

const HEADLINE_KEYS = [/total/i, /count/i, /balance/i, /amount/i, /sum/i, /quantity|qty/i];

const numberRule: ShapeRule = {
  id: "number",
  suggest: (s) => {
    if (!isData(s)) return null;
    if (typeof s.value === "number" && Number.isFinite(s.value)) return { type: "number", title: "Value", why: `A single number: ${s.value}`, fields: [{ path: "$", label: "Value", format: formatFor(s.value, "") }] };
    const r = recordOf(s);
    if (!r) return null;
    const numeric = scalarColumns([r.record]).filter((c) => typeof c.value === "number" && Number.isFinite(c.value));
    for (const want of HEADLINE_KEYS) {
      const hit = numeric.find((c) => want.test(c.key));
      if (hit) return { type: "number", title: labelFor(hit.key), why: `A number: ${hit.key} (${hit.value})`, fields: [fieldOf(r.path, hit)] };
    }
    return null;
  },
};

const textRule: ShapeRule = {
  id: "text",
  suggest: (s) => {
    if (s.kind === "text") return { type: "text", title: "Response text", why: "A text response", fields: [] };
    return s.kind === "html" ? { type: "text", title: "Page", why: "An HTML page", fields: [] } : null;
  },
};

export const RULES: readonly ShapeRule[] = [imageRule, tableRule, chartRule, fieldsRule, statusRule, numberRule, textRule];

const jsonFallback: ShapeRule = {
  id: "json",
  suggest: (s) => (isData(s) ? { type: "json", title: "Response", why: "No clear shape, so the response as it came", fields: [] } : null),
};

function run(shape: Shape): Suggestion[] {
  const found = RULES.map((r) => r.suggest(shape)).filter((x): x is Suggestion => x !== null);
  if (found.length > 0) return found;
  const fallback = jsonFallback.suggest(shape);
  return fallback ? [fallback] : [];
}

function shapeOf(response: ResponseResult): Shape {
  const image = responseImage({ state: "done", response });
  if (image.ok) return { kind: "image", value: undefined, mime: /^data:([^;,]+)/.exec(String(image.value))?.[1] ?? "image" };
  const body = parsedBody(response);
  return { kind: body.kind, value: "value" in body ? body.value : undefined };
}

/**
 * The views that fit a sample, best first. Give a response, or a value already read from one with its kind
 * (`suggestViews(rows, "csv")`, `suggestViews(text, "html")`).
 */
export function suggestViews(response: ResponseResult): Suggestion[];
export function suggestViews(value: unknown, kind: ResponseKind): Suggestion[];
export function suggestViews(sample: unknown, kind?: ResponseKind): Suggestion[] {
  return run(kind === undefined ? shapeOf(sample as ResponseResult) : { kind, value: sample });
}

function withoutSecretNames(value: unknown, secret: (name: string) => boolean): unknown {
  if (Array.isArray(value)) return value.map((v) => withoutSecretNames(v, secret));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => (secret(k) ? [] : [[k, withoutSecretNames(v, secret)]])));
}

export const TOP_SUGGESTIONS = 3;

/**
 * The top suggestions for what one call answered, or none when there is no sample to look at (not run, failed, a write
 * call, which is never sent from Build, or a pick-a-row call, whose blocks read the picked row and not the response).
 * `prefer` is a block type already chosen: its suggestion, if there is one, comes first so it is not cut.
 */
export function suggestionsForCall(call: ToolCall, result: CallResult | undefined, prefer?: BlockType): Suggestion[] {
  if (!result || result.state !== "done" || !result.response || call.write || call.pickRow) return [];
  // A view saves the names it shows, so it is made from the answer without the names that hold a secret.
  const secrets = storedSecrets();
  const shape = shapeOf(result.response);
  const maskName = nameMasker(secrets);
  const all = run(secrets.length === 0 ? shape : { ...shape, value: withoutSecretNames(shape.value, (name) => maskName(name) !== name) });
  const first = prefer ? all.findIndex((s) => s.type === prefer) : -1;
  const ordered = first > 0 ? [all[first], ...all.slice(0, first), ...all.slice(first + 1)] : all;
  return ordered.slice(0, TOP_SUGGESTIONS);
}
