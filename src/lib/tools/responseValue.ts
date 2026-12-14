import { parsePath, readPath } from "../testing/jsonPath";
import { base64ToBytes, sniffImageMime } from "../responseBody";
import type { Base64, ResponseResult } from "../types";
import { csvData, parseXml } from "./bodyData";
import type { EachResult } from "./types";

/**
 * Reading one value out of a finished call, and saying why there is none.
 *
 * Every place a Tools block or mapping reads a call's value goes through here, so a path means the same thing everywhere:
 * `$.a.b[0]` is read from the body's data (JSON, or CSV and XML read as data by bodyData.ts), `@status`, `@duration`
 * and `@header.<name>` from the response itself.
 * A value that cannot be read comes back as an `EmptyReason` (data), and `emptyMessage` turns that into the short text people see.
 */

// ---- what kind of response it is ----

export type ResponseKind = "json" | "text" | "html" | "xml" | "csv" | "binary" | "empty";
export type NonJsonKind = Exclude<ResponseKind, "json">;
/** Kinds whose body is data a `$.path` reads. */
export type DataKind = "json" | "csv" | "xml";
/** Kinds with nothing for a `$.path` to read. */
export type NonDataKind = Exclude<ResponseKind, DataKind>;

/** The body, parsed once: its data, why a CSV or XML body cannot be read, or what else it turned out to be. */
export type ParsedBody = { kind: DataKind; value: unknown } | { kind: "csv" | "xml"; error: string } | { kind: NonDataKind };

function headerValue(headers: readonly [string, string][], name: string): string | undefined {
  const wanted = name.toLowerCase();
  const found = headers.filter(([k]) => k.toLowerCase() === wanted).map(([, v]) => v);
  return found.length > 0 ? found.join(", ") : undefined;
}

const BINARY_MIME = /^(image|audio|video|font)\/|^application\/(octet-stream|pdf|zip|gzip|x-gzip|x-tar|x-7z-compressed|x-protobuf|protobuf|msgpack|wasm)$/;

/** Whether the text came from bytes that are not text: a NUL, or many replacement characters (the app decodes bytes as lossy UTF-8). */
function looksBinary(body: string): boolean {
  const head = body.slice(0, 1024);
  if (head.includes("\u0000")) return true;
  let bad = 0;
  for (const ch of head) if (ch === "�") bad += 1;
  return bad * 20 > head.length;
}

/** The kind of a body that is not JSON: what Content-Type says when it is specific, else what the text looks like. */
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

/** The response body as JSON, or its kind when it is not JSON. Cached per response, so a result copied with `...` is not parsed again. */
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

// ---- why there is no value ----

/** Why a block value is empty. `kind` says which; the rest is what the message needs. */
export type EmptyReason =
  /** The response is not data (JSON, CSV or XML), so a `$.path` has nothing to read. */
  | { kind: "not-json"; body: NonDataKind }
  /** A CSV or XML body that cannot be read as data. `message` says where it goes wrong. */
  | { kind: "unreadable"; body: "csv" | "xml"; message: string }
  /** The path stops at `step`: there is no such field (or item) under `at`. */
  | { kind: "path-missing"; step: string | number; at: string }
  | { kind: "no-header"; name: string }
  /** The path cannot be read at all (a typo such as a missing `]`, or an unknown `@name`). */
  | { kind: "bad-path"; message: string }
  /** A list could not give its item ("Customer has no devices", "No row picked in Devices"). `message` is ready to show. */
  | { kind: "list"; message: string }
  /** A list whose Transform steps cannot run (a path with a typo, an expression that does not parse). `message` names the step. */
  | { kind: "bad-transform"; message: string }
  /** A pick-a-row call whose row has not been picked. */
  | { kind: "no-row" }
  /** A table with no list to read rows from. */
  | { kind: "no-list" }
  /** The request was sent and got no usable answer. */
  | { kind: "call-failed"; error?: string }
  /** The request has not run: not yet, skipped, or stopped. */
  | { kind: "not-run"; state: "not-sent" | "skipped" | "stopped"; message?: string }
  /** A Text block on a body that is not text. */
  | { kind: "not-text"; body: "binary" | "empty" }
  /** A Text block whose pattern finds nothing in the body. */
  | { kind: "no-match"; pattern: string }
  /** A Text block whose pattern is not a valid regular expression. */
  | { kind: "bad-pattern"; message: string }
  /** An Image block on a response whose Content-Type is not an image. */
  | { kind: "not-image"; contentType: string }
  /** An Image block on an image whose bytes were not kept (a lookup too large to save in full). */
  | { kind: "no-image-bytes" };

export type ValueResult = { ok: true; value: unknown } | { ok: false; reason: EmptyReason };

const KIND_NAME: Record<NonJsonKind, string> = { text: "text", html: "HTML", xml: "XML", csv: "CSV", binary: "binary data", empty: "empty" };

/** Where a step sits, as a path: `$.customer.devices[0]`. */
function stepPath(parent: string, step: string | number): string {
  if (typeof step === "number") return `${parent}[${step}]`;
  if (/^[A-Za-z_][\w-]*$/.test(step)) return `${parent}.${step}`;
  return `${parent}[${step.includes('"') ? `'${step}'` : `"${step}"`}]`;
}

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
  "not-image": (r) => `Response is ${r.contentType || "of no stated type"}, not an image`,
  "no-image-bytes": () => "The image was not kept with this lookup",
};

