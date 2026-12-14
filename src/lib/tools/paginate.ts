import { parsePath, readPath } from "../testing/jsonPath";
import type { Vars } from "../template";
import type { RequestDef, ResponseResult } from "../types";
import { isMetaPath, parsedBody, readResponseValue } from "./responseValue";
import { DEFAULT_MAX_PAGES, MAX_PAGES_CAP, type Paginate } from "./types";

export type PageChange =
  | { kind: "url"; url: string }
  | { kind: "query"; set: [name: string, value: string][] };

export interface PageSeen {
  page: number;
  response: ResponseResult;
  url: string;
  items: unknown[];
  used: ReadonlySet<string>;
}

export type PageStep = { done: true; reason?: string } | { done: false; change: PageChange; token: string };

export function maxPagesOf(setting: Paginate): number {
  const m = setting.maxPages;
  return typeof m === "number" && Number.isFinite(m) && m >= 1 ? Math.min(Math.floor(m), MAX_PAGES_CAP) : DEFAULT_MAX_PAGES;
}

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

export function parseNextLink(header: string): string | undefined {
  for (const part of header.split(/,\s*(?=<)/)) {
    const m = /^\s*<([^>]*)>(.*)$/.exec(part);
    if (!m) continue;
    const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^\s;,]+))/i.exec(m[2]);
    if ((rel?.[1] ?? rel?.[2] ?? "").toLowerCase().split(/\s+/).includes("next")) return m[1].trim();
  }
  return undefined;
}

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
  const link = raw !== undefined && isMetaPath(setting.path) ? (parseNextLink(raw) ?? (/rel\s*=/i.test(raw) ? undefined : raw)) : raw;
  if (link === undefined || link === "") return { done: true };
  let url: URL;
  try {
    url = new URL(link, prev.url);
  } catch {
    return stopped(prev, "the next link is not a web address");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return stopped(prev, "the next link is not a web address");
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

export function nextPage(setting: Paginate, prev: PageSeen): PageStep {
  const step = plan(setting, prev);
  const limit = maxPagesOf(setting);
  if (!step.done && prev.page >= limit) return { done: true, reason: `Stopped at the limit of ${limit} pages` };
  return step;
}

const pageVar = (i: number) => `__page_${i}`;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const wholeNumber = (v: unknown, min: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min;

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

/**
 * The request for one page, and the data it needs. A value the server sent (a cursor, a next link) is text to send,
 * never a template: the request names it as {{__page_N}} and the value travels in `data`, which the template fills in one
 * pass and never reads again. Writing the value into the request itself would let a "{{name}}" in a response be filled
 * from the environment and sent back.
 */
export function applyPageChange(def: RequestDef, change: PageChange): { def: RequestDef; data: Vars } {
  if (change.kind === "url") return { def: { ...def, url: `{{${pageVar(0)}}}`, params: [] }, data: { [pageVar(0)]: change.url } };
  let url = def.url;
  let params = def.params;
  const data: Vars = {};
  change.set.forEach(([name, value], i) => {
    url = withoutQueryName(url, name);
    params = [...params.filter((p) => p.key !== name), { id: `page-${name}`, key: name, value: `{{${pageVar(i)}}}`, enabled: true }];
    data[pageVar(i)] = value;
  });
  return { def: { ...def, url, params }, data };
}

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
