import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { newRequest } from "../defaults";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import { callJson, readCallField, runLookup, runLookupCall, runWriteCall, type LookupContext } from "./engine";
import { newCall, newTool } from "./tools";
import type { Paginate, Tool, ToolCall } from "./types";

type Reply = { status?: number; body?: unknown; headers?: [string, string][]; ms?: number } | "error";

/** A fake server: `reply` sees each request and says what comes back. */
function server(reply: (req: PreparedRequest, n: number) => Reply) {
  const sent: PreparedRequest[] = [];
  const send: SendFn = async (req, signal) => {
    sent.push(req);
    const r = reply(req, sent.length);
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
    const base = { request: req, sentAt: new Date().toISOString() };
    if (signal?.aborted) return { ...base, ok: false, error: "Request cancelled", durationMs: 1 } satisfies SendOutcome;
    if (r === "error") return { ...base, ok: false, error: "connection refused", durationMs: 1 } satisfies SendOutcome;
    const body = typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {});
    return { ...base, ok: true, response: { status: r.status ?? 200, statusText: "", headers: r.headers ?? [], body, sizeBytes: body.length, durationMs: r.ms ?? 10 } } satisfies SendOutcome;
  };
  return { send, sent, urls: () => sent.map((s) => s.url) };
}

const find = (url = "https://api.test/things", extra: Partial<RequestDef> = {}) => {
  const def: RequestDef = { ...newRequest(), id: "r1", name: "Things", url, ...extra };
  return (id: string) => (id === "r1" ? def : null);
};
const ctx = (send: SendFn, extra: Partial<LookupContext> = {}, url?: string): LookupContext => ({ findRequest: find(url), envVars: {}, send, scripts: inlineScriptRunner, ...extra });
const toolWith = (paginate: Paginate | undefined, extra: Partial<ToolCall> = {}): Tool => ({ ...newTool("T"), calls: [{ ...newCall("r1", "Things"), id: "a", ...(paginate ? { paginate } : {}), ...extra }] });
const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: from + i }));
const queryOf = (url: string, name: string) => new URL(url).searchParams.get(name);

describe("a paginated call: page numbers", () => {
  const setting: Paginate = { kind: "page", param: "page", start: 1, size: 2, itemsPath: "$.data" };
  const pages = [ids(2), ids(2, 2), ids(1, 4)];
  const api = () => server((req) => ({ body: { data: pages[Number(queryOf(req.url, "page")) - 1] ?? [], total: 5 }, ms: 10 }));

  it("fetches page after page and merges them into one response", async () => {
    const s = api();
    const tool = toolWith(setting);
    const run = await runLookup(tool, {}, ctx(s.send));
    expect(s.urls().map((u) => queryOf(u, "page"))).toEqual(["1", "2", "3"]);
    const result = run.results[0];
    expect(result.state).toBe("done");
    expect(result.pageRun).toEqual({ pages: 3 });
    expect(callJson(result)).toEqual({ data: ids(5), total: 5 });
    expect(result.durationMs).toBe(30);
    expect(result.status).toBe(200);
    expect(result.request?.url).toBe("https://api.test/things?page=1");
  });

  it("lets blocks and other calls read the whole list as if it were one response", async () => {
    const s = api();
    const tool = toolWith(setting);
    const run = await runLookup(tool, {}, ctx(s.send));
    expect(readCallField(tool.calls[0], run.results[0], "$.data[4].id")).toBe(4);
    expect(readCallField(tool.calls[0], run.results[0], "$.data.length")).toBe(5);
    expect(readCallField(tool.calls[0], run.results[0], "@duration")).toBe(30);
  });

  it("keeps the request's own query and replaces a page it carries itself", async () => {
    const s = api();
    await runLookup(toolWith(setting), {}, ctx(s.send, {}, "https://api.test/things?kind=a&page=7"));
    expect(s.urls()).toEqual(["https://api.test/things?kind=a&page=1", "https://api.test/things?kind=a&page=2", "https://api.test/things?kind=a&page=3"]);
  });

  it("sends once when the call has no paginate setting", async () => {
    const s = api();
    const run = await runLookup(toolWith(undefined), {}, ctx(s.send));
    expect(s.sent).toHaveLength(1);
    expect(run.results[0]).not.toHaveProperty("pageRun");
  });
});