/** The short, user-facing text for an empty value. */
export function emptyMessage(reason: EmptyReason): string {
  return (MESSAGES[reason.kind] as (r: EmptyReason) => string)(reason);
}

// ---- reading ----

/** What a value can be read from: a call's answer, or one item's answer of a call that runs once per item. */
export type ResponseSource = Pick<EachResult, "state" | "status" | "response" | "durationMs" | "error" | "message">;

const fail = (reason: EmptyReason): ValueResult => ({ ok: false, reason });

/** Why a source has no response, or null when it has one. */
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

/** The whole body as data (JSON, or CSV and XML read as data), or why there is none. */
export function responseJson(source: ResponseSource | undefined): ValueResult {
  const gone = noResponse(source);
  if (gone) return fail(gone);
  const body = parsedBody(source!.response!);
  if ("value" in body) return { ok: true, value: body.value };
  return fail("error" in body ? { kind: "unreadable", body: body.kind, message: body.error } : { kind: "not-json", body: body.kind });
}

/** The first step of `path` that `value` has nothing at. Only called once the path is known to read nothing. */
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

// ---- @status, @duration, @header.<name> ----

/** Whether a path reads the response itself (status, time, headers) instead of the JSON body. */
export function isMetaPath(path: string): boolean {
  return path.trim().startsWith("@");
}

function readMeta(source: ResponseSource | undefined, path: string): ValueResult {
  const p = path.trim();
  if (p === "@duration") {
    // A request that failed still has a time.
    const ms = source?.durationMs ?? source?.response?.durationMs;
    return ms !== undefined ? { ok: true, value: ms } : fail(noResponse(source) ?? { kind: "call-failed" });
  }
  const header = /^@header\.(.+)$/.exec(p)?.[1].trim();
  if (p !== "@status" && !header) return fail({ kind: "bad-path", message: `Unknown path "${p}". Use @status, @duration or @header.name` });
  const gone = noResponse(source);
  if (gone) return fail(gone);
  const response = source!.response!;
  if (p === "@status") return { ok: true, value: source!.status ?? response.status };
  const v = headerValue(response.headers, header!);
  return v === undefined ? fail({ kind: "no-header", name: header! }) : { ok: true, value: v };
}

/**
 * A path read from a call's answer: `@…` from the response itself, anything else from the body's data.
 * (A call with lists or a picked row reads the body through them; see readCallValue in engine.ts.)
 */
export function readResponseValue(source: ResponseSource | undefined, path: string): ValueResult {
  if (isMetaPath(path)) return readMeta(source, path);
  const body = responseJson(source);
  return body.ok ? readJsonValue(body.value, path) : body;
}

// ---- Text and Image blocks ----

/**
 * What a Text block shows: the body as text (JSON, HTML and XML as their source), or with `pattern` the first match of
 * that regular expression, its first capture group when it has one. The value is text for the screen to escape, never markup.
 */
export function responseText(source: ResponseSource | undefined, pattern = ""): ValueResult {
  const gone = noResponse(source);
  if (gone) return fail(gone);
  const response = source!.response!;
  const kind = parsedBody(response).kind;
  if (kind === "binary" || kind === "empty") return fail({ kind: "not-text", body: kind });
  if (pattern === "") return { ok: true, value: response.body };
  let match: RegExpExecArray | null;
  try {
    match = new RegExp(pattern, "m").exec(response.body);
  } catch (e) {
    return fail({ kind: "bad-pattern", message: e instanceof Error ? e.message : String(e) });
  }
  if (!match) return fail({ kind: "no-match", pattern });
  return { ok: true, value: match.length > 1 ? (match[1] ?? "") : match[0] };
}

/** What an Image block shows: the image as a `data:` URL for an <img>, or why there is none. */
export function responseImage(source: ResponseSource | undefined): ValueResult {
  const gone = noResponse(source);
  if (gone) return fail(gone);
  const response = source!.response!;
  let mime = (headerValue(response.headers, "content-type") ?? "").split(";")[0].trim().toLowerCase();
  // A server that sends pictures as application/octet-stream still sends a picture: its first bytes say which.
  if (mime === "application/octet-stream" && response.bodyBase64 !== undefined) {
    mime = sniffImageMime(base64ToBytes(response.bodyBase64.slice(0, 24) as Base64)) ?? mime;
  }
  if (!/^image\/[\w.+-]+$/.test(mime)) return fail({ kind: "not-image", contentType: mime });
  if (response.body === "") return fail({ kind: "not-text", body: "empty" });
  if (response.bodyBase64 !== undefined) return { ok: true, value: `data:${mime};base64,${response.bodyBase64}` };
  // SVG is text, so its bytes were UTF-8 and came as the body itself. Shown in an <img>, its scripts never run.
  if (mime === "image/svg+xml") return { ok: true, value: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(response.body)}` };
  return fail({ kind: "no-image-bytes" });
}

/** The response-level paths a picker can offer for a finished call: status, time, and each header the response came with. */
export interface DetailPath {
  path: string;
  /** What it reads in this response, short. */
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

/** A label for a field made from a response-level path ("Status", "Duration", "etag header"), or null for a normal path. */
export function metaLabel(path: string): string | null {
  const p = path.trim();
  if (p === "@status") return "Status";
  if (p === "@duration") return "Duration";
  const name = /^@header\.(.+)$/.exec(p)?.[1];
  return name ? `${name} header` : null;
}
