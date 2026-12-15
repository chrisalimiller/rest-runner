// @vitest-environment node
// Interrogate repros for B4 (metric history). They run the real store on fake-indexeddb: `npm i --no-save fake-indexeddb@6.2.9` (package.json is not changed); without it the suites skip.
import { describe, expect, it } from "vitest";
import { installFakeIndexedDb } from "./fakeIndexedDbHelper";
import type { SendFn } from "../batch";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, SendOutcome } from "../types";
import { alertMessage, blockSamples, MAX_METRIC_AGE_MS, metricKey, metricsRecorder, recordRun, selectSeries, trendOf, type MetricsSink } from "./metrics";
import { metricsSink, seriesFor } from "./metricsStore";
import { sampleFindRequest, sampleTool } from "./sample";
import { ToolSession, type LookupDeps } from "./session";
import type { MetricPoint, Tool } from "./types";

const DAY = 24 * 60 * 60 * 1000;
const hasIdb = await installFakeIndexedDb();

async function allPointsOf(toolId: string, keys: string[]): Promise<MetricPoint[]> {
  return (await Promise.all(keys.map((k) => seriesFor(toolId, k)))).flat();
}

describe.skipIf(!hasIdb)("F1 retention only visits the values a run touches", () => {
  it("a reading older than 90 days of a value that is no longer written stays in the database", async () => {
    const now = Date.now();
    const old = now - (MAX_METRIC_AGE_MS + 30 * DAY);
    // 120 days ago a run wrote a value that was later removed from the tool (field deleted / row gone).
    await metricsSink.append([{ toolId: "f1", metricKey: "gone", at: old, value: 1 }], old);
    // Today another value is written. The intent: "nothing older than 90 days, idempotently on every write."
    await metricsSink.append([{ toolId: "f1", metricKey: "live", at: now, value: 2 }], now);
    const left = await allPointsOf("f1", ["gone", "live"]);
    console.log("F1 points older than 90 days still stored:", left.filter((p) => p.at < now - MAX_METRIC_AGE_MS).length);
    expect(left.filter((p) => p.at < now - MAX_METRIC_AGE_MS)).toEqual([]);
  });
});

describe.skipIf(!hasIdb)("F2 a value whose key changes every run is never pruned", () => {
  it("a list labelled by an id that changes each run adds new values forever", async () => {
    const tool = sampleTool();
    // A table of the call's list, labelled by the item's own id (a normal choice for "recent orders").
    const call = { ...tool.calls[3], lists: [{ id: "l1", name: "Orders", path: "$.orders", labelPath: "$.id", choose: { kind: "first" as const } }] };
    const block = { ...tool.blocks.find((b) => b.id === "b-invoices")!, listId: "l1", fields: [{ path: "$.amount", label: "Amount", format: "number" as const, track: true as const }] };
    const t: Tool = { ...tool, id: "f2", calls: [call], blocks: [block] };
    const stored: MetricPoint[] = [];
    const runs = 20;
    const rows = 50;
    for (let run = 0; run < runs; run++) {
      const orders = Array.from({ length: rows }, (_, i) => ({ id: `order-${run * 100 + i}`, amount: i }));
      const result = { callId: call.id, state: "done" as const, response: { status: 200, statusText: "", headers: [], body: JSON.stringify({ orders }), sizeBytes: 1, durationMs: 1 } };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await recordRun(metricsSink, t, { [call.id]: result as any }, Date.now() + run, Date.now());
    }
    const samples = blockSamples(block, call, { callId: call.id, state: "done", response: { status: 200, statusText: "", headers: [], body: JSON.stringify({ orders: [{ id: "x", amount: 1 }] }), sizeBytes: 1, durationMs: 1 } } as never);
    expect(samples.length).toBe(1);
    // Count distinct series stored for the tool.
    const db = await new Promise<IDBDatabase>((res) => {
      const r = indexedDB.open("rest-runner-tool-metrics", 1);
      r.onsuccess = () => res(r.result);
    });
    const all = await new Promise<MetricPoint[]>((res) => {
      const r = db.transaction("points").objectStore("points").getAll();
      r.onsuccess = () => res(r.result as MetricPoint[]);
    });
    const series = new Set(all.filter((p) => p.toolId === "f2").map((p) => p.metricKey));
    console.log("F2 distinct series after", runs, "runs of", rows, "rows:", series.size, "points:", all.filter((p) => p.toolId === "f2").length);
    // Intent: a bounded store (1,000 points per value, nothing older than 90 days). The number of series is not bounded.
    expect(series.size).toBeLessThanOrEqual(rows * 2);
  });
});

