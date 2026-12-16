import { describe, expect, it } from "vitest";
import { newRequest } from "../defaults";
import { prepareRequest } from "../request";
import type { RequestDef, ResponseResult } from "../types";
import { applyPageChange, firstPageChange, mergePages, nextPage, pageItems, parseNextLink, type PageSeen } from "./paginate";
import type { Paginate } from "./types";

function res(body: unknown, headers: [string, string][] = [], extra: Partial<ResponseResult> = {}): ResponseResult {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return { status: 200, statusText: "OK", headers, body: text, sizeBytes: text.length, durationMs: 10, ...extra };
}

const items = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: from + i }));

function seen(setting: Paginate, response: ResponseResult, over: Partial<PageSeen> = {}): PageSeen {
  const read = pageItems(setting, response);
  return { page: 1, response, url: "https://api.test/things?limit=2", items: read.ok ? read.items : [], used: new Set(), ...over };
}

describe("pageItems", () => {
  const setting: Paginate = { kind: "page", param: "page", start: 1, itemsPath: "$.data" };
  it("reads the list at itemsPath", () => {
    expect(pageItems(setting, res({ data: items(2) }))).toEqual({ ok: true, items: items(2) });
  });
  it("reads a body that is itself the list when itemsPath is empty or $", () => {
    expect(pageItems({ ...setting, itemsPath: "" }, res(items(1)))).toEqual({ ok: true, items: items(1) });
    expect(pageItems({ ...setting, itemsPath: "$" }, res(items(1)))).toEqual({ ok: true, items: items(1) });
  });
  it("says why there is no list", () => {
    expect(pageItems(setting, res({ data: "x" }))).toEqual({ ok: false, message: "no list at $.data" });
    expect(pageItems(setting, res("<a/>", [["Content-Type", "application/xml"]]))).toEqual({ ok: false, message: "the response is not JSON" });
    expect(pageItems({ ...setting, itemsPath: "$.data[" }, res({ data: [] })).ok).toBe(false);
  });
});

describe("firstPageChange", () => {
  it("sends the start page and the first offset (with the size) on page one", () => {
    expect(firstPageChange({ kind: "page", param: "page", start: 0, itemsPath: "" })).toEqual({ kind: "query", set: [["page", "0"]] });
    expect(firstPageChange({ kind: "offset", param: "offset", size: 25, sizeParam: "limit", itemsPath: "" })).toEqual({ kind: "query", set: [["offset", "0"], ["limit", "25"]] });
  });
  it("leaves the first request alone for a link or a cursor", () => {
    expect(firstPageChange({ kind: "next-link", path: "$.next", itemsPath: "" })).toBeNull();
    expect(firstPageChange({ kind: "cursor", cursorPath: "$.c", param: "cursor", itemsPath: "" })).toBeNull();
  });
});

