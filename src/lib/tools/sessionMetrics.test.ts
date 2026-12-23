import { describe, expect, it, vi } from "vitest";
import type { SendFn } from "../batch";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, SendOutcome } from "../types";
import { CallShare } from "./callShare";
import { inputScope, metricKey, recordRun, type RecordMetrics } from "./metrics";
import { memoryMetricsSink } from "./metricsTestHelper";
import { runInFlight } from "./refresh";
import { sampleFindRequest, sampleReply, sampleTool } from "./sample";
import { RECORD_WAIT_MS, ToolSession, type LookupDeps } from "./session";
import type { Tool } from "./types";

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

const INPUTS = { subscriberId: "100234" };
// The example tool asks for a subscriber, so each subscriber's readings are a series of their own.
const SCOPE = inputScope(trackedTool(), INPUTS);
const BALANCE = metricKey("b-balance", { path: "$.balance" }, undefined, SCOPE);
const USAGE = metricKey("b-usage", { path: "$.dataGb" }, undefined, SCOPE);

const depsOf = (send: SendFn, extra: Partial<LookupDeps> = {}): LookupDeps => ({ findRequest: sampleFindRequest(), envVars: { baseUrl: "https://api.test" }, send, scripts: inlineScriptRunner, save: async () => true, ...extra });
/** The example tool has seven calls; the last is a write call (an Action button), which Look up never sends. */
const LOOKUP_CALLS = 6;

/** A sink that keeps points in a list, so a recorder can be run end to end. */
function memorySink() {
  const store = memoryMetricsSink();
  return {
    get points() {
      return store.points;
    },
    record: ((tool, results, at, scope) => recordRun(store.sink, tool, results, at, at, scope).then(() => undefined)) satisfies RecordMetrics,
  };
}

