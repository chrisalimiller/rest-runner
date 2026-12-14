import { describe, expect, it, vi } from "vitest";
import type { SendFn } from "../batch";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, SendOutcome } from "../types";
import { refreshNote, runInFlight } from "./refresh";
import { sampleFindRequest, sampleReply, sampleTool } from "./sample";
import { pendingRows, ToolSession, type LookupDeps } from "./session";
import type { Tool } from "./types";

/** A fake server: answers from the sample replies after a delay, can be told to fail a url, and records what was sent. */
function server(delay = 2) {
  const sent: string[] = [];
  const failing = new Set<string>();
  const send: SendFn = async (req: PreparedRequest, signal) => {
    sent.push(req.url);
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, delay);
      signal?.addEventListener("abort", () => {
        clearTimeout(t);
        resolve();
      });
    });
    const base = { request: req, sentAt: new Date().toISOString() };
    if (signal?.aborted) return { ...base, ok: false, error: "Request cancelled", durationMs: delay } satisfies SendOutcome;
    if ([...failing].some((f) => req.url.endsWith(f))) return { ...base, ok: false, error: "connection refused", durationMs: delay } satisfies SendOutcome;
    const body = JSON.stringify(sampleReply(req.url));
    return { ...base, ok: true, response: { status: 200, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: delay } } satisfies SendOutcome;
  };
  return { send, sent, failing };
}

const depsOf = (send: SendFn, extra: Partial<LookupDeps> = {}): LookupDeps => ({ findRequest: sampleFindRequest(), envVars: { baseUrl: "https://api.test" }, send, scripts: inlineScriptRunner, save: async () => true, ...extra });
const LOOKUP_CALLS = 6;

async function lookedUp(s: ReturnType<typeof server>, tool: Tool = sampleTool()) {
  const session = new ToolSession("t");
  await session.lookup(tool, depsOf(s.send), { subscriberId: "100234" });
  s.sent.length = 0;
  return session;
}

describe("a lookup records when it ended", () => {
  it("sets ranAt, and a saved lookup on screen has none", async () => {
    const session = new ToolSession("t");
    expect(session.getState().ranAt).toBeNull();
    const record = await session.lookup(sampleTool(), depsOf(server().send));
    expect(session.getState().ranAt).toBeGreaterThan(0);
    session.show(record!);
    expect(session.getState().ranAt).toBeNull();
  });
});