describe("nextPage: next-link", () => {
  const setting: Paginate = { kind: "next-link", path: "$.links.next", itemsPath: "$.data" };
  it("follows the link in the body", () => {
    const r = res({ data: items(2), links: { next: "https://api.test/things?page=2" } });
    expect(nextPage(setting, seen(setting, r))).toEqual({ done: false, change: { kind: "url", url: "https://api.test/things?page=2" }, token: "https://api.test/things?page=2" });
  });
  it("resolves a relative link against the page's own URL", () => {
    const r = res({ data: items(2), links: { next: "/things?page=2" } });
    expect(nextPage(setting, seen(setting, r))).toMatchObject({ done: false, change: { kind: "url", url: "https://api.test/things?page=2" } });
  });
  it("is done when the link is null, empty or missing", () => {
    for (const next of [null, "", undefined]) {
      expect(nextPage(setting, seen(setting, res({ data: items(2), links: { next } })))).toEqual({ done: true });
    }
    expect(nextPage(setting, seen(setting, res({ data: items(2) })))).toEqual({ done: true });
  });
  it("reads rel=next from a Link header", () => {
    const s: Paginate = { kind: "next-link", path: "@header.link", itemsPath: "" };
    const r = res(items(2), [["Link", '<https://api.test/things?page=1>; rel="prev", <https://api.test/things?page=3>; rel="next"']]);
    expect(nextPage(s, seen(s, r))).toMatchObject({ done: false, change: { kind: "url", url: "https://api.test/things?page=3" } });
    expect(nextPage(s, seen(s, res(items(2), [["Link", '<https://api.test/things?page=1>; rel="prev"']])))).toEqual({ done: true });
  });
  it("takes a header that holds a bare URL as it is", () => {
    const s: Paginate = { kind: "next-link", path: "@header.x-next", itemsPath: "" };
    expect(nextPage(s, seen(s, res(items(1), [["X-Next", "https://api.test/n"]])))).toMatchObject({ done: false, change: { url: "https://api.test/n" } });
  });
  it("stops at a link it already followed, and at one that is not http", () => {
    const r = res({ data: items(2), links: { next: "https://api.test/things?page=2" } });
    expect(nextPage(setting, seen(setting, r, { used: new Set(["https://api.test/things?page=2"]) }))).toEqual({ done: true, reason: "Stopped after page 1: the next link repeats" });
    expect(nextPage(setting, seen(setting, res({ data: items(2), links: { next: "javascript:alert(1)" } })))).toEqual({ done: true, reason: "Stopped after page 1: the next link is not a web address" });
  });
  it("never follows a link to another site, so the request's auth stays with its own site", () => {
    const other = res({ data: items(2), links: { next: "https://evil.test/things?page=2" } });
    expect(nextPage(setting, seen(setting, other))).toEqual({ done: true, reason: "Stopped after page 1: the next link goes to another site (evil.test)" });
    const downgrade = res({ data: items(2), links: { next: "http://api.test/things?page=2" } });
    expect(nextPage(setting, seen(setting, downgrade))).toMatchObject({ done: true });
  });
});

describe("parseNextLink", () => {
  it("finds rel=next among several links and relation words", () => {
    expect(parseNextLink('<a>; rel="last", <b>; rel="next"')).toBe("b");
    expect(parseNextLink("<b>; rel=next")).toBe("b");
    expect(parseNextLink('<b>; rel="prev next"')).toBe("b");
    expect(parseNextLink('<a>; rel="prev"')).toBeUndefined();
    expect(parseNextLink("not a link header")).toBeUndefined();
  });
});

describe("nextPage: cursor", () => {
  const setting: Paginate = { kind: "cursor", cursorPath: "$.meta.cursor", param: "after", itemsPath: "$.data" };
  it("sends the last response's cursor as the query parameter", () => {
    const r = res({ data: items(2), meta: { cursor: "abc" } });
    expect(nextPage(setting, seen(setting, r))).toEqual({ done: false, change: { kind: "query", set: [["after", "abc"]] }, token: "abc" });
  });
  it("takes a numeric cursor, and a cursor from a header", () => {
    expect(nextPage(setting, seen(setting, res({ data: items(1), meta: { cursor: 42 } })))).toMatchObject({ change: { set: [["after", "42"]] } });
    const h: Paginate = { kind: "cursor", cursorPath: "@header.x-cursor", param: "c", itemsPath: "" };
    expect(nextPage(h, seen(h, res(items(1), [["X-Cursor", "zz"]])))).toMatchObject({ change: { set: [["c", "zz"]] } });
  });
  it("is done when the cursor is null, empty or missing", () => {
    for (const cursor of [null, "", undefined]) expect(nextPage(setting, seen(setting, res({ data: items(2), meta: { cursor } })))).toEqual({ done: true });
  });
  it("stops at a cursor it already sent", () => {
    const r = res({ data: items(2), meta: { cursor: "abc" } });
    expect(nextPage(setting, seen(setting, r, { used: new Set(["abc"]) }))).toEqual({ done: true, reason: "Stopped after page 1: the cursor repeats" });
  });
});

