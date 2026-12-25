import { formatMs } from "../flows/flows";
import { formatMs as formatElapsed } from "../earlierSends";
import type { RequestLookup } from "../flows/flows";
import { prettyBody } from "../format";
import { requestPlaceholders } from "../request";
import { readPath } from "../testing/jsonPath";
import type { RequestDef } from "../types";
import { callData, callBody, eachFailed, listSource, pickRows, readCallField, readCallValue } from "./engine";
import { chooseItem, eachPlan, filtered, listItems, listNote, type ValueResolver } from "./lists";
import type { SortKey } from "./tableState";
import { readResponseValue, responseJson, type EmptyReason, type ValueResult } from "./responseValue";
import { toneFor } from "./formatRules";
import { bytesText, durationText, linkHref, percentText, relativeText } from "./valueFormats";
import { DEFAULT_ROWS_MAX, type BlockField, type CallResult, type EachResult, type FieldFormat, type RowsColumn, type RuleTone, type Tool, type ToolBlock, type ToolCall } from "./types";

/** What Use mode shows for tool blocks, worked out as plain data so it can be tested without a screen. */

export const NO_VALUE = "—";

function isNumeric(v: unknown): v is number | string {
  if (typeof v === "number") return Number.isFinite(v);
  return typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v));
}

function plain(v: unknown): string {
  if (v === undefined || v === null || v === "") return NO_VALUE;
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return String(v);
  return JSON.stringify(v);
}