describe.skipIf(!hasIdb)("F3 trend after a refresh in which a call failed", () => {
  function server(balance: { v: number }) {
    const failing = new Set<string>();
    const send: SendFn = async (req: PreparedRequest) => {
      await new Promise((r) => setTimeout(r, 2));
      const base = { request: req, sentAt: new Date().toISOString() };
      if ([...failing].some((f) => req.url.endsWith(f))) return { ...base, ok: false, error: "connection refused", durationMs: 1 } satisfies SendOutcome;
      let body: unknown = {};
      if (/\/subscribers\/[^/]+$/.test(req.url)) body = { id: "1", name: "A", account: { id: "A-77", planId: "P" } };
      else if (/\/accounts\/[^/]+$/.test(req.url)) body = { status: "active", balance: balance.v };
      const text = JSON.stringify(body);
      return { ...base, ok: true, response: { status: 200, statusText: "", headers: [], body: text, sizeBytes: text.length, durationMs: 1 } } satisfies SendOutcome;
    };
    return { send, failing };
  }
  const tool = (() => {
    const t = sampleTool();
    return { ...t, blocks: t.blocks.map((b) => (b.id === "b-balance" ? { ...b, fields: b.fields.map((f) => ({ ...f, track: true as const })) } : b)) };
  })();

  it("the Number block shows the value against itself ('No change') instead of against the reading before it", async () => {
    const balance = { v: 40 };
    const s = server(balance);
    const points: MetricPoint[] = [];
    const sink: MetricsSink = {
      latest: async (toolId, keys) => new Map(keys.flatMap((k) => { const m = points.filter((p) => p.toolId === toolId && p.metricKey === k).sort((a, b) => b.at - a.at)[0]; return m ? [[k, m] as const] : []; })),
      append: async (more) => void points.push(...more),
    };
    const record = (t: Tool, results: never, at: number) => recordRun(sink, t, results, at).then(() => undefined);
    const deps = (): LookupDeps => ({ findRequest: sampleFindRequest(), envVars: { baseUrl: "https://api.test" }, send: s.send, scripts: inlineScriptRunner, save: async () => true, record: record as never });
    const session = new ToolSession("f3");
    balance.v = 40;
    await session.lookup(tool, deps(), { subscriberId: "1" });
    await new Promise((r) => setTimeout(r, 5));
    balance.v = 60;
    await session.refreshAll(tool, deps()); // balance 60 stored
    await new Promise((r) => setTimeout(r, 5));
    s.failing.add("/accounts/A-77"); // the account call fails on the next refresh; its 60 stays on screen
    await session.refreshAll(tool, deps());
    const state = session.getState();
    const block = tool.blocks.find((b) => b.id === "b-balance")!;
    const call = tool.calls.find((c) => c.id === block.callId)!;
    const sample = blockSamples(block, call, state.results[call.id])[0];
    // What NumberBody does:
    const at = Date.parse(state.startedAt!);
    const before = selectSeries(points.filter((p) => p.metricKey === metricKey("b-balance", { path: "$.balance" }) && p.at <= at - 1));
    const trend = trendOf(before, sample.value);
    console.log("F3 on screen:", sample.value, "stored:", points.map((p) => p.value), "refreshFailed:", state.refreshFailed, "trend previous:", trend?.previous.value, "->", trend?.values);
    // The 60 on screen is the reading stored at the second run. Its change is 40 -> 60.
    expect(trend?.previous.value).toBe(40);
  });
});

describe.skipIf(!hasIdb)("F4 the history of a tool with inputs is one series for every input value", () => {
  it("looking up a second subscriber is compared with the first subscriber and raises an alert", async () => {
    const base = sampleTool();
    const balanceByAccount: Record<string, number> = { "A-1": 40, "A-2": 95 };
    const send: SendFn = async (req: PreparedRequest) => {
      const base = { request: req, sentAt: new Date().toISOString() };
      let body: unknown = {};
      const sub = /\/subscribers\/([^/]+)$/.exec(req.url);
      const acc = /\/accounts\/([^/]+)$/.exec(req.url);
      if (sub) body = { id: sub[1], name: `Subscriber ${sub[1]}`, account: { id: sub[1] === "100" ? "A-1" : "A-2", planId: "P" } };
      else if (acc) body = { status: "active", balance: balanceByAccount[acc[1]] };
      const text = JSON.stringify(body);
      return { ...base, ok: true, response: { status: 200, statusText: "", headers: [], body: text, sizeBytes: text.length, durationMs: 1 } } satisfies SendOutcome;
    };
    const tool: Tool = {
      ...base,
      id: "f4",
      blocks: base.blocks.map((b) => (b.id === "b-balance" ? { ...b, fields: b.fields.map((f) => ({ ...f, track: true as const, alert: true as const, rules: [{ when: { op: "gt" as const, value: "90" }, tone: "critical" as const }] })) } : b)),
    };
    const points: MetricPoint[] = [];
    const sink: MetricsSink = {
      latest: async (toolId, keys) => new Map(keys.flatMap((k) => { const m = points.filter((p) => p.toolId === toolId && p.metricKey === k).sort((a, b) => b.at - a.at)[0]; return m ? [[k, m] as const] : []; })),
      append: async (more) => void points.push(...more),
    };
    const alerts: string[] = [];
    const record = metricsRecorder(sink, (_t, a) => alerts.push(alertMessage("Subscriber 360", a)), () => {});
    const deps: LookupDeps = { findRequest: sampleFindRequest(), envVars: { baseUrl: "https://api.test" }, send, scripts: inlineScriptRunner, save: async () => true, record };
    const session = new ToolSession("f4");
    await session.lookup(tool, deps, { subscriberId: "100" }); // subscriber 100, balance 40
    await new Promise((r) => setTimeout(r, 5));
    await session.lookup(tool, deps, { subscriberId: "200" }); // a different person, balance 95
    const key = metricKey("b-balance", { path: "$.balance" });
    console.log("F4 stored series:", points.filter((p) => p.metricKey === key).map((p) => p.value), "alerts:", alerts);
    // Intent: an alert is "a rule starts to match" for a value. Subscriber 200's first reading has no baseline.
    expect(alerts).toEqual([]);
  });
});
