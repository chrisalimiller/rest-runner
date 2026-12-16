import { parsePath, readPath } from "../testing/jsonPath";
import { base64ToBytes, sniffImageMime } from "../responseBody";
import type { RegexRun, RegexStop } from "../testing/regex";
import type { Base64, ResponseResult } from "../types";
import { csvData, parseXml } from "./bodyData";
import type { EachResult } from "./types";

export type ResponseKind = "json" | "text" | "html" | "xml" | "csv" | "binary" | "empty";
export type NonJsonKind = Exclude<ResponseKind, "json">;
export type DataKind = "json" | "csv" | "xml";
export type NonDataKind = Exclude<ResponseKind, DataKind>;

export type ParsedBody = { kind: DataKind; value: unknown } | { kind: "csv" | "xml"; error: string } | { kind: NonDataKind };

function headerValue(headers: readonly [string, string][], name: string): string | undefined {
  const wanted = name.toLowerCase();
  const found = headers.filter(([k]) => k.toLowerCase() === wanted).map(([, v]) => v);
  return found.length > 0 ? found.join(", ") : undefined;
}

const BINARY_MIME = /^(image|audio|video|font)\/|^application\/(octet-stream|pdf|zip|gzip|x-gzip|x-tar|x-7z-compressed|x-protobuf|protobuf|msgpack|wasm)$/;

function looksBinary(body: string): boolean {
  const head = body.slice(0, 1024);
  if (head.includes("\u0000")) return true;
  let bad = 0;
  for (const ch of head) if (ch === "�") bad += 1;
  return bad * 20 > head.length;
}

function sniffKind(contentType: string, body: string): NonJsonKind {
  const mime = contentType.split(";")[0].trim().toLowerCase();
  if (mime === "text/html" || mime === "application/xhtml+xml") return "html";
  if (/(^|[/+])xml$/.test(mime)) return "xml";
  if (mime === "text/csv" || mime === "application/csv" || mime === "text/tab-separated-values") return "csv";
  if (BINARY_MIME.test(mime) || looksBinary(body)) return "binary";
  const head = body.trimStart();
  if (/^<!doctype\s+html|^<html[\s>]/i.test(head)) return "html";
  if (/^<\?xml|^<[A-Za-z][^>]*>/.test(head) && body.trimEnd().endsWith(">")) return "xml";
  return "text";
}

const parsedBodies = new WeakMap<ResponseResult, ParsedBody>();

export function parsedBody(response: ResponseResult): ParsedBody {
  const known = parsedBodies.get(response);
  if (known) return known;
  let parsed: ParsedBody;
  if (response.body.trim() === "") parsed = { kind: "empty" };
  else {
    try {
      parsed = { kind: "json", value: JSON.parse(response.body) };
    } catch {
      const contentType = headerValue(response.headers, "content-type") ?? "";
      const kind = sniffKind(contentType, response.body);
      if (kind === "csv" || kind === "xml") {
        const read = kind === "csv" ? csvData(response.body, contentType) : parseXml(response.body);
        parsed = read.ok ? { kind, value: read.value } : { kind, error: read.message };
      } else parsed = { kind };
    }
  }
  parsedBodies.set(response, parsed);
  return parsed;
}

export type PatternStopped = "timeout" | "too-large" | "unavailable";

export type EmptyReason =
  | { kind: "not-json"; body: NonDataKind }
  | { kind: "unreadable"; body: "csv" | "xml"; message: string }
  | { kind: "path-missing"; step: string | number; at: string }
  | { kind: "no-header"; name: string }
  | { kind: "bad-path"; message: string }
  | { kind: "list"; message: string }
  | { kind: "bad-transform"; message: string }
  | { kind: "no-row" }
  | { kind: "no-list" }
  | { kind: "call-failed"; error?: string }
  | { kind: "not-run"; state: "not-sent" | "skipped" | "stopped"; message?: string }
  | { kind: "not-text"; body: "binary" | "empty" }
  | { kind: "no-match"; pattern: string }
  | { kind: "bad-pattern"; message: string }
  | { kind: "pattern-stopped"; why: PatternStopped }
  | { kind: "not-image"; contentType: string }
  | { kind: "no-image-bytes" };

export type ValueResult = { ok: true; value: unknown } | { ok: false; reason: EmptyReason };

const KIND_NAME: Record<NonJsonKind, string> = { text: "text", html: "HTML", xml: "XML", csv: "CSV", binary: "binary data", empty: "empty" };

function stepPath(parent: string, step: string | number): string {
  if (typeof step === "number") return `${parent}[${step}]`;
  if (/^[A-Za-z_][\w-]*$/.test(step)) return `${parent}.${step}`;
  return `${parent}[${step.includes('"') ? `'${step}'` : `"${step}"`}]`;
}

const PATTERN_STOPPED: Record<PatternStopped, string> = {
  timeout: "Pattern took too long and was stopped",
  "too-large": "The response or the pattern is too large to search",
  unavailable: "The pattern could not be run here",
};

type Messages = { [K in EmptyReason["kind"]]: (r: Extract<EmptyReason, { kind: K }>) => string };