describe("a lookup stores the readings of tracked values", () => {
  it("hands the answers of the finished lookup to record, with the time it started", async () => {
    const record = vi.fn<RecordMetrics>(async () => {});
    const session = new ToolSession("t");
    const saved = await session.lookup(trackedTool(), depsOf(server().send, { record }), INPUTS);
    expect(record).toHaveBeenCalledTimes(1);
    const [tool, results, at, scope] = record.mock.calls[0];
    expect(tool.id).toBe(trackedTool().id);
    expect(Object.keys(results).sort()).toEqual(saved!.results.map((r) => r.callId).sort());
    expect(at).toBe(Date.parse(saved!.startedAt));
    expect(scope).toBe(SCOPE);
  });

  it("stores one reading per tracked value, from the answers of that lookup", async () => {
    const store = memorySink();
    await new ToolSession("t").lookup(trackedTool(), depsOf(server().send, { record: store.record }), INPUTS);
    expect(store.points.map((p) => [p.metricKey, p.value]).sort()).toEqual([[BALANCE, 40], [USAGE, 12.5]].sort());
  });

  it("records fresh values while a lookup or timed refresh reuses another answer", async () => {
    const store = memorySink();
    const session = new ToolSession("t");
    const tracked = trackedTool();
    const cachedCallId = "c-account";
    const tool = { ...tracked, calls: tracked.calls.map((c) => c.id === cachedCallId ? { ...c, cacheSeconds: 60 } : c) };
    const deps = depsOf(server().send, {
      record: store.record,
      share: { cache: new CallShare(), environmentId: null, transportRevision: "test" },
    });
    await session.lookup(tool, deps, INPUTS);
    await session.lookup(tool, deps, INPUTS);
    await session.refreshAll(tool, deps);
    expect(session.getState().results[cachedCallId].reused).toBe("stored");
    expect(store.points.filter((point) => point.metricKey === BALANCE)).toHaveLength(1);
    expect(store.points.filter((point) => point.metricKey === USAGE)).toHaveLength(3);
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

describe("which run each answer on screen is from", () => {
  const BALANCE_CALL = "c-account";

  it("stamps every answer of a lookup with when it started and the inputs it ran with", async () => {
    const session = new ToolSession("t");
    const saved = await session.lookup(trackedTool(), depsOf(server().send), INPUTS);
    const { stamps } = session.getState();
    expect(Object.keys(stamps).sort()).toEqual(saved!.results.map((r) => r.callId).sort());
    expect(stamps[BALANCE_CALL]).toEqual({ at: Date.parse(saved!.startedAt), inputs: INPUTS });
  });

  it("a saved lookup being viewed is stamped with its own start and inputs", async () => {
    const session = new ToolSession("t");
    const saved = (await session.lookup(trackedTool(), depsOf(server().send), { subscriberId: "7" }))!;
    await new Promise((r) => setTimeout(r, 5));
    await session.lookup(trackedTool(), depsOf(server().send), INPUTS);
    session.show(saved);
    expect(session.getState().stamps[BALANCE_CALL]).toEqual({ at: Date.parse(saved.startedAt), inputs: { subscriberId: "7" } });
  });

  it("a refresh stamps the answers that came back, and a call that failed keeps the stamp of the answer it kept", async () => {
    const s = server();
    const session = new ToolSession("t");
    session.setInput("subscriberId", "100234");
    await session.lookup(trackedTool(), depsOf(s.send));
    const first = session.getState().stamps;
    s.failing.add("/accounts/A-77");
    await new Promise((r) => setTimeout(r, 5));
    await session.refreshAll(trackedTool(), depsOf(s.send));
    const { stamps, startedAt, refreshFailed } = session.getState();
    expect(refreshFailed).toContain(BALANCE_CALL);
    expect(stamps[BALANCE_CALL]).toEqual(first[BALANCE_CALL]);
    const other = Object.keys(stamps).find((id) => id !== BALANCE_CALL && !refreshFailed.includes(id))!;
    expect(stamps[other].at).toBe(Date.parse(startedAt!));
    expect(stamps[other].at).toBeGreaterThan(first[other].at);
  });

  it("an answer made again with inputs typed since is stamped with those inputs", async () => {
    const s = server();
    const session = new ToolSession("t");
    session.setInput("subscriberId", "100234");
    await session.lookup(trackedTool(), depsOf(s.send));
    const at = session.getState().stamps[BALANCE_CALL].at;
    session.setInput("subscriberId", "555");
    await session.retryCall(trackedTool(), BALANCE_CALL, depsOf(s.send));
    expect(session.getState().stamps[BALANCE_CALL]).toEqual({ at, inputs: { subscriberId: "555" } });
  });

  it("each subscriber looked up has a history of its own", async () => {
    const store = memorySink();
    const session = new ToolSession("t");
    for (const id of ["100", "200", "100"]) {
      await session.lookup(trackedTool(), depsOf(server().send, { record: store.record }), { subscriberId: id });
      await new Promise((r) => setTimeout(r, 3));
    }
    const balance = (id: string) => metricKey("b-balance", { path: "$.balance" }, undefined, inputScope(trackedTool(), { subscriberId: id }));
    expect(store.points.filter((p) => p.metricKey === balance("100"))).toHaveLength(2);
    expect(store.points.filter((p) => p.metricKey === balance("200"))).toHaveLength(1);
  });
});

describe("the session stays busy until the readings are stored", () => {
  /** A record that finishes when `release` is called. */
  function slowRecord() {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const record = vi.fn<RecordMetrics>(() => gate);
    return { record, release };
  }

  it("refuses a second lookup and a refresh while a lookup's readings are being stored, and takes them after", async () => {
    const slow = slowRecord();
    const s = server();
    const session = new ToolSession("t");
    const first = session.lookup(trackedTool(), depsOf(s.send, { record: slow.record }), INPUTS);
    await vi.waitFor(() => expect(session.getState().recording).toBe(true));
    expect(session.getState().running).toBe(false);
    expect(await session.lookup(trackedTool(), depsOf(s.send, { record: slow.record }), INPUTS)).toBeNull();
    await session.refreshAll(trackedTool(), depsOf(s.send, { record: slow.record }));
    expect(slow.record).toHaveBeenCalledTimes(1);
    slow.release();
    await first;
    expect(session.getState().recording).toBe(false);
    expect(await session.lookup(trackedTool(), depsOf(s.send), INPUTS)).not.toBeNull();
  });

  it("is busy while a refresh's readings are being stored", async () => {
    const s = server();
    const session = new ToolSession("t");
    await session.lookup(trackedTool(), depsOf(s.send), INPUTS);
    const slow = slowRecord();
    const run = session.refreshAll(trackedTool(), depsOf(s.send, { record: slow.record }));
    await vi.waitFor(() => expect(session.getState().recording).toBe(true));
    expect(session.getState().refreshing).toBe(false);
    expect(runInFlight(session.getState())).toBe(true);
    slow.release();
    await run;
    expect(runInFlight(session.getState())).toBe(false);
  });

  it("is free again after a short wait when the readings cannot be stored yet", async () => {
    vi.useFakeTimers();
    try {
      const slow = slowRecord();
      const session = new ToolSession("t");
      const run = session.lookup(trackedTool(), depsOf(server().send, { record: slow.record }), INPUTS);
      while (!session.getState().recording) await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(RECORD_WAIT_MS - 2);
      expect(session.getState().recording).toBe(true);
      await vi.advanceTimersByTimeAsync(2);
      await run;
      expect(session.getState().recording).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is not busy any more after a record that fails", async () => {
    const session = new ToolSession("t");
    await session.lookup(trackedTool(), depsOf(server().send, { record: () => Promise.reject(new Error("quota")) }), INPUTS);
    expect(session.getState().recording).toBe(false);
  });
});