describe("a paginated call: the other styles", () => {
  it("follows a Link header", async () => {
    const s = server((req) => {
      const p = Number(queryOf(req.url, "p") ?? 1);
      return { body: ids(1, p), headers: p < 3 ? [["Link", `<https://api.test/things?p=${p + 1}>; rel="next"`]] : [] };
    });
    const run = await runLookup(toolWith({ kind: "next-link", path: "@header.link", itemsPath: "$" }), {}, ctx(s.send));
    expect(s.urls()).toEqual(["https://api.test/things", "https://api.test/things?p=2", "https://api.test/things?p=3"]);
    expect(callJson(run.results[0])).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(run.results[0].pageRun).toEqual({ pages: 3 });
  });

  it("sends the cursor of each response back", async () => {
    const s = server((req) => {
      const c = queryOf(req.url, "after");
      return c === null ? { body: { rows: ids(1), next: "k1" } } : c === "k1" ? { body: { rows: ids(1, 1), next: "k2" } } : { body: { rows: ids(1, 2), next: null } };
    });
    const run = await runLookup(toolWith({ kind: "cursor", cursorPath: "$.next", param: "after", itemsPath: "$.rows" }), {}, ctx(s.send));
    expect(s.urls().map((u) => queryOf(u, "after"))).toEqual([null, "k1", "k2"]);
    expect(readCallField(newCall("r1", "x"), run.results[0], "$.rows.length")).toBe(3);
  });

  it("counts an offset up by size and stops on a short page", async () => {
    const s = server((req) => {
      const o = Number(queryOf(req.url, "offset"));
      return { body: ids(o >= 4 ? 1 : 2, o) };
    });
    const run = await runLookup(toolWith({ kind: "offset", param: "offset", size: 2, sizeParam: "limit", itemsPath: "" }), {}, ctx(s.send));
    expect(s.urls().map((u) => `${queryOf(u, "offset")}/${queryOf(u, "limit")}`)).toEqual(["0/2", "2/2", "4/2"]);
    expect(callJson(run.results[0])).toEqual(ids(5));
  });
});

describe("a paginated call: when it stops short", () => {
  const setting: Paginate = { kind: "page", param: "page", start: 1, itemsPath: "$.data" };
  const page = (n: number) => ({ data: ids(2, n * 2) });

  it("returns what came before, and says so, when a page answers with an error", async () => {
    const s = server((req) => (queryOf(req.url, "page") === "3" ? { status: 500, body: { error: "boom" } } : { body: page(Number(queryOf(req.url, "page")) - 1) }));
    const run = await runLookup(toolWith(setting), {}, ctx(s.send));
    const r = run.results[0];
    expect(r.state).toBe("done");
    expect(r.status).toBe(200);
    expect(r.pageRun).toEqual({ pages: 2, stoppedReason: "Stopped after page 2: 500" });
    expect(callJson(r)).toEqual({ data: ids(4) });
  });

  it("says why when a page gets no response", async () => {
    const s = server((req) => (queryOf(req.url, "page") === "2" ? "error" : { body: page(0) }));
    const r = (await runLookup(toolWith(setting), {}, ctx(s.send))).results[0];
    expect(r.pageRun).toEqual({ pages: 1, stoppedReason: "Stopped after page 1: connection refused" });
    expect(callJson(r)).toEqual(page(0));
  });

  it("answers as an ordinary failure when the first page fails", async () => {
    const s = server(() => ({ status: 503, body: {} }));
    const r = (await runLookup(toolWith(setting), {}, ctx(s.send))).results[0];
    expect(s.sent).toHaveLength(1);
    expect(r).toMatchObject({ state: "done", status: 503 });
    expect(r).not.toHaveProperty("pageRun");
    const dead = (await runLookup(toolWith(setting), {}, ctx(server(() => "error").send))).results[0];
    expect(dead).toMatchObject({ state: "network-error", error: "connection refused" });
  });

  it("stops at the page limit, 10 unless set, and says so", async () => {
    const s = server(() => ({ body: page(0) }));
    const r = (await runLookup(toolWith(setting), {}, ctx(s.send))).results[0];
    expect(s.sent).toHaveLength(10);
    expect(r.pageRun).toEqual({ pages: 10, stoppedReason: "Stopped at the limit of 10 pages" });
    const t = server(() => ({ body: page(0) }));
    expect((await runLookup(toolWith({ ...setting, maxPages: 3 }), {}, ctx(t.send))).results[0].pageRun?.pages).toBe(3);
    const u = server(() => ({ body: page(0) }));
    await runLookup(toolWith({ ...setting, maxPages: 999 }), {}, ctx(u.send));
    expect(u.sent).toHaveLength(50);
  });

  it("stops when a link points back at a page it already fetched", async () => {
    const s = server(() => ({ body: ids(1), headers: [["Link", '<https://api.test/things?p=2>; rel="next"']] }));
    const r = (await runLookup(toolWith({ kind: "next-link", path: "@header.link", itemsPath: "$" }), {}, ctx(s.send))).results[0];
    expect(s.sent).toHaveLength(2);
    expect(r.pageRun).toEqual({ pages: 2, stoppedReason: "Stopped after page 2: the next link repeats" });
  });

  it("stops after the first page, with a note, when there is no list to merge", async () => {
    const s = server(() => ({ body: { data: "nope" } }));
    const r = (await runLookup(toolWith(setting), {}, ctx(s.send))).results[0];
    expect(s.sent).toHaveLength(1);
    expect(r.pageRun).toEqual({ pages: 1, stoppedReason: "Stopped after page 1: no list at $.data" });
    expect(callJson(r)).toEqual({ data: "nope" });
  });

  it("leaves out a later page that has no list", async () => {
    const s = server((req) => (queryOf(req.url, "page") === "2" ? { body: { other: 1 } } : { body: page(0) }));
    const r = (await runLookup(toolWith(setting), {}, ctx(s.send))).results[0];
    expect(r.pageRun).toEqual({ pages: 1, stoppedReason: "Stopped after page 1: no list at $.data" });
  });

  it("stops on a response that is not JSON", async () => {
    const s = server(() => ({ body: "a,b\n1,2", headers: [["Content-Type", "text/csv"]] }));
    const r = (await runLookup(toolWith(setting), {}, ctx(s.send))).results[0];
    expect(r.pageRun).toEqual({ pages: 1, stoppedReason: "Stopped after page 1: the response is not JSON" });
  });
});