const MESSAGES: Messages = {
  "not-json": (r) => (r.body === "empty" ? "Response body is empty" : `Response is ${KIND_NAME[r.body]}, not JSON`),
  unreadable: (r) => `Response is ${KIND_NAME[r.body]} that cannot be read (${r.message})`,
  "path-missing": (r) => {
    const where = r.at === "$" ? "the response" : r.at;
    return typeof r.step === "number" ? `No item [${r.step}] in ${where}` : `No field "${r.step}" in ${where}`;
  },
  "no-header": (r) => `No "${r.name}" header in the response`,
  "bad-path": (r) => r.message,
  list: (r) => r.message,
  "bad-transform": (r) => r.message,
  "no-row": () => "No row picked",
  "no-list": () => "No list in the response to show as rows",
  "call-failed": (r) => (r.error ? `Request failed: ${r.error}` : "Request got no response"),
  "not-run": (r) => (r.state === "not-sent" ? "Not looked up yet" : r.message || (r.state === "stopped" ? "Stopped before this ran" : "Request was skipped")),
  "not-text": (r) => (r.body === "empty" ? "Response body is empty" : "Response is binary data, not text"),
  "no-match": (r) => `Nothing in the response matches ${r.pattern}`,
  "bad-pattern": (r) => `The pattern cannot be used: ${r.message}`,
  "pattern-stopped": (r) => PATTERN_STOPPED[r.why],
  "not-image": (r) => `Response is ${r.contentType || "of no stated type"}, not an image`,
  "no-image-bytes": () => "The image was not kept with this lookup",
};

export function emptyMessage(reason: EmptyReason): string {
  return (MESSAGES[reason.kind] as (r: EmptyReason) => string)(reason);
}

export type ResponseSource = Pick<EachResult, "state" | "status" | "response" | "durationMs" | "error" | "message">;

const fail = (reason: EmptyReason): ValueResult => ({ ok: false, reason });

function noResponse(source: ResponseSource | undefined): EmptyReason | null {
  if (!source || source.state === "pending") return { kind: "not-run", state: "not-sent" };
  switch (source.state) {
    case "skipped":
      return { kind: "not-run", state: "skipped", ...(source.message ? { message: source.message } : {}) };
    case "stopped":
      return { kind: "not-run", state: "stopped" };
    case "network-error":
      return { kind: "call-failed", ...(source.error ? { error: source.error } : {}) };
    case "done":
      return source.response ? null : { kind: "call-failed" };
  }
}

export function responseJson(source: ResponseSource | undefined): ValueResult {
  const gone = noResponse(source);
  if (gone) return fail(gone);
  const body = parsedBody(source!.response!);
  if ("value" in body) return { ok: true, value: body.value };
  return fail("error" in body ? { kind: "unreadable", body: body.kind, message: body.error } : { kind: "not-json", body: body.kind });
}

function firstMissing(value: unknown, path: string): EmptyReason {
  let current = value;
  let at = "$";
  for (const step of parsePath(path)) {
    const miss: EmptyReason = { kind: "path-missing", step, at };
    if (current === null || current === undefined) return miss;
    if (typeof step === "number") {
      if (!Array.isArray(current)) return miss;
      const i = step < 0 ? current.length + step : step;
      if (i < 0 || i >= current.length) return miss;
      current = current[i];
    } else if (step === "length" && (Array.isArray(current) || typeof current === "string")) {
      current = current.length;
    } else if (typeof current === "object" && Object.prototype.hasOwnProperty.call(current, step)) {
      current = (current as Record<string, unknown>)[step];
    } else return miss;
    at = stepPath(at, step);
  }
  return { kind: "path-missing", step: path.trim(), at: "$" };
}

/** A `$.path` read from JSON that is already parsed. Found-but-empty values (null, "") are values; only a missing step is a reason. */
export function readJsonValue(json: unknown, path: string): ValueResult {
  let value: unknown;
  try {
    value = readPath(json, path);
  } catch (e) {
    return fail({ kind: "bad-path", message: e instanceof Error ? e.message : "This path cannot be read" });
  }
  return value === undefined ? fail(firstMissing(json, path)) : { ok: true, value };
}

type MetaPath = { kind: "status" } | { kind: "duration" } | { kind: "header"; name: string };

/** What an `@` path reads from the response itself. Any other path, `@id` and `@type` included, is a JSON key (null). */
function parseMeta(path: string): MetaPath | null {
  const p = path.trim();
  if (p === "@status") return { kind: "status" };
  if (p === "@duration") return { kind: "duration" };
  const name = /^@header\.(.+)$/.exec(p)?.[1].trim();
  return name ? { kind: "header", name } : null;
}

export function isMetaPath(path: string): boolean {
  return parseMeta(path) !== null;
}