describe("ToolSession.refreshAll", () => {
  it("does nothing before a first lookup, or for a saved lookup", async () => {
    const s = server();
    const fresh = new ToolSession("t");
    await fresh.refreshAll(sampleTool(), depsOf(s.send));
    expect(s.sent).toEqual([]);
    const session = new ToolSession("t");
    session.show((await session.lookup(sampleTool(), depsOf(s.send)))!);
    s.sent.length = 0;
    await session.refreshAll(sampleTool(), depsOf(s.send));
    expect(s.sent).toEqual([]);
  });

  it("sends every lookup call and never a write call", async () => {
    const s = server();
    const session = await lookedUp(s);
    await session.refreshAll(sampleTool(), depsOf(s.send));
    expect(s.sent).toHaveLength(LOOKUP_CALLS);
    expect(s.sent.some((u) => u.includes("suspend"))).toBe(false);
    expect(session.getState().writes).toEqual({});
  });

  it("keeps the answers on screen while it runs, and shows no loading", async () => {
    const s = server(20);
    const session = await lookedUp(s);
    const before = session.getState().results;
    const run = session.refreshAll(sampleTool(), depsOf(s.send));
    const mid = session.getState();
    expect(mid.refreshing).toBe(true);
    expect(mid.running).toBe(false);
    expect(mid.sending).toEqual([]);
    expect(mid.results).toBe(before);
    expect(runInFlight(mid)).toBe(true);
    await run;
    const after = session.getState();
    expect(after.refreshing).toBe(false);
    expect(after.results).not.toBe(before);
    expect(Object.keys(after.results).sort()).toEqual(Object.keys(before).sort());
    expect(after.refreshFailed).toEqual([]);
  });

  it("swaps the answers in once, not call by call", async () => {
    const s = server();
    const session = await lookedUp(s);
    const changes: unknown[] = [];
    session.subscribe(() => changes.push(session.getState().results));
    await session.refreshAll(sampleTool(), depsOf(s.send));
    expect(new Set(changes).size).toBe(2);
  });

  it("does not start a second run while one is in flight", async () => {
    const s = server(20);
    const session = await lookedUp(s);
    const first = session.refreshAll(sampleTool(), depsOf(s.send));
    await session.refreshAll(sampleTool(), depsOf(s.send));
    await first;
    expect(s.sent).toHaveLength(LOOKUP_CALLS);
  });

  it("does not run while a lookup runs", async () => {
    const s = server(20);
    const session = await lookedUp(s);
    const lookup = session.lookup(sampleTool(), depsOf(s.send));
    s.sent.length = 0;
    await session.refreshAll(sampleTool(), depsOf(s.send));
    expect(s.sent).toEqual([]);
    await lookup;
  });

  it("is not saved to history, and the page no longer is a saved lookup", async () => {
    const s = server();
    const save = vi.fn(async () => true);
    const session = new ToolSession("t");
    await session.lookup(sampleTool(), depsOf(s.send, { save }));
    expect(save).toHaveBeenCalledTimes(1);
    expect(session.getState().recordId).not.toBeNull();
    await session.refreshAll(sampleTool(), depsOf(s.send));
    expect(save).toHaveBeenCalledTimes(1);
    expect(session.getState().recordId).toBeNull();
  });

  it("moves ranAt on, so the next run is counted from this one's end", async () => {
    const s = server();
    const session = await lookedUp(s);
    const first = session.getState().ranAt!;
    await new Promise((r) => setTimeout(r, 5));
    await session.refreshAll(sampleTool(), depsOf(s.send));
    expect(session.getState().ranAt!).toBeGreaterThan(first);
  });

  it("keeps an earlier answer when its call fails, says so, and clears the note once it works again", async () => {
    const s = server();
    const session = await lookedUp(s);
    const tool = sampleTool();
    const devicesBefore = session.getState().results["c-devices"];
    s.failing.add("/devices");
    await session.refreshAll(tool, depsOf(s.send));
    expect(session.getState().results["c-devices"]).toBe(devicesBefore);
    expect(session.getState().results["c-usage"]).not.toBe(undefined);
    expect(session.getState().refreshFailed).toEqual(["c-devices"]);
    expect(refreshNote(tool, session.getState().refreshFailed)).toBe("Could not refresh Devices. Showing the earlier values.");
    s.failing.clear();
    await session.refreshAll(tool, depsOf(s.send));
    expect(session.getState().refreshFailed).toEqual([]);
    expect(session.getState().results["c-devices"]).not.toBe(devicesBefore);
  });

  it("keeps everything that needed a failed call", async () => {
    const s = server();
    const session = await lookedUp(s);
    const before = session.getState().results;
    s.failing.add("/subscribers/100234");
    await session.refreshAll(sampleTool(), depsOf(s.send));
    const after = session.getState();
    for (const id of ["c-subscriber", "c-account", "c-usage", "c-invoices", "c-plan"]) expect(after.results[id]).toBe(before[id]);
    expect(after.refreshFailed.sort()).toEqual(["c-account", "c-invoices", "c-plan", "c-subscriber", "c-usage"]);
    expect(after.refreshing).toBe(false);
  });

  it("asks nobody about rows and items: the row picked before is picked again", async () => {
    const t = sampleTool();
    const tool: Tool = {
      ...t,
      calls: t.calls.map((c) => (c.id === "c-devices" ? { ...c, pickRow: { listPath: "devices", labelPath: "model" } } : c.id === "c-plan" ? { ...c, mappings: { planId: { call: { callId: "c-devices", path: "$.imei" } } } } : c)),
    };
    const s = server();
    const session = new ToolSession("t");
    const run = session.lookup(tool, depsOf(s.send), { subscriberId: "100234" });
    await vi.waitFor(() => expect(pendingRows(session.getState(), "c-devices")).not.toBeNull());
    session.choosePick("c-devices", 1);
    await run;
    s.sent.length = 0;
    await session.refreshAll(tool, depsOf(s.send));
    const st = session.getState();
    expect(st.pending).toEqual([]);
    expect(st.results["c-devices"].picked).toEqual({ index: 1 });
    expect(s.sent).toContain("https://api.test/plans/3502");
  });

  it("Stop drops the refresh and leaves the answers, and a lookup started meanwhile takes over", async () => {
    const s = server(30);
    const session = await lookedUp(s);
    const before = session.getState().results;
    const stopped = session.refreshAll(sampleTool(), depsOf(s.send));
    session.stop();
    await stopped;
    expect(session.getState()).toMatchObject({ refreshing: false, stopped: true });
    expect(session.getState().results).toBe(before);

    const refreshing = session.refreshAll(sampleTool(), depsOf(s.send));
    expect(session.getState().refreshing).toBe(true);
    const lookup = session.lookup(sampleTool(), depsOf(s.send));
    expect(session.getState()).toMatchObject({ refreshing: false, running: true, stopped: false });
    await Promise.all([refreshing, lookup]);
    expect(session.getState()).toMatchObject({ refreshing: false, running: false, stopped: false });
    expect(Object.keys(session.getState().results)).toHaveLength(LOOKUP_CALLS);
  });

  it("leaves other changes alone while it runs", async () => {
    const s = server(20);
    const session = await lookedUp(s);
    const run = session.refreshAll(sampleTool(), depsOf(s.send));
    s.sent.length = 0;
    expect(await session.retryCall(sampleTool(), "c-usage", depsOf(s.send))).toBeNull();
    await session.changePick(sampleTool(), "c-subscriber", 0, depsOf(s.send));
    await session.retryItem(sampleTool(), "c-usage", 0, depsOf(s.send));
    expect(s.sent).toEqual([]);
    await run;
  });
});

