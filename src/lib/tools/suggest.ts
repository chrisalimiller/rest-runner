import type { ResponseResult } from "../types";
import { childPath, guessFormat, humanize, keyIsPathSafe } from "./builder";
import { parsedBody, responseImage, type ResponseKind } from "./responseValue";
import type { BlockField, BlockType, CallResult, FieldFormat, ToolCall } from "./types";
import { firstListAt } from "./view";

/**
 * Which views fit a sample response. A table is suggested for a list of records, Fields for one record, a Number for a
 * total, and so on, each with its fields already chosen, labelled and formatted, so building a block starts from one
 * click instead of a blank block type.
 *
 * The rules are a table (`RULES`), best fit first. A rule looks at the shape and returns one suggestion or nothing.
 * To teach it a new view, add one entry in its place in the order; nothing else changes. (The Chart block of package B
 * is one more rule, between "fields" and "status".)
 */

export interface SuggestedList {
  /** Where the list is in the response: `$` when the response is the list, else a path such as `$.data.orders`. */
  path: string;
  size: number;
}

export interface Suggestion {
  type: BlockType;
  /** The block's title. */
  title: string;
  /** Why it fits, in a few words: "List of 42 orders". */
  why: string;
  /** Already labelled and formatted. A table's paths are read from a row; empty for a block that shows the whole response. */
  fields: BlockField[];
  /** For a table: the list its rows come from. */
  list?: SuggestedList;
}

/** What the rules look at: what the response is, and (for data) its parsed value. */
interface Shape {
  kind: ResponseKind | "image";
  value: unknown;
  /** The content type of an image. */
  mime?: string;
}

export interface ShapeRule {
  id: string;
  /** The suggestion for this shape, or null when the shape does not fit. */
  suggest: (shape: Shape) => Suggestion | null;
}

const isData = (s: Shape) => s.kind === "json" || s.kind === "csv" || s.kind === "xml";

// ---- reading a value ----

type Scalar = string | number | boolean | null;
type Rec = Record<string, unknown>;

const isRecord = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const isScalar = (v: unknown): v is Scalar => v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean";

/** Most columns a table suggestion has, and fields a Fields suggestion has. */
const MAX_COLUMNS = 6;
const MAX_FIELDS = 8;
/** How many rows of a list are looked at to find its columns. */
const SAMPLE_ROWS = 10;

interface Column {
  key: string;
  /** The first value that is not null, for guessing the format. */
  value: unknown;
}

/** 0 for an id, 1 for a name-like field, 2 for the rest: what a person looks for first. */
function importance(key: string): number {
  const k = key.toLowerCase();
  if (k === "id") return 0;
  return /^(name|title|label|number|code|email)$/.test(k) ? 1 : 2;
}

/** The plain-valued keys of some records, id and name first (otherwise in the order they appear), with a sample value each. Keys that are always empty are left out. */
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

// ---- labels and formats ----

/** A label made from a key: `createdAt` is "Created at", `customerId` is "Customer ID". */
function labelFor(key: string): string {
  return humanize(key).replace(/\b(id|uuid|url|api)\b/gi, (w) => w.toUpperCase());
}

/** A number under these keys counts things; it is not money. */
const COUNT_KEY = /(count|qty|quantity|size|length|index)/i;
/** A whole number under one of these is an identifier: "1,234" would be wrong. */
const ID_KEY = /(^|_)id$|[a-z]Id$|^(uuid|zip|postcode|phone)$/i;
/** A number of seconds or milliseconds since 1970, by its key. */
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

// ---- where the data is ----

interface Table {
  /** The records' first rows. */
  rows: Rec[];
  list: SuggestedList;
  /** What the rows are, from the key of the list ("orders"). */
  noun: string;
  title: string;
}

function pathOf(keys: readonly string[]): string {
  return keys.reduce((p, k) => childPath(p, k), "$");
}

/** The rows a table with no list chosen shows (the response itself or its first list), when they are records with something to show. Null otherwise. */
function tableOf(shape: Shape): Table | null {
  const found = firstListAt(shape.value);
  if (!found || !isRecord(found.list[0])) return null;
  const rows = found.list.slice(0, SAMPLE_ROWS).filter(isRecord);
  const last = found.keys[found.keys.length - 1];
  const noun = last ? humanize(last).toLowerCase() : shape.kind === "csv" ? "rows" : "items";
  return { rows, list: { path: pathOf(found.keys), size: found.list.length }, noun, title: last ? humanize(last) : shape.kind === "csv" ? "Rows" : "Items" };
}

/** The record the plain fields are read from: the response, or what it holds when it holds only that (GraphQL's `data`, a single `customer`). */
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

/** "orders" for 2, "order" for 1. Good enough for a keyword read out of JSON. */
function counted(n: number, noun: string): string {
  if (n !== 1) return noun;
  if (/ies$/.test(noun)) return `${noun.slice(0, -3)}y`;
  return /[^s]s$/.test(noun) ? noun.slice(0, -1) : noun;
}

// ---- the rules, best fit first ----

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

const fieldsRule: ShapeRule = {
  id: "fields",
  suggest: (s) => {
    // A response that is a list of records is a table's.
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

/** The numbers worth a block of their own, most wanted first. */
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

/** The rules, best fit first. The order is the ranking. */
export const RULES: readonly ShapeRule[] = [imageRule, tableRule, fieldsRule, statusRule, numberRule, textRule];

/** What is offered when no rule fits a response that is data: the response as it came. */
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

/** The shape of a response: an image (by its content type), or the kind and parsed value of its body. */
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

/** How many suggestions the Connect dialog shows. */
export const TOP_SUGGESTIONS = 3;

/**
 * The top suggestions for what one call answered, or none when there is no sample to look at (not run, failed, a write
 * call, which is never sent from Build, or a pick-a-row call, whose blocks read the picked row and not the response).
 * `prefer` is a block type already chosen: its suggestion, if there is one, comes first so it is not cut.
 */
export function suggestionsForCall(call: ToolCall, result: CallResult | undefined, prefer?: BlockType): Suggestion[] {
  if (!result || result.state !== "done" || !result.response || call.write || call.pickRow) return [];
  const all = suggestViews(result.response);
  const first = prefer ? all.findIndex((s) => s.type === prefer) : -1;
  const ordered = first > 0 ? [all[first], ...all.slice(0, first), ...all.slice(first + 1)] : all;
  return ordered.slice(0, TOP_SUGGESTIONS);
}
