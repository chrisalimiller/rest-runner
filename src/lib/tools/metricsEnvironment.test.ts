import { describe, expect, it } from "vitest";
import { inputScope, metricKey, newAlerts, recordRun, type MetricAlert } from "./metrics";
import { memoryMetricsSink } from "./metricsTestHelper";
import { sampleTool } from "./sample";
import type { CallResult, Tool } from "./types";

const field = { path: "$.balance" };

/** The example tool watching its Balance, critical above 100. */
function watching(): Tool {
  const tool = sampleTool();
  return { ...tool, blocks: tool.blocks.map((b) => (b.id === "b-balance" ? { ...b, fields: b.fields.map((f) => ({ ...f, track: true, alert: true, rules: [{ when: { op: "gt" as const, value: "100" }, tone: "critical" as const }] })) } : b)) };
}
const answer = (balance: number): Record<string, CallResult> => {
  const body = JSON.stringify({ balance });
  return { "c-account": { callId: "c-account", name: "Account", state: "done", response: { status: 200, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: 1 } } };
};

describe("metric keys", () => {
  it("add the environment as a last part, and stay as they were for none", () => {
    expect(metricKey("b", field)).toBe('["b","$.balance"]');
    expect(metricKey("b", field, undefined, null, null)).toBe('["b","$.balance"]');
    expect(metricKey("b", field, undefined, "scope", null)).toBe('["b","$.balance",null,null,null,"scope"]');
    expect(metricKey("b", field, undefined, null, "prod")).toBe('["b","$.balance",null,null,null,null,"prod"]');
    expect(metricKey("b", field, "web", "scope", "prod")).toBe('["b","$.balance",null,"web",null,"scope","prod"]');
  });
});

describe("history and alerts", () => {
  it("never compare a reading with another environment's", async () => {
    const store = memoryMetricsSink();
    const tool = watching();
    const scope = inputScope(tool);
    const run = (value: number, at: number, environment: string) => recordRun(store.sink, tool, answer(value), at, at, scope, environment);
    const raised: MetricAlert[][] = [await run(40, 1000, "staging"), await run(500, 2000, "prod"), await run(40, 3000, "staging"), await run(600, 4000, "prod")];
    // Production's first reading has nothing to compare with, and it was already critical the second time.
    expect(raised).toEqual([[], [], [], []]);
    expect(new Set(store.points.map((p) => p.metricKey)).size).toBe(2);
    expect((await run(700, 5000, "staging")).map((a) => a.tone)).toEqual(["critical"]);
    expect(newAlerts([], new Map(), 0)).toEqual([]);
  });

  it("do not let one environment's many values push another's out", async () => {
    const store = memoryMetricsSink();
    const rows = (environment: string, at: number) => store.sink.append(Array.from({ length: 60 }, (_, i) => ({ toolId: "t", metricKey: metricKey("b", field, `row ${i}`, null, environment), at, value: i })), at);
    await rows("staging", 1000);
    await rows("prod", 2000);
    await rows("local", 3000);
    expect(store.points).toHaveLength(180);
  });
});
