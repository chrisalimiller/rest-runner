import { beforeEach, describe, expect, it } from "vitest";
import { installFakeIndexedDb } from "./fakeIndexedDbHelper";
import { metricsRecorder, type MetricsSink } from "./metrics";
import { metricsSink } from "./metricsStore";
import type { CallResult, Tool } from "./types";

await installFakeIndexedDb();

const field = { path: "$.a", label: "a", format: "number", track: true, alert: true, rules: [{ when: { op: "gt", value: "100" }, tone: "critical" }, { when: { op: "gt", value: "80" }, tone: "warning" }] };
const tool = (id: string) =>
  ({
    id, name: "Balances", description: "", inputs: [], calls: [{ id: "c", name: "C", requestId: "r", mappings: {}, write: false }],
    blocks: [{ id: "b", type: "number", title: "Balance", fields: [field], row: 0, callId: "c" }],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
  }) as unknown as Tool;
const answer = (a: number): Record<string, CallResult> => ({ c: { callId: "c", name: "C", state: "done", response: { status: 200, statusText: "", headers: [], body: JSON.stringify({ a }), sizeBytes: 9, durationMs: 1 } } });

const START = Date.now() - 100_000;
let n = 0;
let id = "";
let said: string[] = [];
beforeEach(() => {
  id = `alerts-${++n}`;
  said = [];
});
const recorder = (sink: MetricsSink = metricsSink) => {
  const record = metricsRecorder(sink, (_tool, alerts, environment) => void said.push(`${environment}: ${alerts.map((a) => a.text).join()}`), () => {}, () => new Set([id]));
  return (value: number, at: number, env = "Local") => record(tool(id), answer(value), START + at, null, env, env);
};

describe("an alert whose reading is no longer the newest", () => {
  it("still comes when the newer reading is as bad, which raises no alert of its own", async () => {
    const read = recorder();
    await read(50, 0);
    await Promise.all([read(500, 1000), read(600, 2000)]);
    expect(said).toEqual(["Local: 500"]);
  });

  it("still comes when the newer reading is only a warning, which raises no alert of its own", async () => {
    const read = recorder();
    await read(50, 0);
    await Promise.all([read(500, 1000), read(90, 2000)]);
    expect(said).toEqual(["Local: 500"]);
  });

  it("leaves a warning out when the newer reading is critical, which raises its own", async () => {
    const read = recorder();
    await read(50, 0);
    await Promise.all([read(90, 1000), read(500, 2000)]);
    expect(said).toEqual(["Local: 500"]);
  });

  it("does not come when the newer reading is fine again", async () => {
    const read = recorder();
    await read(50, 0);
    await Promise.all([read(500, 1000), read(40, 2000)]);
    expect(said).toEqual([]);
  });

  it("is not withdrawn by a reading of another environment", async () => {
    const read = recorder();
    await read(50, 0);
    await read(50, 0, "Staging");
    await Promise.all([read(500, 1000), read(40, 2000, "Staging")]);
    expect(said).toEqual(["Local: 500"]);
  });

  it("comes when the newest reading cannot be read", async () => {
    const read = recorder({ ...metricsSink, newest: () => Promise.reject(new Error("closed")) });
    await read(50, 0);
    await read(500, 1000);
    expect(said).toEqual(["Local: 500"]);
  });
});