describe("nextPage: page and offset", () => {
  it("counts pages up from start, until an empty page", () => {
    const s: Paginate = { kind: "page", param: "page", start: 1, itemsPath: "$.data" };
    expect(nextPage(s, seen(s, res({ data: items(2) }), { page: 1 }))).toEqual({ done: false, change: { kind: "query", set: [["page", "2"]] }, token: "2" });
    expect(nextPage(s, seen(s, res({ data: items(2) }), { page: 4 }))).toMatchObject({ change: { set: [["page", "5"]] } });
    expect(nextPage(s, seen(s, res({ data: [] }), { page: 3 }))).toEqual({ done: true });
  });
  it("starts from 0 when asked to", () => {
    const s: Paginate = { kind: "page", param: "p", start: 0, itemsPath: "" };
    expect(nextPage(s, seen(s, res(items(1)), { page: 1 }))).toMatchObject({ change: { set: [["p", "1"]] } });
  });
  it("stops after a page with fewer items than size", () => {
    const s: Paginate = { kind: "page", param: "page", start: 1, size: 3, itemsPath: "" };
    expect(nextPage(s, seen(s, res(items(3))))).toMatchObject({ done: false });
    expect(nextPage(s, seen(s, res(items(2))))).toEqual({ done: true });
  });
  it("moves the offset on by size, and sends the size when it has a parameter for it", () => {
    const s: Paginate = { kind: "offset", param: "offset", size: 2, sizeParam: "limit", itemsPath: "" };
    expect(nextPage(s, seen(s, res(items(2)), { page: 1 }))).toEqual({ done: false, change: { kind: "query", set: [["offset", "2"], ["limit", "2"]] }, token: "2" });
    expect(nextPage(s, seen(s, res(items(2)), { page: 3 }))).toMatchObject({ change: { set: [["offset", "6"], ["limit", "2"]] } });
  });
  it("stops when an offset page has fewer than size items, or none", () => {
    const s: Paginate = { kind: "offset", param: "offset", size: 2, itemsPath: "" };
    expect(nextPage(s, seen(s, res(items(1))))).toEqual({ done: true });
    expect(nextPage(s, seen(s, res([])))).toEqual({ done: true });
  });
});

describe("nextPage: the page limit", () => {
  const s: Paginate = { kind: "page", param: "page", start: 1, itemsPath: "" };
  it("stops at maxPages (default 10) and says so only when there was more", () => {
    expect(nextPage(s, seen(s, res(items(1)), { page: 9 }))).toMatchObject({ done: false });
    expect(nextPage(s, seen(s, res(items(1)), { page: 10 }))).toEqual({ done: true, reason: "Stopped at the limit of 10 pages" });
    expect(nextPage(s, seen(s, res([]), { page: 10 }))).toEqual({ done: true });
    expect(nextPage({ ...s, maxPages: 3 }, seen(s, res(items(1)), { page: 3 }))).toEqual({ done: true, reason: "Stopped at the limit of 3 pages" });
  });
  it("never goes past the hard cap of 50, and treats a bad maxPages as the default", () => {
    expect(nextPage({ ...s, maxPages: 500 }, seen(s, res(items(1)), { page: 50 }))).toEqual({ done: true, reason: "Stopped at the limit of 50 pages" });
    expect(nextPage({ ...s, maxPages: 0 }, seen(s, res(items(1)), { page: 10 }))).toEqual({ done: true, reason: "Stopped at the limit of 10 pages" });
  });
});