describe("a paginated call: Stop", () => {
  const setting: Paginate = { kind: "page", param: "page", start: 1, itemsPath: "$.data" };

  it("ends after the page in flight and keeps the pages already fetched", async () => {
    const abort = new AbortController();
    const s = server((req) => {
      if (queryOf(req.url, "page") === "2") queueMicrotask(() => abort.abort());
      return { body: { data: ids(1) } };
    });
    const run = await runLookup(toolWith(setting), {}, ctx(s.send, { signal: abort.signal }));
    expect(s.sent).toHaveLength(2);
    expect(run.stopped).toBe(true);
    expect(run.results[0].state).toBe("done");
    expect(run.results[0].pageRun).toEqual({ pages: 1, stoppedReason: "Stopped after page 1" });
  });

  it("sends nothing at all when Stop was already pressed", async () => {
    const stopped = new AbortController();
    stopped.abort();
    const none = server(() => ({ body: { data: ids(1) } }));
    const r = (await runLookup(toolWith(setting), {}, ctx(none.send, { signal: stopped.signal }))).results[0];
    expect(none.sent).toHaveLength(0);
    expect(r.state).toBe("stopped");
  });
});

describe("pagination and the other ways a call runs", () => {
  const setting: Paginate = { kind: "page", param: "page", start: 1, itemsPath: "$.data" };

  it("fetches every page when one call is retried alone", async () => {
    const s = server((req) => ({ body: { data: Number(queryOf(req.url, "page")) <= 2 ? ids(1) : [] } }));
    const r = await runLookupCall(toolWith(setting), "a", {}, ctx(s.send));
    expect(r.pageRun?.pages).toBe(3);
    expect(callJson(r)).toEqual({ data: [{ id: 0 }, { id: 0 }] });
  });

  it("sends once when the setting is incomplete", async () => {
    const s = server(() => ({ body: { data: ids(1) } }));
    const broken = { kind: "page", param: "", start: 1, itemsPath: "$.data" } as Paginate;
    const r = (await runLookup(toolWith(broken), {}, ctx(s.send))).results[0];
    expect(s.sent).toHaveLength(1);
    expect(r).not.toHaveProperty("pageRun");
  });

  it("never pages a write call", async () => {
    const s = server(() => ({ body: { data: ids(1) } }));
    const tool = toolWith(setting, { write: true });
    const r = await runWriteCall(tool, "a", {}, ctx(s.send));
    expect(s.sent).toHaveLength(1);
    expect(r).not.toHaveProperty("pageRun");
  });
});
