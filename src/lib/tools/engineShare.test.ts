import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { newRequest } from "../defaults";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { ScriptRunner } from "../testing/scriptRunner";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import { CallShare } from "./callShare";
import { runLookup, runLookupCall, runWriteCall, type CallSharing, type LookupContext } from "./engine";
import { newCall, newTool } from "./tools";
import type { Tool, ToolCall } from "./types";

function server(status = 200) {
  const sent: PreparedRequest[] = [];
  const send: SendFn = async (req, signal) => {
    sent.push(req);
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 5);
      signal?.addEventListener("abort", () => {
        clearTimeout(t);
        resolve();
      });
    });
    const base = { request: req, sentAt: new Date().toISOString() };
    if (signal?.aborted) return { ...base, ok: false, error: "Request cancelled", durationMs: 1 } satisfies SendOutcome;
    const body = JSON.stringify({ n: sent.length });
    return { ...base, ok: true, response: { status, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: 1 } } satisfies SendOutcome;
  };
  return { send, sent };
}

function defs(list: Partial<RequestDef>[]) {
  const m = new Map(list.map((d, i) => [d.id ?? `r${i}`, { ...newRequest(), id: `r${i}`, name: `r${i}`, url: "https://api.test/items", ...d }]));
  return (id: string) => m.get(id) ?? null;
}

const call = (id: string, requestId: string, extra: Partial<ToolCall> = {}): ToolCall => ({ ...newCall(requestId, id), id, ...extra });
const toolOf = (calls: ToolCall[]): Tool => ({ ...newTool("T"), calls });

