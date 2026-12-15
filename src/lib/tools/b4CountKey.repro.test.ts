import { describe, expect, it } from "vitest";
import { collectSamples, recordRun, type MetricsSink } from "./metrics";
import { newBlock, newCall, newTool } from "./tools";
import type { BlockField, CallResult, MetricPoint, Tool } from "./types";

/**
 * B4 interrogate repro: two "how many where ..." fields of one list in one Fields block.
 * The builder always gives a count field the path "$" (listBuilder.ts setListShow), so the two fields differ only in `where`.
 */
function done(callId: string, body: unknown): CallResult {
  const text = JSON.stringify(body);
  return { callId, name: callId, state: "done", status: 200, durationMs: 5, response: { status: 200, statusText: "", headers: [], body: text, sizeBytes: text.length, durationMs: 5 } };
}

const countWhere = (label: string, status: string): BlockField => ({
  path: "$",
  label,
  format: "text",
  track: true,
  list: { listId: "l1", item: { kind: "count", where: { field: "$.status", op: "eq", value: { fixed: status } } } },
});

function tool(): Tool {
  const call = { ...newCall("r", "Orders"), id: "c1", lists: [{ id: "l1", name: "Orders", path: "$.orders", labelPath: "id", choose: { kind: "none" as const } }] };
  const block = newBlock("fields", 0, { id: "b1", callId: "c1", fields: [countWhere("Failed", "failed"), countWhere("Open", "open")] });
  return { ...newTool("Orders"), id: "tool", calls: [call], blocks: [block] };
}

const body = { orders: [{ id: 1, status: "failed" }, { id: 2, status: "open" }, { id: 3, status: "open" }, { id: 4, status: "open" }] };

/** Stores points by their IndexedDB key [toolId, metricKey, at], as metricsStore's `put` does. */
function keyedSink(): MetricsSink & { rows: Map<string, MetricPoint> } {
  const rows = new Map<string, MetricPoint>();
  return {
    rows,
    append: async (points) => {
      for (const p of points) rows.set(JSON.stringify([p.toolId, p.metricKey, p.at]), p);
      return new Map();
    },
    removeOrphans: async () => {},
  };
}

describe("B4 repro: two count-where fields", () => {
  it("each field is its own value with its own key", async () => {
    const samples = collectSamples(tool(), { c1: done("c1", body) });
    console.log("samples:", JSON.stringify(samples.map((s) => ({ name: s.name, key: s.metricKey, value: s.value }))));
    const sink = keyedSink();
    await recordRun(sink, tool(), { c1: done("c1", body) }, 1_000);
    console.log("stored rows:", JSON.stringify([...sink.rows.values()]));
    expect(new Set(samples.map((s) => s.metricKey)).size).toBe(2);
    expect(sink.rows.size).toBe(2);
  });
});