function asDate(v: unknown): Date | null {
  if (typeof v === "number" && Number.isFinite(v)) {
    // Seconds since 1970 are far smaller than milliseconds.
    const d = new Date(Math.abs(v) < 1e11 ? v * 1000 : v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) {
    // A date with no time is a calendar day, not midnight UTC (which would read as the day before west of Greenwich).
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
    const d = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** How each format is named where it is picked. */
export const FORMAT_LABELS: Record<FieldFormat, string> = {
  text: "Text",
  number: "Number",
  money: "Money",
  date: "Date",
  "yes-no": "Yes / no",
  percent: "Percent",
  bytes: "File size",
  duration: "Duration",
  relative: "Time ago",
  link: "Link",
};

/** A number a value reads as, for the formats that work on one. */
function numberOf(v: unknown): number | null {
  return isNumeric(v) ? Number(v) : null;
}

/** A value as text in the chosen format. Anything that does not fit the format is shown as it is. `now` is the moment "Time ago" counts from. */
export function formatFieldValue(value: unknown, format: FieldFormat, now: number = Date.now()): string {
  if (value === undefined || value === null || value === "") return NO_VALUE;
  switch (format) {
    case "number":
      return isNumeric(value) ? Number(value).toLocaleString(undefined, { maximumFractionDigits: 6 }) : plain(value);
    case "money":
      return isNumeric(value) ? Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : plain(value);
    case "percent": {
      const n = numberOf(value);
      return n === null ? plain(value) : percentText(n);
    }
    case "bytes": {
      const n = numberOf(value);
      return n === null ? plain(value) : bytesText(n);
    }
    case "duration": {
      const n = numberOf(value);
      return n === null ? plain(value) : durationText(n);
    }
    case "relative": {
      const d = asDate(value);
      return d ? relativeText(d.getTime(), now) : plain(value);
    }
    case "date": {
      const d = asDate(value);
      if (!d) return plain(value);
      const hasTime = typeof value === "number" || /[T ]\d{2}:\d{2}/.test(String(value));
      return hasTime ? d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : d.toLocaleDateString(undefined, { dateStyle: "medium" });
    }
    case "yes-no": {
      if (value === true || value === 1) return "Yes";
      if (value === false || value === 0) return "No";
      const s = String(value).trim().toLowerCase();
      if (["true", "yes", "y", "1"].includes(s)) return "Yes";
      if (["false", "no", "n", "0"].includes(s)) return "No";
      return plain(value);
    }
    default:
      return plain(value);
  }
}

/** The method and the part of the address after the host, placeholders left as typed: "GET /subscribers/{{subscriberId}}". */
export function requestLine(def: RequestDef | null): { method: string; path: string } | null {
  if (!def) return null;
  let url = def.url.trim();
  url = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "");
  // A base address kept in a variable: {{baseUrl}}/path.
  url = url.replace(/^\{\{[^}]+\}\}(?=[/?#]|$)/, "");
  if (url === "") url = "/";
  else if (!url.startsWith("/") && !url.startsWith("?") && !url.startsWith("{{")) url = `/${url}`;
  return { method: def.method, path: url };
}

// ---- what a call looks like ----

export type CallView =
  /** No lookup yet. */
  | { kind: "idle" }
  /** A lookup is running and this call has not started or finished. */
  | { kind: "waiting" }
  | { kind: "running" }
  | { kind: "ok"; status: number; ms?: number; pages?: number }
  | { kind: "http-error"; status: number; ms?: number; graphqlErrors?: string[]; partialData?: boolean; pages?: number }
  | { kind: "skipped"; message: string; missingRequest: boolean }
  | { kind: "network-error"; message: string }
  | { kind: "stopped" }
  /** A call that runs once per item: how many requests got an answer, and how many of those failed. */
  | { kind: "each"; sent: number; failed: number; ms?: number };

export interface CallViewInput {
  result: CallResult | undefined;
  /** The call has been sent and has not finished. */
  sending: boolean;
  /** A lookup is running. */
  lookingUp: boolean;
}

/**
 * What a block header says about an answer that was not sent for this call. "stored": a kept answer (the call's Reuse answers
 * time), with when it was fetched so the header can say how old it is. "in-flight": an identical call sent at the same time.
 */
export type ReuseNote = { kind: "stored"; fetchedAt: number | null } | { kind: "in-flight" };

export function reuseNote(result: Pick<CallResult, "reused" | "sentAt"> | undefined): ReuseNote | null {
  if (result?.reused === "in-flight") return { kind: "in-flight" };
  if (result?.reused !== "stored") return null;
  const at = result.sentAt ? Date.parse(result.sentAt) : NaN;
  return { kind: "stored", fetchedAt: Number.isNaN(at) ? null : at };
}

function hasGraphqlData(result: CallResult): boolean {
  const json = callBody(result);
  return isRecord(json) && json.data !== undefined && json.data !== null;
}

export function callView({ result, sending, lookingUp }: CallViewInput): CallView {
  if (!result) return sending ? { kind: "running" } : lookingUp ? { kind: "waiting" } : { kind: "idle" };
  if (result.each) {
    if (result.each.some((e) => e.state === "pending")) return { kind: "running" };
    const sent = result.each.filter((e) => e.state === "done" || e.state === "network-error");
    if (sent.length > 0) return { kind: "each", sent: sent.length, failed: result.each.filter(eachFailed).length, ms: result.durationMs };
  }
  switch (result.state) {
    case "done": {
      const status = result.status ?? result.response?.status ?? 0;
      const ms = result.durationMs ?? result.response?.durationMs;
      const pages = result.pageRun ? { pages: result.pageRun.pages } : {};
      if (result.graphqlErrors?.length) return { kind: "http-error", status, ms, graphqlErrors: result.graphqlErrors, ...(hasGraphqlData(result) ? { partialData: true } : {}), ...pages };
      return status >= 400 ? { kind: "http-error", status, ms, ...pages } : { kind: "ok", status, ms, ...pages };
    }
    case "skipped":
      return { kind: "skipped", message: result.message ?? "Skipped", missingRequest: result.reason === "missing-request" };
    case "network-error":
      return { kind: "network-error", message: result.error ?? "No response" };
    case "stopped":
      return { kind: "stopped" };
  }
}

export function pagesLabel(pages: number): string {
  return `${pages} ${pages === 1 ? "page" : "pages"}`;
}

/** For result cards, the error body already names HTTP and GraphQL failures. */
export function headerStatus(view: CallView): { text: string; tone: StatusTone | "faint"; loud: boolean } | null {
  if (view.kind === "http-error" || (view.kind === "ok" && view.status >= 200 && view.status < 300)) {
    const text = [
      ...(view.pages !== undefined ? [pagesLabel(view.pages)] : []),
      ...(view.ms !== undefined ? [formatElapsed(view.ms)] : []),
    ].join(" · ");
    return text ? { text, tone: "faint", loud: false } : null;
  }
  const text = statusLabel(view);
  return text ? { text, tone: statusTone(view), loud: view.kind === "network-error" } : null;
}

export function statusLabel(v: CallView): string {
  switch (v.kind) {
    case "ok":
    case "http-error": {
      const what = v.kind === "http-error" && v.graphqlErrors ? "GraphQL errors" : String(v.status);
      return [what, ...(v.pages !== undefined ? [pagesLabel(v.pages)] : []), ...(v.ms !== undefined ? [formatMs(v.ms)] : [])].join(" · ");
    }
    case "each": {
      const what = v.failed > 0 ? `${v.failed} of ${v.sent} failed` : `${v.sent} ${v.sent === 1 ? "request" : "requests"}`;
      return v.ms === undefined ? what : `${what} · ${formatMs(v.ms)}`;
    }
    case "running":
      return "Running";
    case "waiting":
      return "Waiting";
    case "skipped":
      return v.missingRequest ? "Request missing" : "Skipped";
    case "network-error":
      return "No response";
    case "stopped":
      return "Stopped";
    default:
      return "";
  }
}

export type StatusTone = "ok" | "bad" | "warn" | "muted" | "accent";

export function statusTone(v: CallView): StatusTone {
  switch (v.kind) {
    case "ok":
      return "ok";
    case "http-error":
    case "network-error":
      return "bad";
    case "each":
      return v.failed > 0 ? "bad" : "ok";
    case "skipped":
      return "warn";
    case "running":
      return "accent";
    default:
      return "muted";
  }
}

/** Whether Retry is offered: the call ended without a usable answer because of the server or the network. */
export function canRetry(v: CallView): boolean {
  return v.kind === "http-error" || v.kind === "network-error";
}

// ---- block content ----

/** How a value stands out from plain text: the tone its field's rules give it, and the address of a link value. */
export interface CellMark {
  tone?: RuleTone;
  /** An http or https address: the value is drawn as a link. */
  href?: string;
}

/** The mark of a value read from a response, or null when it is plain. */
function markOf(raw: unknown, f: BlockField): CellMark | null {
  const tone = toneFor(raw, f.rules);
  const href = f.format === "link" ? linkHref(raw) : null;
  return tone || href ? { ...(tone ? { tone } : {}), ...(href ? { href } : {}) } : null;
}

export interface FieldRow {
  label: string;
  value: string;
  mark?: CellMark;
  /** A list shown as a small table (a Fields block entry set to rows, or a saved field that holds a list). The same text is in `value`. */
  table?: FieldTable;
  empty?: EmptyReason;
}

function shown(r: ValueResult, format: FieldFormat): { text: string; empty?: EmptyReason } {
  return r.ok ? { text: formatFieldValue(r.value, format) } : { text: NO_VALUE, empty: r.reason };
}

export interface FieldTable {
  columns: string[];
  /** Every row. A screen shows the first `max` and says "and N more"; Save as HTML shows all. */
  rows: string[][];
  max: number;
}

/** How a list in a field reads when it is not a table: "3 items" for a list of records. */
function itemCount(n: number): string {
  return `${n} item${n === 1 ? "" : "s"}`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** One cell of an in-block table: a list inside the item reads "N items", a missing key a dash. */
function rowsCell(item: unknown, c: RowsColumn): string {
  const v = c.path.trim() === "" || c.path.trim() === "$" ? item : readPath(item, c.path);
  return Array.isArray(v) ? itemCount(v.length) : formatFieldValue(v, c.format);
}

/** Most columns a saved field's list gets when it draws itself as a table. */
const AUTO_COLUMNS = 3;

/**
 * What a saved field that holds a list shows, display only: records become a table (the first plain keys found across
 * the items), plain values are joined. Nothing is written to the tool.
 */
function autoRows(items: unknown[]): { columns: RowsColumn[]; joined?: string } {
  if (!items.some(isRecord)) return { columns: [], joined: items.map((x) => cellText(x)).join(", ") };
  const keys: string[] = [];
  for (const it of items) if (isRecord(it)) for (const [k, v] of Object.entries(it)) if (!keys.includes(k) && (v === null || typeof v !== "object")) keys.push(k);
  return { columns: keys.slice(0, AUTO_COLUMNS).map((k) => ({ path: k, label: k, format: "text" as const })) };
}

function tableOf(items: unknown[], columns: RowsColumn[], max: number): FieldTable {
  return { columns: columns.map((c) => c.label || c.path.replace(/^\$\.?/, "") || "Value"), rows: items.map((it) => columns.map((c) => rowsCell(it, c))), max };
}

function oneFieldRow(f: BlockField, call: ToolCall, result: CallResult | undefined, resolve?: ValueResolver): FieldRow {
  const label = f.label || f.path;
  const choice = f.list?.item;
  if (choice?.kind === "rows") {
    if (!f.list) return { label, value: NO_VALUE };
    const body = responseJson(result);
    if (!result || !body.ok) return { label, value: NO_VALUE, ...(body.ok ? {} : { empty: body.reason }) };
    const read = filtered(listSource(call, result, resolve), f.list.listId, choice.where);
    if (!read.ok) return { label, value: read.message };
    if (read.items.length === 0) return { label, value: "No items" };
    const table = tableOf(read.items, choice.columns, choice.max ?? DEFAULT_ROWS_MAX);
    return { label, value: itemCount(read.items.length), table };
  }
  const read = readCallValue(call, result, f.path, f.list, resolve);
  if (!read.ok) return { label, value: NO_VALUE, empty: read.reason };
  const raw = read.value;
  if (Array.isArray(raw) && !f.list) {
    // A saved plain field on a list: shown better, never converted.
    if (raw.length === 0) return { label, value: "No items" };
    const auto = autoRows(raw);
    if (auto.joined !== undefined) return { label, value: auto.joined };
    return { label, value: itemCount(raw.length), table: tableOf(raw, auto.columns, DEFAULT_ROWS_MAX) };
  }
  const mark = markOf(raw, f);
  return { label, value: formatFieldValue(raw, f.format), ...(mark ? { mark } : {}) };
}

/** Label and formatted value of each field of a "fields" block. */
export function fieldRows(block: ToolBlock, call: ToolCall, result: CallResult | undefined, resolve?: ValueResolver): FieldRow[] {
  return block.fields.map((f) => oneFieldRow(f, call, result, resolve));
}

/**
 * The list a table block shows. With `listId`, that list of the call. Otherwise a pick-a-row call uses its list path;
 * else the response itself, or its first list.
 */
export function tableRows(call: ToolCall, result: CallResult | undefined, listId?: string, resolve?: ValueResolver): unknown[] {
  if (!result || result.state !== "done") return [];
  if (listId !== undefined) return listItems(listSource(call, result, resolve), listId);
  const picked = pickRows(call, result);
  if (picked) return picked;
  if (call.pickRow) return [];
  return firstListIn(callBody(result)) ?? [];
}

export function firstListAt(value: unknown): { keys: string[]; list: unknown[] } | null {
  if (Array.isArray(value)) return { keys: [], list: value };
  if (!isRecord(value)) return null;
  const inner = Object.entries(value);
  const direct = inner.find(([, v]) => Array.isArray(v));
  if (direct) return { keys: [direct[0]], list: direct[1] as unknown[] };
  for (const [k, v] of inner) {
    const nested = isRecord(v) ? Object.entries(v).find(([, x]) => Array.isArray(x)) : undefined;
    if (nested) return { keys: [k, nested[0]], list: nested[1] as unknown[] };
  }
  return null;
}

function firstListIn(value: unknown): unknown[] | null {
  return firstListAt(value)?.list ?? null;
}

/** What a cell from a per-item call is waiting on or shows instead of a value. Null cells show their value. */
export interface CellStatus {
  kind: "waiting" | "running" | "failed" | "skipped" | "stopped" | "notrun";
  /** The per-item call the cell reads, and the item it is for (what Retry sends again). */
  callId: string;
  index: number;
}

export interface TableView {
  columns: string[];
  rows: string[][];
  /** Only for a table with columns from a per-item call: what each cell is doing when it shows no value (same shape as `rows`). */
  cellStatus?: (CellStatus | null)[][];
  /** Only when some cell is coloured by a rule or is a link: how each cell stands out (same shape as `rows`). */
  marks?: (CellMark | null)[][];
  /** Only for a table with columns from a per-item call that stopped at the item limit: "Ran for the first 25 of 40 devices". */
  notes?: string[];
  /** The row the lookup used: the picked row of a pick-a-row call, or the item the table's list hands on. */
  pickedIndex: number | null;
  /** Only for a table on a list: "No devices", or why the list could not be read. Null when there are rows. */
  note?: string | null;
  /** Only for a table with expandable rows: what each row shows when opened (same order as `rows`). */
  details?: RowDetail[];
  /** In place of `details` when asked for lazily: whether a row has anything to show, and what, read only for the rows asked about. */
  lazyDetails?: LazyRowDetails;
  empty?: EmptyReason;
}

export interface RowDetail {
  /** The item's other fields as label and value pairs. */
  pairs: FieldRow[];
  /** Each list inside the item as a small table. */
  tables: DetailTable[];
}

export interface DetailTable {
  name: string;
  columns: string[];
  rows: string[][];
  /** Rows left out because the list is long. */
  more: number;
}

/** Most columns and rows of an inner list shown in an opened row. */
export const DETAIL_MAX_COLUMNS = 8;
export const DETAIL_MAX_ROWS = 20;

function cellText(v: unknown): string {
  if (v === undefined || v === null || v === "") return NO_VALUE;
  if (typeof v === "string") return v;
  if (typeof v === "object") {
    const t = JSON.stringify(v);
    return t.length > 200 ? `${t.slice(0, 200)}…` : t;
  }
  return String(v);
}

/** The top-level key a column path reads ("$.model" and "model" give "model"), or null for deeper or odd paths. */
function columnKey(path: string): string | null {
  const m = /^(?:\$\.?)?([A-Za-z_][\w-]*)$/.exec(path.trim());
  return m ? m[1] : null;
}

export interface LazyRowDetails {
  has: (index: number) => boolean;
  get: (index: number) => RowDetail;
}

/** Whether `rowDetail(item, columnPaths)` has any pair or table, without building them. */
export function rowHasDetail(item: unknown, columnPaths: string[]): boolean {
  if (item === undefined) return false;
  if (!item || typeof item !== "object" || Array.isArray(item)) return true;
  const shown = new Set(columnPaths.map(columnKey).filter((k): k is string => k !== null));
  return Object.keys(item).some((k) => !shown.has(k));
}

/** What an opened row shows for one item: fields not already in a column, and arrays inside the item as small tables. */
export function rowDetail(item: unknown, columnPaths: string[], innerNames: Record<string, string> = {}): RowDetail {
  const pairs: FieldRow[] = [];
  const tables: DetailTable[] = [];
  if (!item || typeof item !== "object" || Array.isArray(item)) return { pairs: item === undefined ? [] : [{ label: "Value", value: cellText(item) }], tables };
  const shown = new Set(columnPaths.map(columnKey).filter((k): k is string => k !== null));
  for (const [key, value] of Object.entries(item as Record<string, unknown>)) {
    if (shown.has(key)) continue;
    if (Array.isArray(value)) {
      const objs = value.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x));
      const name = innerNames[key] ?? key;
      if (objs.length === 0) {
        tables.push({ name, columns: ["Value"], rows: value.slice(0, DETAIL_MAX_ROWS).map((x) => [cellText(x)]), more: Math.max(0, value.length - DETAIL_MAX_ROWS) });
        continue;
      }
      const cols: string[] = [];
      for (const o of objs) for (const [k, v] of Object.entries(o)) if (!cols.includes(k) && (v === null || typeof v !== "object")) cols.push(k);
      const columns = cols.slice(0, DETAIL_MAX_COLUMNS);
      tables.push({ name, columns, rows: objs.slice(0, DETAIL_MAX_ROWS).map((o) => columns.map((c) => cellText(o[c]))), more: Math.max(0, objs.length - DETAIL_MAX_ROWS) });
    } else {
      pairs.push({ label: key, value: cellText(value) });
    }
  }
  return { pairs, tables };
}

/** One cell of a per-item column: the item's value, or what the item is doing (Running, HTTP 500, ...). */
type Cell = { text: string; status: CellStatus | null; mark?: CellMark | null };

function eachCell(f: BlockField, index: number, results: Record<string, CallResult> | undefined): Cell {
  const callId = f.callId!;
  const r = results?.[callId];
  if (!r?.each) return r && r.state !== "done" ? { text: r.state === "skipped" ? "Skipped" : r.state === "stopped" ? "Stopped" : "No response", status: { kind: r.state === "stopped" ? "stopped" : r.state === "skipped" ? "skipped" : "failed", callId, index } } : { text: "Waiting", status: { kind: "waiting", callId, index } };
  const e = r.each.find((x) => x.index === index);
  if (!e) return { text: "Not run", status: { kind: "notrun", callId, index } };
  switch (e.state) {
    case "pending":
      return { text: "Running", status: { kind: "running", callId, index } };
    case "skipped":
      return { text: "Skipped", status: { kind: "skipped", callId, index } };
    case "stopped":
      return { text: "Stopped", status: { kind: "stopped", callId, index } };
    case "network-error":
      return { text: "No response", status: { kind: "failed", callId, index } };
    case "done": {
      const status = e.status ?? e.response?.status ?? 0;
      if (status >= 400) return { text: `HTTP ${status}`, status: { kind: "failed", callId, index } };
      if (e.graphqlErrors?.length) return { text: "GraphQL errors", status: { kind: "failed", callId, index } };
      const read = readResponseValue(e, f.path);
      return { text: shown(read, f.format).text, status: null, mark: read.ok ? markOf(read.value, f) : null };
    }
  }
}

/** The name of the list a per-item call runs over ("Devices"), or "items". */
export function perItemListName(tool: Tool, call: ToolCall): string {
  const plan = eachPlan(call);
  const source = plan ? tool.calls.find((c) => c.id === plan.sourceId) : undefined;
  return (plan && source ? source.lists?.find((l) => l.id === plan.listId)?.name : undefined) ?? "items";
}

/** "Ran for the first 25 of 40 devices", or null when every item ran. */
export function eachCapNote(listName: string, result: CallResult | undefined): string | null {
  if (!result?.each || result.eachTotal === undefined || result.eachTotal <= result.each.length) return null;
  return `Ran for the first ${result.each.length} of ${result.eachTotal} ${listName.trim().toLowerCase()}`;
}

function tableEmpty(call: ToolCall, result: CallResult | undefined, listId: string | undefined): EmptyReason | undefined {
  const body = responseJson(result);
  if (!body.ok) return body.reason;
  if (listId !== undefined || call.pickRow) return undefined;
  return firstListIn(body.value) ? undefined : { kind: "no-list" };
}

export function visibleColumns(block: ToolBlock): BlockField[] {
  const shownCols = block.fields.filter((f) => f.hidden !== true);
  return shownCols.length > 0 ? shownCols : block.fields;
}

export function sortKey(v: unknown, format: FieldFormat = "text"): SortKey {
  if (v === undefined || v === null || v === "") return null;
  if (format === "date" || format === "relative") {
    const d = asDate(v);
    if (d) return d.getTime();
  }
  if (typeof v === "number") return Number.isFinite(v) ? v : String(v);
  if (typeof v === "string") {
    if (/^\s*[+-]?(\d+\.?\d*|\.\d+)\s*$/.test(v)) return Number(v);
    const d = /^\d{4}-\d{2}-\d{2}/.test(v) ? asDate(v) : null;
    return d ? d.getTime() : v;
  }
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

export function tableSortKeys(block: ToolBlock, call: ToolCall, result: CallResult | undefined, resolve?: ValueResolver, results?: Record<string, CallResult>): SortKey[][] {
  const cols = visibleColumns(block);
  return tableRows(call, result, block.listId, resolve).map((row, ri) => cols.map((c) => (c.callId !== undefined ? sortKey(eachCell(c, ri, results).text) : sortKey(readPath(row, c.path), c.format))));
}

/**
 * A table block's columns, rows and marks. With `lazyDetails` an expandable table gives `lazyDetails` in place of `details`, so a
 * row's details are built only when it is opened; the saved HTML page asks for every row's details up front.
 */
export function tableView(block: ToolBlock, call: ToolCall, result: CallResult | undefined, resolve?: ValueResolver, results?: Record<string, CallResult>, opts: { lazyDetails?: boolean } = {}): TableView {
  const cols = visibleColumns(block);
  const perItem = cols.some((c) => c.callId !== undefined);
  const items = tableRows(call, result, block.listId, resolve);
  const cells = items.map((row, ri) =>
    cols.map((c): Cell => {
      if (c.callId !== undefined) return eachCell(c, ri, results);
      const raw = readPath(row, c.path);
      return { text: formatFieldValue(raw, c.format), status: null, mark: markOf(raw, c) };
    }),
  );
  const rows = cells.map((r) => r.map((c) => c.text));
  let pickedIndex = result?.picked?.index ?? null;
  let note: string | null = null;
  if (block.listId !== undefined && result?.state === "done") {
    const src = listSource(call, result, resolve);
    // The item the user picked in this list's table, else the one the list's own rule hands on.
    const pick = src.picks?.[block.listId];
    const chosen = chooseItem(src, block.listId);
    pickedIndex = pick && Number.isInteger(pick.index) && pick.index >= 0 && pick.index < rows.length ? pick.index : chosen.ok ? chosen.index : null;
    note = rows.length === 0 ? listNote(src, block.listId) : null;
  }
  const view: TableView = { columns: cols.map((c) => c.label || c.path), rows, pickedIndex, ...(block.listId !== undefined ? { note } : {}) };
  if (perItem) {
    view.cellStatus = cells.map((r) => r.map((c) => c.status));
    const listName = call.lists?.find((l) => l.id === block.listId)?.name ?? "items";
    const notes = [...new Set(cols.map((c) => c.callId).filter((id): id is string => id !== undefined))].map((id) => eachCapNote(listName, results?.[id])).filter((n): n is string => n !== null);
    if (notes.length > 0) view.notes = notes;
  }
  if (cells.some((r) => r.some((c) => c.mark))) view.marks = cells.map((r) => r.map((c) => c.mark ?? null));
  const empty = rows.length === 0 ? tableEmpty(call, result, block.listId) : undefined;
  if (empty) view.empty = empty;
  if (block.expandable === true) {
    // Inner lists the call defines under this table's list carry their own names.
    const innerNames: Record<string, string> = {};
    for (const l of call.lists ?? []) if (l.parentListId !== undefined && l.parentListId === block.listId) innerNames[l.path.replace(/^\$\.?/, "")] = l.name;
    const paths = cols.map((c) => c.path);
    if (opts.lazyDetails) view.lazyDetails = { has: (i) => rowHasDetail(items[i], paths), get: (i) => rowDetail(items[i], paths, innerNames) };
    else view.details = items.map((row) => rowDetail(row, paths, innerNames));
  }
  return view;
}

export interface NumberView {
  value: string;
  unit: string;
  tone?: RuleTone;
  empty?: EmptyReason;
}

/** A number block: the first field, the unit typed in the block's text. */
export function numberView(block: ToolBlock, call: ToolCall, result: CallResult | undefined, resolve?: ValueResolver): NumberView {
  const f = block.fields[0];
  const unit = block.text?.trim() ?? "";
  if (!f) return { value: NO_VALUE, unit };
  const read = readCallValue(call, result, f.path, f.list, resolve);
  const v = shown(read, f.format === "text" ? "number" : f.format);
  const tone = read.ok ? toneFor(read.value, f.rules) : undefined;
  return { value: v.text, unit, ...(tone ? { tone } : {}), ...(v.empty ? { empty: v.empty } : {}) };
}

export type BadgeColour = "green" | "amber" | "red" | "blue" | "grey";
export const BADGE_COLOURS: readonly BadgeColour[] = ["green", "amber", "red", "blue", "grey"];

/**
 * The colour map of a status block is kept in its text, one `value = colour` per line:
 *   active = green
 *   suspended = red
 * Matching ignores case. Colours: green, amber, red, blue, grey.
 */
export function parseColourMap(text: string | undefined): Record<string, BadgeColour> {
  const out: Record<string, BadgeColour> = {};
  for (const line of (text ?? "").split(/\r?\n/)) {
    const i = line.lastIndexOf("=");
    if (i < 1) continue;
    const colour = line.slice(i + 1).trim().toLowerCase() as BadgeColour;
    if (BADGE_COLOURS.includes(colour)) out[line.slice(0, i).trim().toLowerCase()] = colour;
  }
  return out;
}

export interface StatusView {
  text: string;
  colour: BadgeColour;
  empty?: EmptyReason;
}

export function statusBadgeView(block: ToolBlock, call: ToolCall, result: CallResult | undefined, resolve?: ValueResolver): StatusView {
  const f = block.fields[0];
  const v = f ? shown(readCallValue(call, result, f.path, f.list, resolve), f.format) : { text: NO_VALUE };
  const colour = parseColourMap(block.text)[v.text.toLowerCase()] ?? "grey";
  return { text: v.text, colour, ...(v.empty ? { empty: v.empty } : {}) };
}

/** The JSON a json block shows: one path of the response, or the whole body (pretty-printed when it is JSON). */
export function jsonText(block: ToolBlock, call: ToolCall, result: CallResult | undefined, resolve?: ValueResolver): string {
  if (!result?.response) return "";
  const first = block.fields[0];
  const path = first?.path.trim();
  if (first?.list) {
    // A field in a list: no path (or $) is the whole item.
    const v = readCallField(call, result, path === "$" ? "" : (path ?? ""), first.list, resolve);
    return v === undefined ? "" : JSON.stringify(v, null, 2);
  }
  if (path && path !== "$") {
    const v = readCallField(call, result, path);
    return v === undefined ? "" : JSON.stringify(v, null, 2);
  }
  if (call.pickRow) {
    const v = callData(call, result);
    if (v !== undefined) return JSON.stringify(v, null, 2);
  }
  return prettyBody(result.response.body).text;
}

/** The name of one item of a per-item call: its label, else its place in the list. */
export function eachLabel(e: EachResult): string {
  return e.key ?? `Item ${e.index + 1}`;
}

/** What one item of a per-item call came to, in a few words ("200 · 120 ms", "No response", "Running"). */
export function eachStatusText(e: EachResult): string {
  switch (e.state) {
    case "pending":
      return "Running";
    case "done": {
      const status = e.status ?? e.response?.status ?? 0;
      return e.durationMs === undefined ? String(status) : `${status} · ${formatMs(e.durationMs)}`;
    }
    case "network-error":
      return "No response";
    case "skipped":
      return e.message ?? "Skipped";
    case "stopped":
      return "Stopped";
  }
}

/** The response body as text, for Show raw response and Copy. */
export function rawResponseText(result: CallResult | undefined): string {
  if (!result) return "";
  if (result.each) return result.each.map((e) => `${eachLabel(e)}\n${e.response ? prettyBody(e.response.body).text : (e.error ?? e.message ?? "")}`).join("\n\n");
  if (result.response) return prettyBody(result.response.body).text;
  return result.error ?? result.message ?? "";
}

// ---- the whole lookup ----

/** How many calls are done and how many are running, for the line above the blocks. */
export function progressCounts(tool: Tool, results: Record<string, CallResult>, sending: readonly string[]): { done: number; running: number; total: number } {
  const lookups = tool.calls.filter((c) => !c.write);
  return { done: lookups.filter((c) => results[c.id] && !results[c.id].each?.some((e) => e.state === "pending")).length, running: sending.filter((id) => !results[id]).length, total: lookups.length };
}

/** Text for Copy all: each call's request and answer, one after the other. */
export function lookupAsText(tool: Tool, results: Record<string, CallResult>, findRequest: RequestLookup): string {
  const parts: string[] = [tool.name];
  for (const call of tool.calls) {
    if (call.write) continue;
    const r = results[call.id];
    if (!r) continue;
    const line = requestLine(findRequest(call.requestId));
    const head = `${call.name}${line ? ` (${line.method} ${line.path})` : ""} · ${statusLabel(callView({ result: r, sending: false, lookingUp: false }))}`;
    if (r.each) {
      // One entry per item, each with its own answer.
      const note = eachCapNote(perItemListName(tool, call), r);
      parts.push(note ? `${head}\n${note}` : head);
      for (const e of r.each) {
        const entryHead = `${call.name} · ${eachLabel(e)} · ${eachStatusText(e)}`;
        const entryBody = e.state === "skipped" ? "" : e.response ? prettyBody(e.response.body).text : (e.error ?? "");
        parts.push(entryBody ? `${entryHead}\n${entryBody}` : entryHead);
      }
      continue;
    }
    const body = r.state === "skipped" ? (r.message ?? "") : rawResponseText(r);
    const picked = picksText(call, r);
    const top = picked ? `${head}\nPicked ${picked}` : head;
    parts.push(body ? `${top}\n${body}` : top);
  }
  return parts.join("\n\n");
}

/** What was picked in each list of a call, as "Devices: iPhone 15; Services: Mobile". Empty when nothing was picked in a list. Pick-a-row calls are not covered. */
export function picksText(call: ToolCall, result: CallResult): string {
  const picks = result.picks;
  if (!picks) return "";
  return (call.lists ?? [])
    .filter((l) => picks[l.id])
    .map((l) => `${l.name}: ${picks[l.id].key ?? `row ${picks[l.id].index + 1}`}`)
    .join("; ");
}

/** The inputs of a saved lookup on one line: "subscriberId: 100234". */
export function inputsSummary(inputs: Record<string, string>): string {
  return Object.entries(inputs)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}: ${v}`)
    .join(" · ");
}

/** Enter in a text input runs the lookup. Not while an input method is composing text. */
export function runsOnEnter(e: { key: string; shiftKey?: boolean; altKey?: boolean; isComposing?: boolean }): boolean {
  return e.key === "Enter" && !e.shiftKey && !e.altKey && !e.isComposing;
}

/** Placeholder names the tool's calls leave to the environment (not filled by an input, another call or a fixed value), for the Variables panel. */
export function environmentNames(tool: Tool, findRequest: RequestLookup): string[] {
  const names = new Set<string>();
  for (const call of tool.calls) {
    const def = findRequest(call.requestId);
    if (!def) continue;
    for (const p of requestPlaceholders(def)) {
      const m = call.mappings[p];
      if (!(m && (m.input || m.call || m.fixed))) names.add(p);
    }
  }
  return [...names];
}
