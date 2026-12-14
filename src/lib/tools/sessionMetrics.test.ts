import { describe, expect, it, vi } from "vitest";
import type { SendFn } from "../batch";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, SendOutcome } from "../types";
import { metricKey, recordRun, type MetricsSink, type RecordMetrics } from "./metrics";
import { sampleFindRequest, sampleReply, sampleTool } from "./sample";
import { ToolSession, type LookupDeps } from "./session";
import type { MetricPoint, Tool } from "./types";

/** A fake server that answers from the sample replies, and can be told to fail a url. */
function server() {
  const failing = new Set<string>();
  const send: SendFn = async (req: PreparedRequest, signal) => {
    await new Promise((r) => setTimeout(r, 1));
    const base = { request: req, sentAt: new Date().toISOString() };
    if (signal?.aborted) return { ...base, ok: false, error: "Request cancelled", durationMs: 1 } satisfies SendOutcome;
    if ([...failing].some((f) => req.url.endsWith(f))) return { ...base, ok: false, error: "connection refused", durationMs: 1 } satisfies SendOutcome;
    const body = JSON.stringify(sampleReply(req.url));
    return { ...base, ok: true, response: { status: 200, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: 1 } } satisfies SendOutcome;
  };
  return { send, failing };
}

/** The example tool with Keep history on its Balance and Data used numbers. */
function trackedTool(): Tool {
  const tool = sampleTool();
  return { ...tool, blocks: tool.blocks.map((b) => (b.id === "b-balance" || b.id === "b-usage" ? { ...b, fields: b.fields.map((f) => ({ ...f, track: true as const })) } : b)) };
}

const BALANCE = metricKey("b-balance", { path: "$.balance" });
const USAGE = metricKey("b-usage", { path: "$.dataGb" });

const depsOf = (send: SendFn, extra: Partial<LookupDeps> = {}): LookupDeps => ({ findRequest: sampleFindRequest(), envVars: { baseUrl: "https://api.test" }, send, scripts: inlineScriptRunner, save: async () => true, ...extra });
const INPUTS = { subscriberId: "100234" };
/** The example tool has seven calls; the last is a write call (an Action button), which Look up never sends. */
const LOOKUP_CALLS = 6;

/** A sink that keeps points in a list, so a recorder can be run end to end. */
function memorySink() {
  const points: MetricPoint[] = [];
  const sink: MetricsSink = {
    latest: async (toolId, keys) => new Map(keys.flatMap((k) => { const mine = points.filter((p) => p.toolId === toolId && p.metricKey === k).sort((a, b) => b.at - a.at)[0]; return mine ? [[k, mine] as const] : []; })),
    append: async (more) => void points.push(...more),
  };
  return { points, record: ((tool, results, at) => recordRun(sink, tool, results, at).then(() => undefined)) satisfies RecordMetrics };
}

