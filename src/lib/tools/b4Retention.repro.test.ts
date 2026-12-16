// B4 interrogate repro against the real metricsStore code on an in-memory IndexedDB.
// Needs `npm i --no-save fake-indexeddb@6.2.9` (not a project dependency; not committed to package.json); skips without it.
import { describe, expect, it } from "vitest";
import { installFakeIndexedDb } from "./fakeIndexedDbHelper";
import { MAX_METRIC_AGE_MS, recordRun } from "./metrics";
import { METRICS_DB, metricsSink } from "./metricsStore";
import { newBlock, newCall, newTool } from "./tools";
import type { BlockField, CallResult, MetricPoint, Tool } from "./types";

const DAY = 24 * 60 * 60 * 1000;
const hasIdb = await installFakeIndexedDb();
const T0 = Date.UTC(2026, 8, 1, 12, 0, 0);

function done(callId: string, body: unknown): CallResult {
  const text = JSON.stringify(body);
  return { callId, name: callId, state: "done", status: 200, durationMs: 5, response: { status: 200, statusText: "", headers: [], body: text, sizeBytes: text.length, durationMs: 5 } };
}

/** Every stored reading, read straight from the database the app uses. */
function allPoints(): Promise<MetricPoint[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(METRICS_DB);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const req = db.transaction("points").objectStore("points").getAll();
      req.onsuccess = () => {
        db.close();
        resolve(req.result as MetricPoint[]);
      };
      req.onerror = () => reject(req.error);
    };
  });
}

/** A dashboard of recent orders: a Table on the list, rows labelled by order id, the Amount column with Keep history. */
function ordersTool(id: string): Tool {
  const call = { ...newCall("r", "Orders"), id: "c1", lists: [{ id: "l1", name: "Orders", path: "$.orders", labelPath: "id", choose: { kind: "none" as const } }] };
  const amount: BlockField = { path: "amount", label: "Amount", format: "number", track: true };
  const block = newBlock("table", 0, { id: "b1", callId: "c1", listId: "l1", title: "Recent orders", fields: [amount] });
  return { ...newTool("Orders"), id, calls: [call], blocks: [block] };
}

/** The 50 newest orders: each run, new orders have arrived, so the ids (row labels) differ from the run before. */
const ordersAt = (run: number) => ({ orders: Array.from({ length: 50 }, (_, i) => ({ id: `ord-${run * 50 + i}`, amount: 10 + i })) });

describe.skipIf(!hasIdb)("B4 repro: retention of readings in the real store", () => {
  it("nothing older than 90 days is kept once the tool writes again", async () => {
    const tool = ordersTool("orders-tool");
    // 20 auto-refreshes on day 0.
    for (let run = 0; run < 20; run++) await recordRun(metricsSink, tool, { c1: done("c1", ordersAt(run)) }, T0 + run * 30_000, T0 + run * 30_000);
    // 100 days later the same tool refreshes again (and retention runs).
    const later = T0 + 100 * DAY;
    await recordRun(metricsSink, tool, { c1: done("c1", ordersAt(1000)) }, later, later);
    const points = (await allPoints()).filter((p) => p.toolId === tool.id);
    const tooOld = points.filter((p) => p.at < later - MAX_METRIC_AGE_MS);
    const keys = new Set(points.map((p) => p.metricKey));
    console.log(`points for tool: ${points.length}, distinct metric keys: ${keys.size}, older than 90 days: ${tooOld.length}`);
    expect(tooOld.length).toBe(0);
  });

  it("a value whose Keep history was switched off is still pruned after 90 days", async () => {
    const tool = ordersTool("toggle-tool");
    const number = newBlock("number", 0, { id: "n1", callId: "c1", title: "Total", fields: [{ path: "$.total", label: "", format: "number", track: true }] });
    const withNumber: Tool = { ...tool, blocks: [number] };
    await recordRun(metricsSink, withNumber, { c1: done("c1", { total: 5, orders: [] }) }, T0, T0);
    // Keep history is switched off on Total and switched on for a new Number block; the tool keeps refreshing for 100 days.
    const other = newBlock("number", 0, { id: "n2", callId: "c1", title: "Errors", fields: [{ path: "$.errors", label: "", format: "number", track: true }] });
    const later: Tool = { ...tool, blocks: [{ ...number, fields: [{ ...number.fields[0], track: undefined }] }, other] };
    const now = T0 + 100 * DAY;
    await recordRun(metricsSink, later, { c1: done("c1", { total: 6, errors: 1, orders: [] }) }, now, now);
    const left = (await allPoints()).filter((p) => p.toolId === tool.id && p.at < now - MAX_METRIC_AGE_MS);
    console.log("readings older than 90 days still stored:", JSON.stringify(left));
    expect(left).toEqual([]);
  });

  it("two count-where fields of one list store two readings per run", async () => {
    const countWhere = (label: string, status: string): BlockField => ({ path: "$", label, format: "text", track: true, list: { listId: "l1", item: { kind: "count", where: { field: "$.status", op: "eq", value: { fixed: status } } } } });
    const call = { ...newCall("r", "Orders"), id: "c1", lists: [{ id: "l1", name: "Orders", path: "$.orders", labelPath: "id", choose: { kind: "none" as const } }] };
    const tool: Tool = { ...newTool("Counts"), id: "count-tool", calls: [call], blocks: [newBlock("fields", 0, { id: "b1", callId: "c1", fields: [countWhere("Failed", "failed"), countWhere("Open", "open")] })] };
    const body = { orders: [{ id: 1, status: "failed" }, { id: 2, status: "open" }, { id: 3, status: "open" }, { id: 4, status: "open" }] };
    await recordRun(metricsSink, tool, { c1: done("c1", body) }, T0, T0);
    const stored = (await allPoints()).filter((p) => p.toolId === tool.id);
    console.log("stored:", JSON.stringify(stored));
    expect(stored.map((p) => p.value).sort()).toEqual([1, 3]);
  });
});

describe.skipIf(!hasIdb)("B4 probe (expected to pass): two writes racing the 1,000-point trim", () => {
  it("leaves exactly the newest 1,000 readings of a value", async () => {
    const key = '["race","$.x"]';
    const base = T0 + 200 * DAY;
    const seed = Array.from({ length: 1000 }, (_, i) => ({ toolId: "race", metricKey: key, at: base + i, value: i }));
    await metricsSink.append(seed, base + 1000);
    await Promise.all([
      metricsSink.append([{ toolId: "race", metricKey: key, at: base + 5000, value: 1 }], base + 5000),
      metricsSink.append([{ toolId: "race", metricKey: key, at: base + 6000, value: 2 }], base + 6000),
    ]);
    const mine = (await allPoints()).filter((p) => p.toolId === "race");
    const ats = mine.map((p) => p.at).sort((a, b) => a - b);
    console.log(`race: ${mine.length} readings, oldest at +${ats[0] - base}, newest at +${ats[ats.length - 1] - base}`);
    expect(mine.length).toBe(1000);
    expect(ats[0] - base).toBe(2);
  });
});
