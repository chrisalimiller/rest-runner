import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, SendOutcome } from "../types";
import { blockSamples, changeText, recordRun, selectSeries, SPARKLINE_POINTS, trendOf, type MetricAlert, type MetricsSink, type RecordMetrics } from "./metrics";
import { sampleFindRequest, sampleReply, sampleTool } from "./sample";
import { ToolSession, type LookupDeps } from "./session";
import type { MetricPoint, Tool } from "./types";

/**
 * B4 interrogate repro, driven through ToolSession (the code ToolsApp calls) with the app's own sample tool:
 * "look up a subscriber" with a Number block for the account Balance. Keep history and Alert are on Balance, with a
 * Critical rule "greater than 90".
 */

/** A server where each subscriber has its own account and balance; a url can be made to fail. */
function server(balances: Record<string, number>) {
  const failing = new Set<string>();
  const send: SendFn = async (req: PreparedRequest) => {
    await new Promise((r) => setTimeout(r, 2));
    const base = { request: req, sentAt: new Date().toISOString() };
    if ([...failing].some((f) => req.url.includes(f))) return { ...base, ok: false, error: "connection refused", durationMs: 1 } satisfies SendOutcome;
    let reply = sampleReply(req.url) as Record<string, unknown>;
    const sub = /\/subscribers\/([^/]+)$/.exec(req.url);
    if (sub) reply = { ...reply, id: sub[1], account: { id: `A-${sub[1]}`, planId: "P-5" } };
    const acct = /\/accounts\/A-([^/]+)$/.exec(req.url);
    if (acct) reply = { ...reply, balance: balances[acct[1]] };
    const body = JSON.stringify(reply);
    return { ...base, ok: true, response: { status: 200, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: 1 } } satisfies SendOutcome;
  };
  return { send, failing };
}

function trackedTool(): Tool {
  const tool = sampleTool();
  return {
    ...tool,
    blocks: tool.blocks.map((b) => (b.id === "b-balance" ? { ...b, fields: b.fields.map((f) => ({ ...f, track: true as const, alert: true as const, rules: [{ when: { op: "gt" as const, value: "90" }, tone: "critical" as const }] })) } : b)),
  };
}

function memoryStore() {
  const points: MetricPoint[] = [];
  const alerts: MetricAlert[][] = [];
  const sink: MetricsSink = {
    latest: async (toolId, keys) => new Map(keys.flatMap((k) => { const mine = points.filter((p) => p.toolId === toolId && p.metricKey === k).sort((a, b) => b.at - a.at)[0]; return mine ? [[k, mine] as const] : []; })),
    append: async (more) => void points.push(...more),
  };
  const record: RecordMetrics = async (tool, results, at) => {
    const raised = await recordRun(sink, tool, results, at);
    if (raised.length > 0) alerts.push(raised);
  };
  return { points, alerts, record };
}

const depsOf = (send: SendFn, record: RecordMetrics): LookupDeps => ({ findRequest: sampleFindRequest(), envVars: { baseUrl: "https://api.test" }, send, scripts: inlineScriptRunner, save: async () => true, record });
const tick = () => new Promise((r) => setTimeout(r, 5));

/** What the Number block shows under its value, computed exactly as NumberBody + useMetricSeries do. */
function trendLine(session: ToolSession, tool: Tool, points: readonly MetricPoint[]): string | null {
  const state = session.getState();
  const block = tool.blocks.find((b) => b.id === "b-balance")!;
  const call = tool.calls.find((c) => c.id === block.callId)!;
  const sample = blockSamples(block, call, state.results[call.id])[0];
  if (!sample) return null;
  const before = selectSeries(points.filter((p) => p.metricKey === sample.metricKey), { until: Date.parse(state.startedAt!) - 1, last: SPARKLINE_POINTS - 1 });
  const trend = trendOf(before, sample.value);
  return trend ? `${sample.value}: ${changeText(trend, "number", Date.now())}` : `${sample.value}: (no trend)`;
}

describe("B4 repro: a lookup tool with an input", () => {
  it("looking up two subscribers in turn does not alert again for a balance that never changed", async () => {
    const s = server({ "1001": 40, "2002": 95 });
    const store = memoryStore();
    const session = new ToolSession("t");
    const tool = trackedTool();
    const lines: string[] = [];
    for (const subscriberId of ["1001", "2002", "1001", "2002"]) {
      session.setInput("subscriberId", subscriberId);
      await session.lookup(tool, depsOf(s.send, store.record));
      lines.push(`${subscriberId} -> ${trendLine(session, tool, store.points)}`);
      await tick();
    }
    console.log("block lines:\n" + lines.join("\n"));
    console.log("toasts:", JSON.stringify(store.alerts.map((a) => a.map((x) => `${x.name} is now ${x.tone} (${x.text})`))));
    // Subscriber 2002's balance is 95 both times: one Critical reading that keeps matching.
    expect(store.alerts.length).toBeLessThanOrEqual(1);
  });
});

describe("B4 repro: the trend after a refresh whose call failed", () => {
  it("compares the value on screen with the reading before it, not with itself", async () => {
    const balances = { "1001": 30 };
    const s = server(balances);
    const store = memoryStore();
    const session = new ToolSession("t");
    const tool = trackedTool();
    session.setInput("subscriberId", "1001");
    await session.lookup(tool, depsOf(s.send, store.record));
    await tick();
    balances["1001"] = 40;
    await session.refreshAll(tool, depsOf(s.send, store.record));
    const ok = trendLine(session, tool, store.points);
    await tick();
    s.failing.add("/accounts/A-1001");
    await session.refreshAll(tool, depsOf(s.send, store.record));
    const failed = trendLine(session, tool, store.points);
    console.log(`after a good refresh: ${ok}\nafter a refresh where Account failed (refreshFailed=${JSON.stringify(session.getState().refreshFailed)}): ${failed}`);
    expect(failed).toBe(ok);
  });
});
