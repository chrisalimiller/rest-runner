import { newId } from "./ids";
import { maskSecrets, SECRET_MASK } from "./secrets";
import { isPlainObject, load } from "./storage";
import { parsePath, readSteps } from "./testing/jsonPath";

/**
 * Batch response capture: named values read from a response while a CSV batch (Requests) or a
 * Loop over CSV (Flows) runs. Each value is read once, from the live response, before any body is
 * cut for saving, and is stored as a typed cell next to a snapshot of the columns it belongs to.
 */

export const MAX_CAPTURE_RULES = 20;
export const MAX_CAPTURE_LABEL = 80;
export const MAX_CAPTURE_PATH = 500;
/** A captured text value is cut to this many characters. */
export const MAX_CAPTURE_VALUE_CHARS = 2000;
/** A response larger than this (characters, or bytes when the size is known) is not parsed. Equal to the report redaction bound. */
export const MAX_CAPTURE_PARSE_CHARS = 8 * 1024 * 1024;
/** Requests keeps rules for this many requests, most recently used first. */
export const MAX_CAPTURE_REQUESTS = 200;

export interface CaptureRule {
  id: string;
  /** The column name. */
  label: string;
  /** A response path such as `$.data.account.status`. Body only. */
  path: string;
  /** Flows only: the Run request step inside the loop that supplies the value. */
  sourceNodeId?: string;
}

/** The copy of a rule a saved run keeps, in display order. Later edits to the rule do not change it. */
export interface CaptureColumn {
  ruleId: string;
  label: string;
  path: string;
  sourceNodeId?: string;
  sourceLabel?: string;
}

/**
 * One captured value. `status` is the discriminant (the report redaction leaves a key named `status` alone).
 * JSON null is `ok` with a `null` value, so it differs from an empty string and from `missing`.
 */
export type CaptureCell =
  | { status: "ok"; value: string | number | boolean | null; /** Characters before the value was cut. */ cut?: number; /** A secret was masked in the value. */ redacted?: true }
  | { status: CaptureProblem };

export type CaptureProblem = "missing" | "not-scalar" | "invalid-json" | "too-large" | "no-response" | "skipped" | "bad-path";

export const PROBLEM_LABELS: Record<CaptureProblem, string> = {
  missing: "Not in the response",
  "not-scalar": "An object or list",
  "invalid-json": "Not JSON",
  "too-large": "Response too large",
  "no-response": "No response",
  skipped: "Step skipped",
  "bad-path": "Invalid path",
};

const PROBLEMS = Object.keys(PROBLEM_LABELS) as CaptureProblem[];

/** A rule with its path split once, so a batch does not parse it per row. */
export interface CompiledCapture {
  rule: CaptureRule;
  column: CaptureColumn;
  /** Null when the path cannot be read (see checkCapturePath). */
  steps: (string | number)[] | null;
}

/** What a capture reads: the live response, not the copy that is cut for saving. */
export interface CaptureSource {
  body: string;
  bodyBase64?: string;
  sizeBytes?: number;
}

