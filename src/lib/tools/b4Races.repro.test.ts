import { describe, expect, it, vi } from "vitest";
import type { SendFn } from "../batch";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import { tidyTool, updateField } from "./builder";
import { changeText, collectSamples, metricKey, metricsRecorder, recordRun, selectSeries, sparklinePath, trendOf, type MetricAlert, type MetricsSink, type RecordMetrics } from "./metrics";
import { SessionRegistry, ToolSession, type LookupDeps } from "./session";
import { newBlock, newCall, newTool } from "./tools";
import { toToolsFile } from "./toolsFile";
import { setFieldHistory } from "./trackable";
import type { BlockField, CallResult, FormatRule, MetricPoint, Tool, ToolBlock } from "./types";

const REQ: RequestDef = { id: "r1", name: "Stats", method: "GET", url: "https://api.test/stats", params: [], headers: [], bodyMode: "none", body: "", formBody: [], auth: { type: "none" } };
const findRequest = (id: string) => (id === "r1" ? REQ : null);
const critical = (above: string): FormatRule => ({ when: { op: "gt", value: above }, tone: "critical" });

function okResult(callId: string, body: unknown): CallResult {
  const text = JSON.stringify(body);
  return { callId, name: callId, state: "done", status: 200, durationMs: 10, response: { status: 200, statusText: "OK", headers: [], body: text, sizeBytes: text.length, durationMs: 10 } };
}

function makeMemorySink(delayLatestMs = 0) {
  let points: MetricPoint[] = [];
  const sink: MetricsSink = {
    async latest(toolId, keys) {
      // Snapshot the current store when the readonly transaction starts, then resolve asynchronously (just like IndexedDB).
      const out = new Map<string, MetricPoint>();
      for (const k of keys) {
        const mine = points.filter((p) => p.toolId === toolId && p.metricKey === k).sort((a, b) => b.at - a.at);
        if (mine[0]) out.set(k, mine[0]);
      }
      if (delayLatestMs > 0) await new Promise((r) => setTimeout(r, delayLatestMs));
      return out;
    },
    async append(more) {
      for (const p of more) {
        points = points.filter((x) => !(x.toolId === p.toolId && x.metricKey === p.metricKey && x.at === p.at));
        points.push(p);
      }
    },
  };
  return {
    sink,
    get points() {
      return points;
    },
    deleteTool(toolId: string) {
      points = points.filter((p) => p.toolId !== toolId);
    },
  };
}