function readMeta(source: ResponseSource | undefined, meta: MetaPath): ValueResult {
  if (meta.kind === "duration") {
    const ms = source?.durationMs ?? source?.response?.durationMs;
    return ms !== undefined ? { ok: true, value: ms } : fail(noResponse(source) ?? { kind: "call-failed" });
  }
  const gone = noResponse(source);
  if (gone) return fail(gone);
  const response = source!.response!;
  if (meta.kind === "status") return { ok: true, value: source!.status ?? response.status };
  const v = headerValue(response.headers, meta.name);
  return v === undefined ? fail({ kind: "no-header", name: meta.name }) : { ok: true, value: v };
}

export function readResponseValue(source: ResponseSource | undefined, path: string): ValueResult {
  const meta = parseMeta(path);
  if (meta) return readMeta(source, meta);
  const body = responseJson(source);
  return body.ok ? readJsonValue(body.value, path) : body;
}

/** The body of a response as text for a Text block (JSON, HTML and XML as their source), or why there is none. Searching it for a pattern is `responseText`. */
export function responseTextBody(source: ResponseSource | undefined): ValueResult {
  const gone = noResponse(source);
  if (gone) return fail(gone);
  const response = source!.response!;
  const kind = parsedBody(response).kind;
  if (kind === "binary" || kind === "empty") return fail({ kind: "not-text", body: kind });
  return { ok: true, value: response.body };
}

/** Looks for a pattern in text, off the main thread, and says what it found. */
export type PatternSearch = (pattern: string, text: string, signal?: AbortSignal) => Promise<RegexRun>;

const STOPPED_WHY: Record<Exclude<RegexStop, "cancelled">, PatternStopped> = { timeout: "timeout", "too-large": "too-large", "no-worker": "unavailable", failed: "unavailable" };

/** What a Text block shows for what a search found: the first match, or the reason there is none. */
export function patternValue(run: RegexRun, pattern: string): ValueResult {
  switch (run.kind) {
    case "matched":
      return { ok: true, value: run.text };
    case "none":
      return fail({ kind: "no-match", pattern });
    case "invalid":
      return fail({ kind: "bad-pattern", message: run.message });
    case "stopped":
      return run.why === "cancelled" ? fail({ kind: "not-run", state: "stopped" }) : fail({ kind: "pattern-stopped", why: STOPPED_WHY[run.why] });
  }
}

/**
 * What a Text block shows: the body as text, or with `pattern` the first match of that regular expression, its first capture
 * group when it has one. The value is text for the screen to escape, never markup. A user's pattern can backtrack for as long as
 * it likes, so it only ever runs through `search`, which keeps it off the main thread and stops it at a time limit.
 */
export async function responseText(source: ResponseSource | undefined, pattern: string, search: PatternSearch, signal?: AbortSignal): Promise<ValueResult> {
  const body = responseTextBody(source);
  if (!body.ok || pattern === "") return body;
  return patternValue(await search(pattern, String(body.value), signal), pattern);
}

const IMAGE_MIME = /^image\/[\w.+-]+$/;

/** The type the response is shown as: the stated one, or what image bytes say when the type is the catch-all octet-stream. */
function shownMime(response: ResponseResult): string {
  const mime = (headerValue(response.headers, "content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (mime === "application/octet-stream" && response.bodyBase64 !== undefined) return sniffImageMime(base64ToBytes(response.bodyBase64.slice(0, 24) as Base64)) ?? mime;
  return mime;
}

/** Whether an Image block can show this response. Its bytes are the one thing that reads `bodyBase64`. */
export function isImageResponse(response: ResponseResult): boolean {
  return IMAGE_MIME.test(shownMime(response));
}

export function responseImage(source: ResponseSource | undefined): ValueResult {
  const gone = noResponse(source);
  if (gone) return fail(gone);
  const response = source!.response!;
  const mime = shownMime(response);
  if (!IMAGE_MIME.test(mime)) return fail({ kind: "not-image", contentType: mime });
  if (response.body === "") return fail({ kind: "not-text", body: "empty" });
  if (response.bodyBase64 !== undefined) return { ok: true, value: `data:${mime};base64,${response.bodyBase64}` };
  // SVG is text, so its bytes were UTF-8 and came as the body itself. Shown in an <img>, its scripts never run.
  if (mime === "image/svg+xml") return { ok: true, value: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(response.body)}` };
  return fail({ kind: "no-image-bytes" });
}

export interface DetailPath {
  path: string;
  preview: string;
}

export function responseDetailPaths(source: ResponseSource | undefined): DetailPath[] {
  if (!source?.response) return [];
  const out: DetailPath[] = [{ path: "@status", preview: String(source.status ?? source.response.status) }];
  const ms = source.durationMs ?? source.response.durationMs;
  if (ms !== undefined) out.push({ path: "@duration", preview: `${ms} ms` });
  const seen = new Set<string>();
  for (const [name] of source.response.headers) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const v = headerValue(source.response.headers, key) ?? "";
    out.push({ path: `@header.${key}`, preview: v.length > 60 ? `${v.slice(0, 60)}…` : v });
  }
  return out;
}

export function metaLabel(path: string): string | null {
  const meta = parseMeta(path);
  if (!meta) return null;
  return meta.kind === "status" ? "Status" : meta.kind === "duration" ? "Duration" : `${meta.name} header`;
}