function clock() {
  let t = 5_000_000;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

function sharing(cache: CallShare, extra: Partial<CallSharing> = {}): CallSharing {
  return { cache, environmentId: "env-1", transportRevision: "r1", ...extra };
}

function ctx(find: LookupContext["findRequest"], send: SendFn, share: CallSharing | undefined, extra: Partial<LookupContext> = {}): LookupContext {
  return { findRequest: find, envVars: { token: "a" }, send, scripts: inlineScriptRunner, share, ...extra };
}

describe("call sharing in a lookup", () => {
  it("marks a paginated answer as stored only when every page came from the store", async () => {
    const s = server();
    const send: SendFn = async (req, signal) => {
      const answer = await s.send(req, signal);
      return answer.ok ? { ...answer, response: { ...answer.response, body: "[1]", sizeBytes: 3 } } : answer;
    };
    const context = ctx(defs([{}]), send, sharing(new CallShare()));
    const paged = (start: number, maxPages: number) => toolOf([call("a", "r0", {
      cacheSeconds: 60,
      paginate: { kind: "page", param: "page", start, itemsPath: "$", maxPages },
    })]);

    await runLookup(paged(2, 1), {}, context);
    const mixed = await runLookup(paged(1, 2), {}, context);
    expect(mixed.results[0].pageRun?.pages).toBe(2);
    expect(mixed.results[0].reused).toBeUndefined();
    const cached = await runLookup(paged(1, 2), {}, context);
    expect(cached.results[0].reused).toBe("stored");
    expect(s.sent).toHaveLength(2);
  });

  it("sends two identical read calls in one lookup once; both are done with the same body", async () => {
    const s = server();
    const run = await runLookup(toolOf([call("a", "r0"), call("b", "r0")]), {}, ctx(defs([{}]), s.send, sharing(new CallShare())));
    expect(s.sent).toHaveLength(1);
    expect(run.results.map((r) => r.state)).toEqual(["done", "done"]);
    expect(run.results[0].response!.body).toBe(run.results[1].response!.body);
    expect(run.results.filter((r) => r.reused === "in-flight")).toHaveLength(1);
  });

  it("without a share, nothing changes: each call sends", async () => {
    const s = server();
    await runLookup(toolOf([call("a", "r0"), call("b", "r0")]), {}, ctx(defs([{}]), s.send, undefined));
    expect(s.sent).toHaveLength(2);
  });

  it("does not share across a different resolved auth value", async () => {
    const s = server();
    const find = defs([{ auth: { type: "bearer", token: "{{token}}" } }]);
    const cache = new CallShare();
    const tool = toolOf([call("a", "r0", { cacheSeconds: 60 })]);
    await runLookup(tool, {}, ctx(find, s.send, sharing(cache), { envVars: { token: "alice" } }));
    await runLookup(tool, {}, ctx(find, s.send, sharing(cache), { envVars: { token: "bob" } }));
    expect(s.sent.map((r) => r.headers.find(([k]) => k === "Authorization")?.[1])).toEqual(["Bearer alice", "Bearer bob"]);
    await runLookup(tool, {}, ctx(find, s.send, sharing(cache), { envVars: { token: "alice" } }));
    expect(s.sent).toHaveLength(2);
  });

  it("does not share across environments or transport revisions", async () => {
    const s = server();
    const cache = new CallShare();
    const tool = toolOf([call("a", "r0", { cacheSeconds: 60 })]);
    const find = defs([{}]);
    await runLookup(tool, {}, ctx(find, s.send, sharing(cache)));
    await runLookup(tool, {}, ctx(find, s.send, sharing(cache, { environmentId: "env-2" })));
    await runLookup(tool, {}, ctx(find, s.send, sharing(cache, { environmentId: null })));
    await runLookup(tool, {}, ctx(find, s.send, sharing(cache, { transportRevision: "r2" })));
    expect(s.sent).toHaveLength(4);
  });

  it("never shares a GraphQL mutation or a non-GraphQL POST, even on a lookup call", async () => {
    const s = server();
    const find = defs([
      { method: "POST", bodyMode: "graphql", body: "mutation { reset }" },
      { method: "POST", bodyMode: "json", body: "{}" },
      { method: "POST", bodyMode: "graphql", body: "query A { a } mutation B { b }", graphqlOperationName: "A" },
    ]);
    await runLookup(toolOf([call("a", "r0"), call("b", "r0"), call("c", "r1"), call("d", "r1"), call("e", "r2"), call("f", "r2")]), {}, ctx(find, s.send, sharing(new CallShare())));
    expect(s.sent).toHaveLength(6);
  });

  it("shares a GraphQL query", async () => {
    const s = server();
    const find = defs([{ method: "POST", bodyMode: "graphql", body: "{ me { id } }" }]);
    await runLookup(toolOf([call("a", "r0"), call("b", "r0")]), {}, ctx(find, s.send, sharing(new CallShare())));
    expect(s.sent).toHaveLength(1);
  });

  it("runs each call's own pre and post scripts even when the send is shared", async () => {
    const s = server();
    const runs: string[] = [];
    const scripts: ScriptRunner = (code, c, timeout, signal) => {
      runs.push(c.phase);
      return inlineScriptRunner(code, c, timeout, signal);
    };
    const find = defs([{ preScript: "rr.vars.set('x', '1');", postScript: "rr.test('ok', () => {});" }]);
    const run = await runLookup(toolOf([call("a", "r0"), call("b", "r0")]), {}, ctx(find, s.send, sharing(new CallShare()), { scripts }));
    expect(s.sent).toHaveLength(1);
    expect(runs.sort()).toEqual(["post", "post", "pre", "pre"]);
    expect(run.results.map((r) => r.state)).toEqual(["done", "done"]);
  });

  it("stopping the lookup stops its calls without leaving a stored answer", async () => {
    const s = server();
    const cache = new CallShare();
    const stop = new AbortController();
    const p = runLookup(toolOf([call("a", "r0", { cacheSeconds: 60 }), call("b", "r0", { cacheSeconds: 60 })]), {}, ctx(defs([{}]), s.send, sharing(cache), { signal: stop.signal }));
    await new Promise((r) => setTimeout(r, 1));
    stop.abort();
    const run = await p;
    expect(run.results.map((r) => r.state)).toEqual(["stopped", "stopped"]);
    expect(cache.size).toBe(0);
  });
});

describe("per-call TTL", () => {
  it("reuses a call's success within cacheSeconds and sends again after", async () => {
    const s = server();
    const c = clock();
    const cache = new CallShare({ now: c.now });
    const tool = toolOf([call("a", "r0", { cacheSeconds: 30 })]);
    const find = defs([{}]);
    await runLookup(tool, {}, ctx(find, s.send, sharing(cache)));
    c.advance(29_000);
    const hit = await runLookup(tool, {}, ctx(find, s.send, sharing(cache)));
    expect(s.sent).toHaveLength(1);
    expect(hit.results[0].reused).toBe("stored");
    c.advance(2_000);
    await runLookup(tool, {}, ctx(find, s.send, sharing(cache)));
    expect(s.sent).toHaveLength(2);
  });

  it("a call without cacheSeconds sends on every lookup", async () => {
    const s = server();
    const cache = new CallShare();
    const tool = toolOf([call("a", "r0")]);
    await runLookup(tool, {}, ctx(defs([{}]), s.send, sharing(cache)));
    await runLookup(tool, {}, ctx(defs([{}]), s.send, sharing(cache)));
    expect(s.sent).toHaveLength(2);
    expect(cache.size).toBe(0);
  });

  it("an error status is never reused", async () => {
    const s = server(500);
    const cache = new CallShare();
    const tool = toolOf([call("a", "r0", { cacheSeconds: 30 })]);
    await runLookup(tool, {}, ctx(defs([{}]), s.send, sharing(cache)));
    await runLookup(tool, {}, ctx(defs([{}]), s.send, sharing(cache)));
    expect(s.sent).toHaveLength(2);
  });

  it("Refresh and Retry (fresh) skip a stored answer", async () => {
    const s = server();
    const cache = new CallShare();
    const tool = toolOf([call("a", "r0", { cacheSeconds: 60 })]);
    const find = defs([{}]);
    await runLookup(tool, {}, ctx(find, s.send, sharing(cache)));
    const refreshed = await runLookup(tool, {}, ctx(find, s.send, sharing(cache, { fresh: true })));
    const retried = await runLookupCall(tool, "a", {}, ctx(find, s.send, sharing(cache, { fresh: true })));
    expect(s.sent).toHaveLength(3);
    expect(refreshed.results[0].reused).toBeUndefined();
    expect(retried.reused).toBeUndefined();
  });
});

describe("write calls", () => {
  it("are never shared or stored, and clear stored reads so a read after a write sends again", async () => {
    const s = server();
    const cache = new CallShare();
    const find = defs([{}, { id: "w0", method: "GET", url: "https://api.test/items" }]);
    const tool = toolOf([call("a", "r0", { cacheSeconds: 60 }), call("w", "w0", { write: true, cacheSeconds: 60 })]);
    await runLookup(tool, {}, ctx(find, s.send, sharing(cache)));
    expect(cache.size).toBe(1);
    await Promise.all([runWriteCall(tool, "w", {}, ctx(find, s.send, sharing(cache))), runWriteCall(tool, "w", {}, ctx(find, s.send, sharing(cache)))]);
    expect(s.sent).toHaveLength(3);
    expect(cache.size).toBe(0);
    await runLookup(tool, {}, ctx(find, s.send, sharing(cache)));
    expect(s.sent).toHaveLength(4);
  });
});