describe("B4 interrogate repros (each test asserts the intent and fails on current HEAD 40341dd)", () => {
  it("F1: failed auto-refresh must not compare a kept Number value against itself or fabricate a duplicate sparkline point", async () => {
    const tool: Tool = {
      ...newTool("CPU Dash"),
      id: "t-f1",
      calls: [{ ...newCall("r1", "Stats"), id: "c1" }],
      blocks: [newBlock("number", 0, { id: "b1", callId: "c1", title: "CPU", fields: [{ path: "$.cpu", label: "CPU", format: "number", track: true }] })],
    };
    const key = metricKey("b1", { path: "$.cpu" });
    const store = makeMemorySink();
    const record: RecordMetrics = (t, r, at) => recordRun(store.sink, t, r, at, at).then(() => undefined);

    const replies: Array<{ status: number; body: string }> = [
      { status: 200, body: JSON.stringify({ cpu: 40 }) },
      { status: 200, body: JSON.stringify({ cpu: 60 }) },
      { status: 500, body: "internal error" },
    ];
    let step = 0;
    const send: SendFn = async (req: PreparedRequest) => {
      const r = replies[step++];
      return {
        request: req,
        sentAt: new Date().toISOString(),
        ok: true,
        response: { status: r.status, statusText: "", headers: [], body: r.body, sizeBytes: r.body.length, durationMs: 5 },
      } satisfies SendOutcome;
    };
    const deps: LookupDeps = { findRequest, envVars: {}, send, scripts: inlineScriptRunner, save: async () => true, record };

    const session = new ToolSession(tool.id);
    await session.lookup(tool, deps);
    await new Promise((r) => setTimeout(r, 10));
    await session.lookup(tool, deps);

    // Before failed refresh: NumberBody queries until: Date.parse(state.startedAt) - 1
    const beforeFailAt = Date.parse(session.getState().startedAt!);
    const beforeFailSeries = selectSeries(store.points.filter((p) => p.metricKey === key), { until: beforeFailAt - 1, last: 29 });
    const beforeFailTrend = trendOf(beforeFailSeries, 60)!;
    expect(beforeFailTrend.values).toEqual([40, 60]);

    await new Promise((r) => setTimeout(r, 10));
    // Auto-refresh hits 500: mergeRefresh keeps the 60 result on screen, record stores nothing
    await session.refreshAll(tool, deps);
    expect(store.points).toHaveLength(2);
    expect(session.getState().refreshFailed).toEqual(["c1"]);

    // What NumberBody actually computes after the failed refresh (ToolBlocks.tsx:647-649):
    const afterFailAt = Date.parse(session.getState().startedAt!);
    const afterFailSeries = selectSeries(store.points.filter((p) => p.metricKey === key), { until: afterFailAt - 1, last: 29 });
    const afterFailTrend = trendOf(afterFailSeries, 60)!;
    const text = changeText(afterFailTrend, "number", Date.now());
    const spark = sparklinePath(afterFailTrend.values, 72, 20, 2);

    // Intent requires keeping the real previous comparison (+20 (+50%)) and 2 real points [40, 60], not "No change" and [40, 60, 60]
    expect({ values: afterFailTrend.values, textStartsWith: text.slice(0, 10), spark }).toEqual({
      values: [40, 60],
      textStartsWith: "+20 (+50%)",
      spark: sparklinePath([40, 60], 72, 20, 2),
    });
  });

  it("F3: overlapping lookups in a single ToolSession must not raise duplicate Critical alerts while staying Critical", async () => {
    const tool: Tool = {
      ...newTool("CPU Dash"),
      id: "t-f3",
      calls: [{ ...newCall("r1", "Stats"), id: "c1" }],
      blocks: [newBlock("number", 0, { id: "b1", callId: "c1", title: "CPU", fields: [{ path: "$.cpu", label: "CPU", format: "number", track: true, alert: true, rules: [critical("90")] }] })],
    };
    const store = makeMemorySink(40); // simulates async IDB latest() read
    const raised: MetricAlert[][] = [];
    const record = metricsRecorder(store.sink, (_t, alerts) => raised.push(alerts), () => {});

    const values = [40, 95, 96];
    let i = 0;
    const send: SendFn = async (req: PreparedRequest) => {
      const body = JSON.stringify({ cpu: values[i++] });
      return { request: req, sentAt: new Date().toISOString(), ok: true, response: { status: 200, statusText: "OK", headers: [], body, sizeBytes: body.length, durationMs: 1 } } satisfies SendOutcome;
    };
    const deps: LookupDeps = { findRequest, envVars: {}, send, scripts: inlineScriptRunner, save: async () => true, record };
    const session = new ToolSession(tool.id);

    // Baseline reading: 40 (normal)
    await session.lookup(tool, deps);
    await new Promise((r) => setTimeout(r, 10));

    // Lookup 2 returns 95 (Critical); session.ts:451 sets running=false BEFORE await this.record(...) completes
    const run2 = session.lookup(tool, deps);
    await new Promise((r) => setTimeout(r, 10));
    expect(session.getState().running).toBe(false);

    // Lookup 3 returns 96 (still Critical) while Lookup 2's record() is still awaiting latest()
    const run3 = session.lookup(tool, deps);
    await Promise.all([run2, run3]);

    // Intent: exactly 1 alert on the crossing (40 -> 95), not a second alert for staying critical (96)
    expect(raised.map((a) => a.map((x) => `${x.tone}:${x.text}`))).toEqual([["critical:95"]]);
  });

  it("F5b: deleting a tool while lookup record() is awaiting IDB must not write points back or alert for the deleted tool", async () => {
    const tool: Tool = {
      ...newTool("CPU Dash"),
      id: "t-f5b",
      calls: [{ ...newCall("r1", "Stats"), id: "c1" }],
      blocks: [newBlock("number", 0, { id: "b1", callId: "c1", title: "CPU", fields: [{ path: "$.cpu", label: "CPU", format: "number", track: true, alert: true, rules: [critical("90")] }] })],
    };
    const store = makeMemorySink(50);
    const onAlerts = vi.fn();
    const record = metricsRecorder(store.sink, onAlerts, () => {});
    const values = [40, 95];
    let i = 0;
    const send: SendFn = async (req: PreparedRequest) => {
      const body = JSON.stringify({ cpu: values[i++] });
      return { request: req, sentAt: new Date().toISOString(), ok: true, response: { status: 200, statusText: "OK", headers: [], body, sizeBytes: body.length, durationMs: 1 } } satisfies SendOutcome;
    };
    const deps: LookupDeps = { findRequest, envVars: {}, send, scripts: inlineScriptRunner, save: async () => true, record };
    const registry = new SessionRegistry();
    const session = registry.get(tool.id);

    await session.lookup(tool, deps);
    await new Promise((r) => setTimeout(r, 10));

    // Start lookup 2 (cpu = 95); HTTP finishes immediately, running becomes false while record() is awaiting latest()
    const run2 = session.lookup(tool, deps);
    await new Promise((r) => setTimeout(r, 10));
    expect(session.getState().running).toBe(false);

    // User deletes tool (enabled because state.running is false) and dismisses Undo toast -> drop + deleteMetrics
    registry.drop(tool.id);
    store.deleteTool(tool.id);
    expect(store.points).toHaveLength(0);

    // Wait for in-flight record() to finish
    await run2;

    // Intent: deleted tool has 0 points and raises 0 alerts
    expect({ remainingPoints: store.points.length, alertCalls: onAlerts.mock.calls.length }).toEqual({ remainingPoints: 0, alertCalls: 0 });
  });

  it("F6a: two count fields on the same list (total vs filtered where) must not collide on metricKey or spam alerts on unchanged data", async () => {
    const call = { ...newCall("r1", "Orders"), id: "c1", lists: [{ id: "orders", name: "Orders", path: "$.orders", labelPath: "id", choose: { kind: "none" as const } }] };
    const block: ToolBlock = newBlock("fields", 0, {
      id: "b1",
      callId: "c1",
      fields: [
        { path: "$", label: "Total orders", format: "number", list: { listId: "orders", item: { kind: "count" } }, track: true, alert: true, rules: [critical("5")] },
        { path: "$", label: "Failed orders", format: "number", list: { listId: "orders", item: { kind: "count", where: { field: "status", op: "eq", value: { fixed: "failed" } } } }, track: true },
      ],
    });
    const tool: Tool = { ...newTool("Orders"), id: "t-f6a", calls: [call], blocks: [block] };
    const body = { orders: Array.from({ length: 10 }, (_, idx) => ({ id: `o${idx}`, status: idx === 0 ? "failed" : "ok" })) };
    const res = { c1: okResult("c1", body) };

    const samples = collectSamples(tool, res);
    const store = makeMemorySink();
    const a1 = await recordRun(store.sink, tool, res, 1000, 1000);
    const a2 = await recordRun(store.sink, tool, res, 2000, 2000);
    const a3 = await recordRun(store.sink, tool, res, 3000, 3000);

    expect({
      uniqueKeys: new Set(samples.map((s) => s.metricKey)).size,
      storedValues: store.points.map((p) => p.value),
      alertsPerIdenticalRun: [a1.length, a2.length, a3.length],
    }).toEqual({
      uniqueKeys: 2,
      storedValues: [10, 1, 10, 1, 10, 1],
      alertsPerIdenticalRun: [0, 0, 0],
    });
  });

  it("F6b: tableSamples duplicate-label disambiguation must not collide with existing label#index or spam alerts", async () => {
    const call = { ...newCall("r1", "Hosts"), id: "c1", lists: [{ id: "hosts", name: "Hosts", path: "$.hosts", labelPath: "name", choose: { kind: "none" as const } }] };
    const block: ToolBlock = newBlock("table", 0, {
      id: "b1",
      callId: "c1",
      listId: "hosts",
      fields: [{ path: "cpu", label: "CPU", format: "number", track: true, alert: true, rules: [critical("90")] }],
    });
    const tool: Tool = { ...newTool("Hosts"), id: "t-f6b", calls: [call], blocks: [block] };
    const res = { c1: okResult("c1", { hosts: [{ name: "web#2", cpu: 95 }, { name: "web", cpu: 50 }, { name: "web", cpu: 10 }] }) };

    const store = makeMemorySink();
    const a1 = await recordRun(store.sink, tool, res, 1000, 1000);
    const a2 = await recordRun(store.sink, tool, res, 2000, 2000);
    const a3 = await recordRun(store.sink, tool, res, 3000, 3000);

    // Intent: 3 distinct rows produce 3 distinct metricKeys and 0 alerts across identical runs (first reading never alerts; staying critical never re-alerts)
    expect({
      uniqueKeys: new Set(collectSamples(tool, res).map((s) => s.metricKey)).size,
      alertsPerIdenticalRun: [a1.length, a2.length, a3.length],
    }).toEqual({ uniqueKeys: 3, alertsPerIdenticalRun: [0, 0, 0] });
  });

  it("F6c: tableSamples duplicate-label key must not shift when an earlier duplicate row temporarily returns null", async () => {
    const call = { ...newCall("r1", "Hosts"), id: "c1", lists: [{ id: "hosts", name: "Hosts", path: "$.hosts", labelPath: "name", choose: { kind: "none" as const } }] };
    const block: ToolBlock = newBlock("table", 0, {
      id: "b1",
      callId: "c1",
      listId: "hosts",
      fields: [{ path: "cpu", label: "CPU", format: "number", track: true, alert: true, rules: [critical("90")] }],
    });
    const tool: Tool = { ...newTool("Hosts"), id: "t-f6c", calls: [call], blocks: [block] };
    const store = makeMemorySink();

    // Row 0 temporarily null; Row 1 is steady at 95 (Critical) across all three runs
    const r1 = await recordRun(store.sink, tool, { c1: okResult("c1", { hosts: [{ name: "web", cpu: null }, { name: "web", cpu: 95 }] }) }, 1000, 1000);
    const r2 = await recordRun(store.sink, tool, { c1: okResult("c1", { hosts: [{ name: "web", cpu: 10 }, { name: "web", cpu: 95 }] }) }, 2000, 2000);
    const r3 = await recordRun(store.sink, tool, { c1: okResult("c1", { hosts: [{ name: "web", cpu: null }, { name: "web", cpu: 95 }] }) }, 3000, 3000);

    // Row 1 was 95 on every single run and never crossed from normal -> critical
    expect([r1.length, r2.length, r3.length]).toEqual([0, 0, 0]);
  });

  it("F7: switching a tracked field to Date via ConnectDialog (updateField) + Save (tidyTool) must clear track/alert and keep export at version 1", () => {
    const baseField: BlockField = { path: "$.ts", label: "Timestamp", format: "number" };
    let block: ToolBlock = newBlock("number", 0, { id: "b1", callId: "c1", title: "Timestamp", fields: [baseField] });
    // User turns on Keep history + Alert in BlockEdit popover
    block = setFieldHistory(block, 0, { track: true, alert: true });
    // User switches Format to Date in ConnectDialog -> Labels (ConnectDialog.tsx:1111 uses updateField)
    block = updateField(block, 0, { format: "date" });
    // User clicks Save (ToolsApp.tsx:215 uses tidyTool)
    const saved = tidyTool({ ...newTool("Dates"), id: "t-f7", calls: [{ ...newCall("r1", "Stats"), id: "c1" }], blocks: [block] }, findRequest);
    const exported = JSON.parse(toToolsFile([saved], [])) as { version: number; tools: Tool[] };

    expect({
      field: saved.blocks[0].fields[0],
      exportedVersion: exported.version,
    }).toEqual({
      field: { path: "$.ts", label: "Timestamp", format: "date" },
      exportedVersion: 1,
    });
  });
});
