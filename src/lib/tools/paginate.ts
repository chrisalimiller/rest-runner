import { parsePath, readPath } from "../testing/jsonPath";
import type { RequestDef, ResponseResult } from "../types";
import { parsedBody, readResponseValue } from "./responseValue";
import { DEFAULT_MAX_PAGES, MAX_PAGES_CAP, type Paginate } from "./types";

/**
 * Pure page planning and merging for a paginated call. The engine does the sending; everything that decides what to
 * ask for next, when to stop, and how the pages become one response is here, so it can be tested without a server.
 */

/** What to change in the call's request to ask for one page. */
export type PageChange =
  /** The whole address (a next link). The request's own query rows are dropped: the link carries its own. */
  | { kind: "url"; url: string }
  /** Query parameters to set, each replacing one of the same name. */
  | { kind: "query"; set: [name: string, value: string][] };

/** The page just fetched, as the planner needs to see it. */
export interface PageSeen {
  /** 1 for the first page. */
  page: number;
  response: ResponseResult;
  /** The URL it was fetched from (links are resolved against it). */
  url: string;
  /** Its items, from `pageItems`. */
  items: unknown[];
  /** The `token` of every step taken so far, so a link or cursor that comes back round stops the run. */
  used: ReadonlySet<string>;
}

/** Either there is no next page (with `reason` when that is worth saying), or the change that asks for it. `token` goes into `used`. */
export type PageStep = { done: true; reason?: string } | { done: false; change: PageChange; token: string };

/** The page limit that applies: `maxPages` when it is a number of at least 1, else the default, never above the hard cap. */
export function maxPagesOf(setting: Paginate): number {
  const m = setting.maxPages;
  return typeof m === "number" && Number.isFinite(m) && m >= 1 ? Math.min(Math.floor(m), MAX_PAGES_CAP) : DEFAULT_MAX_PAGES;
}

/** The items of a page: the list at `itemsPath` of a JSON body, or why there is none. */
export function pageItems(setting: Paginate, response: ResponseResult): { ok: true; items: unknown[] } | { ok: false; message: string } {
  const body = parsedBody(response);
  if (body.kind !== "json") return { ok: false, message: "the response is not JSON" };
  const path = setting.itemsPath.trim() || "$";
  let found: unknown;
  try {
    found = readPath(body.value, path);
  } catch {
    return { ok: false, message: `${path} is not a path that can be read` };
  }
  return Array.isArray(found) ? { ok: true, items: found } : { ok: false, message: `no list at ${path}` };
}

/** The change for the first page, which the request does not carry itself: a start page or offset. Null when the request goes out as saved. */
export function firstPageChange(setting: Paginate): PageChange | null {
  switch (setting.kind) {
    case "page":
      return { kind: "query", set: [[setting.param, String(setting.start)]] };
    case "offset":
      return { kind: "query", set: [[setting.param, "0"], ...(setting.sizeParam ? ([[setting.sizeParam, String(setting.size)]] as [string, string][]) : [])] };
    default:
      return null;
  }
}

/** The URL a `Link` header names as `rel="next"`, or undefined. */
export function parseNextLink(header: string): string | undefined {
  for (const part of header.split(/,\s*(?=<)/)) {
    const m = /^\s*<([^>]*)>(.*)$/.exec(part);
    if (!m) continue;
    const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^\s;,]+))/i.exec(m[2]);
    if ((rel?.[1] ?? rel?.[2] ?? "").toLowerCase().split(/\s+/).includes("next")) return m[1].trim();
  }
  return undefined;
}

/** A value of the page's response: a body path, or `@header.<name>`. Only text and numbers count; null and "" are no value. */
function readText(response: ResponseResult, path: string): string | undefined {
  const r = readResponseValue({ state: "done", status: response.status, response }, path);
  if (!r.ok || (typeof r.value !== "string" && typeof r.value !== "number")) return undefined;
  const text = String(r.value).trim();
  return text === "" ? undefined : text;
}

const stopped = (prev: PageSeen, why: string): PageStep => ({ done: true, reason: `Stopped after page ${prev.page}: ${why}` });