describe("ToolSession.refreshCall", () => {
  const urlsOf = (sent: string[]) => sent.map((u) => u.replace("https://api.test", "")).sort();

  it("runs only that call when nothing reads from it", async () => {
    const s = server();
    const session = await lookedUp(s);
    const before = session.getState().results;
    await session.refreshCall(sampleTool(), "c-invoices", depsOf(s.send));
    expect(urlsOf(s.sent)).toEqual(["/accounts/A-77/invoices"]);
    const after = session.getState().results;
    expect(after["c-invoices"]).not.toBe(before["c-invoices"]);
    for (const id of Object.keys(before).filter((id) => id !== "c-invoices")) expect(after[id]).toBe(before[id]);
  });

  it("runs the call and what reads from it, and nothing else", async () => {
    const s = server();
    const session = await lookedUp(s);
    const before = session.getState().results;
    await session.refreshCall(sampleTool(), "c-subscriber", depsOf(s.send));
    expect(urlsOf(s.sent)).toEqual(["/accounts/A-77", "/accounts/A-77/invoices", "/accounts/A-77/usage", "/plans/P-5", "/subscribers/100234"]);
    expect(session.getState().results["c-devices"]).toBe(before["c-devices"]);
    expect(session.getState().sending).toEqual([]);
    expect(session.getState().results["c-plan"]).not.toBe(before["c-plan"]);
  });

  it("refreshes the whole lookup, quietly, for a call that picks a row", async () => {
    const t = sampleTool();
    const tool: Tool = { ...t, calls: t.calls.map((c) => (c.id === "c-devices" ? { ...c, pickRow: { listPath: "devices", labelPath: "model" } } : c)) };
    const s = server();
    const session = new ToolSession("t");
    const run = session.lookup(tool, depsOf(s.send), { subscriberId: "100234" });
    await vi.waitFor(() => expect(pendingRows(session.getState(), "c-devices")).not.toBeNull());
    session.choosePick("c-devices", 1);
    await run;
    s.sent.length = 0;
    await session.refreshCall(tool, "c-devices", depsOf(s.send));
    expect(s.sent).toHaveLength(LOOKUP_CALLS);
    expect(session.getState().results["c-devices"].picked).toEqual({ index: 1 });
  });

  it("ignores a write call, an unknown call, a saved lookup and a busy session", async () => {
    const s = server(20);
    const session = await lookedUp(s);
    await session.refreshCall(sampleTool(), "c-suspend", depsOf(s.send));
    await session.refreshCall(sampleTool(), "nope", depsOf(s.send));
    expect(s.sent).toEqual([]);
    const run = session.refreshAll(sampleTool(), depsOf(s.send));
    s.sent.length = 0;
    await session.refreshCall(sampleTool(), "c-invoices", depsOf(s.send));
    expect(s.sent).toEqual([]);
    await run;
  });

  it("clears the note for a call that refreshed", async () => {
    const s = server();
    const session = await lookedUp(s);
    s.failing.add("/accounts/A-77/invoices");
    await session.refreshAll(sampleTool(), depsOf(s.send));
    expect(session.getState().refreshFailed).toEqual(["c-invoices"]);
    s.failing.clear();
    await session.refreshCall(sampleTool(), "c-invoices", depsOf(s.send));
    expect(session.getState().refreshFailed).toEqual([]);
  });
});