describe("a lookup stores the readings of tracked values", () => {
  it("hands the answers of the finished lookup to record, with the time it started", async () => {
    const record = vi.fn<RecordMetrics>(async () => {});
    const session = new ToolSession("t");
    const saved = await session.lookup(trackedTool(), depsOf(server().send, { record }), INPUTS);
    expect(record).toHaveBeenCalledTimes(1);
    const [tool, results, at] = record.mock.calls[0];
    expect(tool.id).toBe(trackedTool().id);
    expect(Object.keys(results).sort()).toEqual(saved!.results.map((r) => r.callId).sort());
    expect(at).toBe(Date.parse(saved!.startedAt));
  });

  it("stores one reading per tracked value, from the answers of that lookup", async () => {
    const store = memorySink();
    await new ToolSession("t").lookup(trackedTool(), depsOf(server().send, { record: store.record }), INPUTS);
    expect(store.points.map((p) => [p.metricKey, p.value]).sort()).toEqual([[BALANCE, 40], [USAGE, 12.5]].sort());
  });

  it("stores nothing for a call that failed, and the other values still go in", async () => {
    const s = server();
    s.failing.add("/accounts/A-77");
    const store = memorySink();
    await new ToolSession("t").lookup(trackedTool(), depsOf(s.send, { record: store.record }), INPUTS);
    expect(store.points.map((p) => p.metricKey)).toEqual([USAGE]);
  });

  it("stores nothing when the lookup was stopped", async () => {
    const record = vi.fn<RecordMetrics>(async () => {});
    const session = new ToolSession("t");
    const run = session.lookup(trackedTool(), depsOf(server().send, { record }), INPUTS);
    session.stop();
    await run;
    expect(record).not.toHaveBeenCalled();
  });

  it("stores nothing without a record function: Build mode's sample runs", async () => {
    const store = memorySink();
    await new ToolSession("t").lookup(trackedTool(), depsOf(server().send), INPUTS);
    expect(store.points).toEqual([]);
  });

  it("a record that fails never breaks the lookup: the answers, the state and the saved lookup are all as usual", async () => {
    const save = vi.fn(async () => true);
    const session = new ToolSession("t");
    const record = await session.lookup(trackedTool(), depsOf(server().send, { record: () => Promise.reject(new Error("quota")), save }), INPUTS);
    expect(record).not.toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
    expect(session.getState().error).toBeNull();
    expect(session.getState().running).toBe(false);
    expect(Object.keys(session.getState().results)).toHaveLength(LOOKUP_CALLS);
  });

  it("a record that throws at once (not a rejected promise) never breaks the lookup either", async () => {
    const session = new ToolSession("t");
    const record = await session.lookup(
      trackedTool(),
      depsOf(server().send, {
        record: () => {
          throw new Error("no database");
        },
      }),
      INPUTS,
    );
    expect(record).not.toBeNull();
    expect(session.getState().error).toBeNull();
  });
});

describe("a refresh stores the readings of tracked values", () => {
  async function lookedUp(s: ReturnType<typeof server>, store = memorySink()) {
    const session = new ToolSession("t");
    await session.lookup(trackedTool(), depsOf(s.send, { record: store.record }), INPUTS);
    return { session, store };
  }

  it("stores a new reading each time, never the same twice", async () => {
    const s = server();
    const { session, store } = await lookedUp(s);
    await new Promise((r) => setTimeout(r, 5));
    await session.refreshAll(trackedTool(), depsOf(s.send, { record: store.record }));
    const balances = store.points.filter((p) => p.metricKey === BALANCE);
    expect(balances).toHaveLength(2);
    expect(balances[1].at).toBeGreaterThan(balances[0].at);
  });

  it("stores nothing for a call that failed, even though its old answer stays on screen", async () => {
    const s = server();
    const { session, store } = await lookedUp(s);
    const before = store.points.length;
    s.failing.add("/accounts/A-77");
    await new Promise((r) => setTimeout(r, 5));
    await session.refreshAll(trackedTool(), depsOf(s.send, { record: store.record }));
    expect(session.getState().refreshFailed).toContain("c-account");
    expect(session.getState().results["c-account"].state).toBe("done");
    const added = store.points.slice(before);
    expect(added.map((p) => p.metricKey)).toEqual([USAGE]);
  });

  it("a refresh that does nothing (a saved lookup is on screen) stores nothing", async () => {
    const s = server();
    const store = memorySink();
    const session = new ToolSession("t");
    session.show((await session.lookup(trackedTool(), depsOf(s.send, { record: store.record }), INPUTS))!);
    const before = store.points.length;
    await session.refreshAll(trackedTool(), depsOf(s.send, { record: store.record }));
    expect(store.points).toHaveLength(before);
  });

  it("a record that fails does not mark the refresh as failed", async () => {
    const s = server();
    const { session } = await lookedUp(s);
    await session.refreshAll(trackedTool(), depsOf(s.send, { record: () => Promise.reject(new Error("quota")) }));
    expect(session.getState().refreshFailed).toEqual([]);
    expect(session.getState().refreshing).toBe(false);
  });

  it("a refresh stopped by the user stores nothing", async () => {
    const s = server();
    const { session, store } = await lookedUp(s);
    const before = store.points.length;
    const run = session.refreshAll(trackedTool(), depsOf(s.send, { record: store.record }));
    session.stop();
    await run;
    expect(store.points).toHaveLength(before);
  });
});