function nextLink(setting: Extract<Paginate, { kind: "next-link" }>, prev: PageSeen): PageStep {
  const raw = readText(prev.response, setting.path);
  // A header such as Link names its links with rel=; any other header, or a body field, holds the address itself.
  const link = raw !== undefined && setting.path.trim().startsWith("@") ? (parseNextLink(raw) ?? (/rel\s*=/i.test(raw) ? undefined : raw)) : raw;
  if (link === undefined || link === "") return { done: true };
  let url: URL;
  try {
    url = new URL(link, prev.url);
  } catch {
    return stopped(prev, "the next link is not a web address");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return stopped(prev, "the next link is not a web address");
  // The request's headers and auth go with every page, so a link to another site would hand them over.
  if (url.origin !== new URL(prev.url).origin) return stopped(prev, `the next link goes to another site (${url.host})`);
  if (url.href === prev.url || prev.used.has(url.href)) return stopped(prev, "the next link repeats");
  return { done: false, change: { kind: "url", url: url.href }, token: url.href };
}

function plan(setting: Paginate, prev: PageSeen): PageStep {
  switch (setting.kind) {
    case "next-link":
      return nextLink(setting, prev);
    case "cursor": {
      const cursor = readText(prev.response, setting.cursorPath);
      if (cursor === undefined) return { done: true };
      if (prev.used.has(cursor)) return stopped(prev, "the cursor repeats");
      return { done: false, change: { kind: "query", set: [[setting.param, cursor]] }, token: cursor };
    }
    case "page": {
      if (prev.items.length === 0 || (setting.size !== undefined && prev.items.length < setting.size)) return { done: true };
      const next = String(setting.start + prev.page);
      return { done: false, change: { kind: "query", set: [[setting.param, next]] }, token: next };
    }
    case "offset": {
      if (prev.items.length === 0 || prev.items.length < setting.size) return { done: true };
      const next = String(prev.page * setting.size);
      return { done: false, change: { kind: "query", set: [[setting.param, next], ...(setting.sizeParam ? ([[setting.sizeParam, String(setting.size)]] as [string, string][]) : [])] }, token: next };
    }
  }
}

/** What to ask for after `prev`: the next page, or done. Reaching the page limit with more to fetch is done, with the limit as the reason. */
export function nextPage(setting: Paginate, prev: PageSeen): PageStep {
  const step = plan(setting, prev);
  const limit = maxPagesOf(setting);
  if (!step.done && prev.page >= limit) return { done: true, reason: `Stopped at the limit of ${limit} pages` };
  return step;
}

// ---- checking a setting ----

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const wholeNumber = (v: unknown, min: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min;

/** A pagination setting with everything its style needs, or undefined for anything else (the call then sends once). */
export function cleanPaginate(v: unknown): Paginate | undefined {
  if (!isRecord(v) || typeof v.itemsPath !== "string") return undefined;
  const common = {
    itemsPath: v.itemsPath,
    ...(typeof v.maxPages === "number" && Number.isFinite(v.maxPages) && v.maxPages >= 1 ? { maxPages: Math.min(MAX_PAGES_CAP, Math.floor(v.maxPages)) } : {}),
  };
  switch (v.kind) {
    case "next-link":
      return nonEmpty(v.path) ? { kind: "next-link", path: v.path, ...common } : undefined;
    case "cursor":
      return nonEmpty(v.cursorPath) && nonEmpty(v.param) ? { kind: "cursor", cursorPath: v.cursorPath, param: v.param, ...common } : undefined;
    case "page":
      if (!nonEmpty(v.param) || !wholeNumber(v.start, 0) || (v.size !== undefined && !wholeNumber(v.size, 1))) return undefined;
      return { kind: "page", param: v.param, start: v.start, ...(v.size !== undefined ? { size: v.size } : {}), ...common };
    case "offset":
      if (!nonEmpty(v.param) || !wholeNumber(v.size, 1) || (v.sizeParam !== undefined && !nonEmpty(v.sizeParam))) return undefined;
      return { kind: "offset", param: v.param, size: v.size, ...(v.sizeParam !== undefined ? { sizeParam: v.sizeParam } : {}), ...common };
    default:
      return undefined;
  }
}

// ---- applying a change to a request ----

/** The address without any literal `name=…` in its query (a request may carry its first page in the URL itself). */
function withoutQueryName(url: string, name: string): string {
  const hash = url.indexOf("#");
  const base = hash === -1 ? url : url.slice(0, hash);
  const tail = hash === -1 ? "" : url.slice(hash);
  const q = base.indexOf("?");
  if (q === -1) return url;
  const same = (part: string) => {
    const key = part.split("=")[0];
    try {
      return decodeURIComponent(key) === name;
    } catch {
      return key === name;
    }
  };
  const kept = base.slice(q + 1).split("&").filter((part) => part !== "" && !same(part));
  return `${base.slice(0, q)}${kept.length > 0 ? `?${kept.join("&")}` : ""}${tail}`;
}

/** The request with one page's change applied. The given request is not changed. */
export function applyPageChange(def: RequestDef, change: PageChange): RequestDef {
  if (change.kind === "url") return { ...def, url: change.url, params: [] };
  let url = def.url;
  let params = def.params;
  for (const [name, value] of change.set) {
    url = withoutQueryName(url, name);
    params = [...params.filter((p) => p.key !== name), { id: `page-${name}`, key: name, value, enabled: true }];
  }
  return { ...def, url, params };
}

// ---- merging ----

function setAt(root: unknown, steps: (string | number)[], value: unknown): unknown {
  if (steps.length === 0) return value;
  const [step, ...rest] = steps;
  if (Array.isArray(root) && typeof step === "number") {
    const i = step < 0 ? root.length + step : step;
    const copy = [...root];
    copy[i] = setAt(root[i], rest, value);
    return copy;
  }
  if (root !== null && typeof root === "object" && !Array.isArray(root) && typeof step === "string") {
    return { ...(root as Record<string, unknown>), [step]: setAt((root as Record<string, unknown>)[step], rest, value) };
  }
  return root;
}

/**
 * One response from the pages' responses, in order: the first page's body with the list at `itemsPath` replaced by
 * every page's items. Status, status text and headers are the last page's; time and size add up.
 * The pages must all be JSON with a list at `itemsPath` (see `pageItems`); a single page is returned as it is.
 */
export function mergePages(setting: Paginate, pages: ResponseResult[]): ResponseResult {
  if (pages.length === 1) return pages[0];
  const first = parsedBody(pages[0]);
  const all = pages.flatMap((p) => {
    const read = pageItems(setting, p);
    return read.ok ? read.items : [];
  });
  const merged = first.kind === "json" ? setAt(first.value, parsePath(setting.itemsPath.trim() || "$"), all) : all;
  const { bodyBase64: _bytes, ...last } = pages[pages.length - 1];
  const body = JSON.stringify(merged);
  return { ...last, body, sizeBytes: pages.reduce((n, p) => n + p.sizeBytes, 0), durationMs: pages.reduce((n, p) => n + p.durationMs, 0) };
}