describe("applyPageChange", () => {
  const def = { ...newRequest(), url: "https://api.test/things?limit=2&page=1", params: [{ id: "a", key: "q", value: "x", enabled: true }, { id: "b", key: "page", value: "1", enabled: true }] };
  const sent = (d: RequestDef, vars: Record<string, string>) => prepareRequest(d, vars).url;
  it("sets a query parameter, replacing the request's own", () => {
    const out = applyPageChange(def, { kind: "query", set: [["page", "2"]] });
    expect(out.def.params.map((p) => p.key)).toEqual(["q", "page"]);
    expect(out.def.url).toBe("https://api.test/things?limit=2");
    expect(sent(out.def, out.data)).toBe("https://api.test/things?limit=2&q=x&page=2");
  });
  it("keeps a fragment and a placeholder URL, and works with no query yet", () => {
    const a = applyPageChange({ ...def, url: "{{base}}/things#top", params: [] }, { kind: "query", set: [["after", "a b"]] });
    expect(a.def).toMatchObject({ url: "{{base}}/things#top", params: [{ key: "after", enabled: true }] });
    expect(sent(a.def, { ...a.data, base: "https://x" })).toBe("https://x/things?after=a%20b#top");
    expect(applyPageChange({ ...def, url: "https://x/y?page=1#top", params: [] }, { kind: "query", set: [["page", "2"]] }).def.url).toBe("https://x/y#top");
  });
  it("sets every parameter of an offset page", () => {
    const out = applyPageChange({ ...def, url: "https://x/y", params: [] }, { kind: "query", set: [["offset", "20"], ["limit", "10"]] });
    expect(sent(out.def, out.data)).toBe("https://x/y?offset=20&limit=10");
  });
  it("replaces the whole address for a link, dropping the request's own query rows", () => {
    const out = applyPageChange(def, { kind: "url", url: "https://api.test/things?page=2" });
    expect(out.def.params).toEqual([]);
    expect(out.def.headers).toBe(def.headers);
    expect(sent(out.def, out.data)).toBe("https://api.test/things?page=2");
  });
  it("keeps a value from the server out of the template: {{name}} in it is sent as written", () => {
    const vars = { token: "sk-live-secret" };
    const cursor = applyPageChange(def, { kind: "query", set: [["after", "{{token}}"]] });
    expect(sent(cursor.def, { ...vars, ...cursor.data })).toContain("after=%7B%7Btoken%7D%7D");
    expect(sent(cursor.def, { ...vars, ...cursor.data })).not.toContain("sk-live-secret");
    const link = applyPageChange(def, { kind: "url", url: "https://api.test/things?x={{token}}" });
    expect(sent(link.def, { ...vars, ...link.data })).toBe("https://api.test/things?x={{token}}");
  });
  it("does not change the request it was given", () => {
    const copy = structuredClone(def);
    applyPageChange(def, { kind: "query", set: [["page", "2"]] });
    expect(def).toEqual(copy);
  });
});

describe("mergePages", () => {
  const setting: Paginate = { kind: "page", param: "page", start: 1, itemsPath: "$.data.items" };
  const page = (ids: number[], extra: Record<string, unknown> = {}) => res({ data: { items: ids.map((id) => ({ id })), total: 5 }, meta: "first", ...extra });
  it("keeps the first page's body, with the items of every page at itemsPath", () => {
    const merged = mergePages(setting, [page([1, 2]), page([3, 4], { meta: "second" }), page([5])]);
    expect(JSON.parse(merged.body)).toEqual({ data: { items: [1, 2, 3, 4, 5].map((id) => ({ id })), total: 5 }, meta: "first" });
  });
  it("takes status, headers and status text from the last page, and adds up time and size", () => {
    const first = res({ data: { items: [] } }, [["X-A", "1"]], { durationMs: 100, sizeBytes: 10 });
    const last = res({ data: { items: [] } }, [["X-A", "2"]], { status: 206, statusText: "Partial", durationMs: 50, sizeBytes: 5, addedHeaders: [["Accept", "*/*"]] });
    const merged = mergePages(setting, [first, last]);
    expect(merged).toMatchObject({ status: 206, statusText: "Partial", headers: [["X-A", "2"]], durationMs: 150, sizeBytes: 15, addedHeaders: [["Accept", "*/*"]] });
  });
  it("makes the body a plain list when itemsPath is the page itself", () => {
    const s: Paginate = { kind: "offset", param: "o", size: 2, itemsPath: "$" };
    expect(JSON.parse(mergePages(s, [res(items(2)), res(items(1, 2))]).body)).toEqual(items(3));
  });
  it("sets a list inside an array, and drops any bytes of the first page", () => {
    const s: Paginate = { kind: "page", param: "p", start: 1, itemsPath: "$.results[0].rows" };
    const first = res({ results: [{ rows: [1], name: "a" }] }, [], { bodyBase64: "AAAA" as never });
    const merged = mergePages(s, [first, res({ results: [{ rows: [2] }] })]);
    expect(JSON.parse(merged.body)).toEqual({ results: [{ rows: [1, 2], name: "a" }] });
    expect("bodyBase64" in merged).toBe(false);
  });
  it("returns a single page unchanged", () => {
    const only = page([1]);
    expect(mergePages(setting, [only])).toBe(only);
  });
});