/** Why a path cannot be used, or null when it can. */
export function checkCapturePath(path: string): string | null {
  const p = path.trim();
  if (p === "" || p === "$") return "Enter a path such as $.data.status.";
  if (p.length > MAX_CAPTURE_PATH) return `A path can have at most ${MAX_CAPTURE_PATH} characters.`;
  if (p.startsWith("@")) return "Only the response body can be captured, not a header.";
  for (let i = p.indexOf("["); i !== -1; i = p.indexOf("[", i + 1)) {
    const close = p.indexOf("]", i);
    if (close === -1) break;
    const inner = p.slice(i + 1, close).trim();
    if (inner === "") return "A [ ] needs an index or a quoted name.";
    if (/^["']/.test(inner) && !/^(["']).*\1$/.test(inner)) return 'A quoted name needs the same quote at both ends, like ["name"].';
  }
  try {
    parsePath(p);
  } catch (e) {
    return e instanceof Error ? e.message : "This path cannot be read.";
  }
  return null;
}

/** Why a label cannot be used, or null. */
export function checkCaptureLabel(label: string): string | null {
  const l = label.trim();
  if (l === "") return "Name the column.";
  if (l.length > MAX_CAPTURE_LABEL) return `A column name can have at most ${MAX_CAPTURE_LABEL} characters.`;
  return null;
}

export function newCaptureRule(sourceNodeId?: string): CaptureRule {
  return { id: newId(), label: "", path: "", ...(sourceNodeId !== undefined ? { sourceNodeId } : {}) };
}

/**
 * Keeps the rules that are usable and drops the rest. Never throws. A rule keeps its text as typed
 * (even an unusable path), so the editor can show what is wrong; compile turns such a path into `bad-path`.
 */
export function cleanCaptureRules(input: unknown, options: { sourceRequired?: boolean } = {}): CaptureRule[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: CaptureRule[] = [];
  for (const r of input) {
    if (out.length >= MAX_CAPTURE_RULES) break;
    if (!isPlainObject(r) || typeof r.id !== "string" || r.id === "" || seen.has(r.id)) continue;
    if (typeof r.label !== "string" || typeof r.path !== "string") continue;
    const source = typeof r.sourceNodeId === "string" && r.sourceNodeId !== "" ? r.sourceNodeId : undefined;
    if (options.sourceRequired && source === undefined) continue;
    seen.add(r.id);
    out.push({ id: r.id, label: r.label.slice(0, MAX_CAPTURE_LABEL), path: r.path.slice(0, MAX_CAPTURE_PATH), ...(source !== undefined ? { sourceNodeId: source } : {}) });
  }
  return out;
}

/** Rules ready to run: the usable ones only (a named column with a readable path), each path split once. */
export function compileCaptureRules(rules: readonly CaptureRule[], sourceLabel?: (nodeId: string) => string | undefined): CompiledCapture[] {
  return rules
    .filter((r) => checkCaptureLabel(r.label) === null)
    .slice(0, MAX_CAPTURE_RULES)
    .map((rule) => {
      let steps: (string | number)[] | null = null;
      if (checkCapturePath(rule.path) === null) {
        try {
          steps = parsePath(rule.path);
        } catch {
          steps = null;
        }
      }
      const label = rule.sourceNodeId !== undefined ? sourceLabel?.(rule.sourceNodeId) : undefined;
      const column: CaptureColumn = {
        ruleId: rule.id,
        label: rule.label.trim(),
        path: rule.path.trim(),
        ...(rule.sourceNodeId !== undefined ? { sourceNodeId: rule.sourceNodeId } : {}),
        ...(label !== undefined ? { sourceLabel: label } : {}),
      };
      return { rule, column, steps };
    });
}

export function captureColumns(compiled: readonly CompiledCapture[]): CaptureColumn[] {
  return compiled.map((c) => c.column);
}

/** One cell per rule, all with the same problem. */
export function problemCells(count: number, status: CaptureProblem): CaptureCell[] {
  return Array.from({ length: count }, () => ({ status }));
}

function cutText(s: string): { value: string; cut?: number } {
  if (s.length <= MAX_CAPTURE_VALUE_CHARS) return { value: s };
  let end = MAX_CAPTURE_VALUE_CHARS;
  const last = s.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { value: s.slice(0, end), cut: s.length };
}

/** Masks, then cuts, so a secret is never split by the cut. A number or boolean equal to a secret becomes a masked string. */
function scalarCell(value: unknown, secrets: readonly string[]): CaptureCell {
  if (value === null) return { status: "ok", value: null };
  if (typeof value === "string") {
    const masked = secrets.length ? maskSecrets(value, secrets) : value;
    return { status: "ok", ...cutText(masked), ...(masked !== value ? { redacted: true as const } : {}) };
  }
  if (typeof value === "number" && !Number.isFinite(value)) return { status: "not-scalar" };
  if (typeof value === "number" && secrets.some((secret) => secret.trim() !== "" && Number(secret) === value)) {
    return { status: "ok", value: "••••••", redacted: true };
  }
  if (typeof value === "number" || typeof value === "boolean") {
    const text = String(value);
    const masked = secrets.length ? maskSecrets(text, secrets) : text;
    return masked === text ? { status: "ok", value } : { status: "ok", value: masked, redacted: true };
  }
  return { status: "not-scalar" };
}

/** A string, or a number with a secret in it, which a saved answer holds as a bare mask. */
const STRING_OR_MASK = new RegExp(`"(?:[^"\\\\]|\\\\.)*"|[-+.\\w]*${SECRET_MASK}[-+.\\w${SECRET_MASK[0]}]*`, "g");

/** Null when `body` is not JSON. `text` is `body`, or what makes it JSON again after a secret number in it was masked. */
export function readJson(body: string): { text: string; value: unknown } | null {
  try {
    return { text: body, value: JSON.parse(body) };
  } catch {
    if (!body.includes(SECRET_MASK)) return null;
  }
  try {
    const text = body.replace(STRING_OR_MASK, (part) => (part.startsWith('"') ? part : `"${SECRET_MASK}"`));
    return { text, value: JSON.parse(text) };
  } catch {
    return null;
  }
}

/**
 * Reads every rule from one response, parsing it at most once. With no response every cell is
 * `no-response`. A capture never throws and never changes the call it came from.
 */
export function evaluateCaptures(compiled: readonly CompiledCapture[], response: CaptureSource | null | undefined, secrets: readonly string[] = []): CaptureCell[] {
  if (compiled.length === 0) return [];
  if (!response) return problemCells(compiled.length, "no-response");
  const size = Math.max(response.body.length, response.sizeBytes ?? 0);
  if (size > MAX_CAPTURE_PARSE_CHARS) return problemCells(compiled.length, "too-large");
  let parsed: unknown;
  let parseable = response.bodyBase64 === undefined && response.body.trim() !== "";
  if (parseable) {
    const read = readJson(response.body);
    if (read) parsed = read.value;
    else parseable = false;
  }
  return compiled.map((c): CaptureCell => {
    if (c.steps === null) return { status: "bad-path" };
    if (!parseable) return { status: "invalid-json" };
    const value = readSteps(parsed, c.steps);
    if (value === undefined) return { status: "missing" };
    return scalarCell(value, secrets);
  });
}

/** Parses a sample body for the editor. */
export function parseSample(response: CaptureSource): { ok: true; value: unknown } | { ok: false; reason: string } {
  if (response.bodyBase64 !== undefined) return { ok: false, reason: "The sample is not text." };
  if (response.body.trim() === "") return { ok: false, reason: "The sample has an empty body." };
  if (response.body.length > MAX_CAPTURE_PARSE_CHARS) return { ok: false, reason: "The sample is too large to browse." };
  const read = readJson(response.body);
  if (read) return { ok: true, value: read.value };
  const cut = response.sizeBytes !== undefined && response.sizeBytes > response.body.length;
  return { ok: false, reason: cut ? "The saved sample was cut short, so it is not valid JSON. Type the path instead." : "The sample is not JSON." };
}

/* ---------- Reading saved data ---------- */

function isCell(c: unknown): c is CaptureCell {
  if (!isPlainObject(c)) return false;
  if (c.status === "ok") return c.value === null || ["string", "number", "boolean"].includes(typeof c.value);
  return typeof c.status === "string" && (PROBLEMS as string[]).includes(c.status);
}

/** Exactly one cell per column: a missing or damaged cell reads as `missing`. */
export function alignCells(columns: readonly CaptureColumn[], cells: readonly unknown[] | undefined): CaptureCell[] {
  return columns.map((_, i) => (cells && isCell(cells[i]) ? (cells[i] as CaptureCell) : { status: "missing" }));
}

/** Column names for display: a repeated name gets " (2)", " (3)" so the columns stay apart. */
export function displayLabels(columns: readonly CaptureColumn[]): string[] {
  const seen = new Map<string, number>();
  return columns.map((c) => {
    const n = (seen.get(c.label) ?? 0) + 1;
    seen.set(c.label, n);
    return n === 1 ? c.label : `${c.label} (${n})`;
  });
}

/** The value as shown on screen and in HTML. JSON null reads `null` and an empty string reads as empty; the tone tells them apart. */
export function cellDisplay(cell: CaptureCell): { text: string; tone: "value" | "null" | "empty" | "problem" } {
  if (cell.status !== "ok") return { text: PROBLEM_LABELS[cell.status], tone: "problem" };
  if (cell.value === null) return { text: "null", tone: "null" };
  if (cell.value === "") return { text: "(empty)", tone: "empty" };
  const text = String(cell.value);
  return { text: cell.cut ? `${text}… (${cell.cut.toLocaleString("en-US")} characters, cut)` : text, tone: "value" };
}

/** The CSV status column: `ok` for a value, `null` for JSON null (its value cell is blank, like an empty string's), else the problem. */
export function cellStatusText(cell: CaptureCell): string {
  if (cell.status !== "ok") return cell.status;
  return cell.value === null ? "null" : cell.cut ? "cut" : "ok";
}

/** The CSV value cell: numbers stay numbers (so -5 is not guarded as a formula), text is guarded by the CSV writer. */
export function cellCsvValue(cell: CaptureCell): string | number {
  if (cell.status !== "ok" || cell.value === null) return "";
  if (typeof cell.value === "boolean") return cell.value ? "true" : "false";
  return cell.value;
}

/** Header cells for the capture columns: the name, then `<name> status`. */
export function captureCsvHeaders(columns: readonly CaptureColumn[], reserved: readonly string[] = []): string[] {
  const used = new Set(reserved);
  return columns.flatMap(({ label }) => {
    let name = label;
    let suffix = 2;
    while (used.has(name) || used.has(`${name} status`)) name = `${label} (${suffix++})`;
    const status = `${name} status`;
    used.add(name);
    used.add(status);
    return [name, status];
  });
}

export function captureCsvCells(columns: readonly CaptureColumn[], cells: readonly unknown[] | undefined): (string | number)[] {
  return alignCells(columns, cells).flatMap((c) => [cellCsvValue(c), cellStatusText(c)]);
}

/* ---------- Requests rules ---------- */

export const REQUEST_CAPTURES_KEY = "rest-runner.batch-captures";

type RequestCaptures = [requestId: string, rules: CaptureRule[]][];

function loadAll(): RequestCaptures {
  const raw = load<unknown>(REQUEST_CAPTURES_KEY, [], Array.isArray);
  if (!Array.isArray(raw)) return [];
  const out: RequestCaptures = [];
  for (const item of raw) {
    if (!Array.isArray(item) || typeof item[0] !== "string") continue;
    const rules = cleanCaptureRules(item[1]);
    if (rules.length) out.push([item[0], rules]);
  }
  return out.slice(0, MAX_CAPTURE_REQUESTS);
}

/** The rules saved for a request, or none. */
export function loadRequestCaptures(requestId: string): CaptureRule[] {
  return loadAll().find(([id]) => id === requestId)?.[1] ?? [];
}

