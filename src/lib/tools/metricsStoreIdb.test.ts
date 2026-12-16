// The real metricsStore on an in-memory IndexedDB: `npm i --no-save fake-indexeddb@6.2.9` (it is not a project dependency); the suite skips without it.
import { describe, expect, it } from "vitest";
import { installFakeIndexedDb } from "./fakeIndexedDbHelper";
import { MAX_METRIC_AGE_MS, MAX_POINTS_PER_METRIC, MIN_SERIES_KEPT } from "./metrics";
import { deleteMetrics, METRICS_DB, metricsSink, seriesFor } from "./metricsStore";
import type { MetricPoint } from "./types";

const hasIdb = await installFakeIndexedDb();
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 14, 12);

const point = (toolId: string, metricKey: string, at: number, value = at): MetricPoint => ({ toolId, metricKey, at, value });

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
const ofTool = async (toolId: string) => (await allPoints()).filter((p) => p.toolId === toolId);
const keysOf = (points: MetricPoint[]) => new Set(points.map((p) => p.metricKey));

describe.skipIf(!hasIdb)("writing readings", () => {
  it("gives back what was stored before for each value, and nothing for a value with no readings", async () => {
    await metricsSink.append([point("w1", "a", NOW - 2000, 1), point("w1", "a", NOW - 1000, 2)], NOW);
    const before = await metricsSink.append([point("w1", "a", NOW, 3), point("w1", "b", NOW, 9)], NOW);
    expect([...before.keys()]).toEqual(["a"]);
    expect(before.get("a")?.value).toBe(2);
    expect((await seriesFor("w1", "a")).map((p) => p.value)).toEqual([1, 2, 3]);
  });

  it("writes made at once see each other in turn: the second one's earlier reading is the first one's", async () => {
    await metricsSink.append([point("w2", "k", NOW - 5000, 10)], NOW);
    const [a, b] = await Promise.all([metricsSink.append([point("w2", "k", NOW - 2000, 95)], NOW), metricsSink.append([point("w2", "k", NOW - 1000, 96)], NOW)]);
    expect(a.get("k")?.value).toBe(10);
    expect(b.get("k")?.value).toBe(95);
  });

  it("writing a run again leaves one reading", async () => {
    await metricsSink.append([point("w3", "k", NOW, 1)], NOW);
    await metricsSink.append([point("w3", "k", NOW, 1)], NOW);
    expect(await seriesFor("w3", "k")).toHaveLength(1);
  });

  it("keeps the newest 1,000 readings of a value", async () => {
    const seed = Array.from({ length: MAX_POINTS_PER_METRIC + 5 }, (_, i) => point("w4", "k", NOW - 100_000 + i));
    await metricsSink.append(seed, NOW);
    const kept = await seriesFor("w4", "k");
    expect(kept).toHaveLength(MAX_POINTS_PER_METRIC);
    expect(kept[0].at).toBe(NOW - 100_000 + 5);
  });
});

describe.skipIf(!hasIdb)("how long readings are kept", () => {
  it("removes a reading older than 90 days of a value that is not written any more, and of another tool", async () => {
    const old = NOW - MAX_METRIC_AGE_MS - DAY;
    await metricsSink.append([point("r1", "gone", old)], old);
    await metricsSink.append([point("r2", "gone", old), point("r2", "fresh", NOW - DAY)], old);
    await metricsSink.append([point("r3", "live", NOW)], NOW);
    expect(await ofTool("r1")).toEqual([]);
    expect((await ofTool("r2")).map((p) => p.metricKey)).toEqual(["fresh"]);
  });

  it("keeps a reading that is exactly 90 days old", async () => {
    await metricsSink.append([point("r4", "k", NOW - MAX_METRIC_AGE_MS)], NOW);
    expect(await ofTool("r4")).toHaveLength(1);
  });

  it("holds no more than MIN_SERIES_KEPT values when the labels change on every run, and keeps the latest run whole", async () => {
    const runs = 20;
    const rows = 50;
    for (let run = 0; run < runs; run++) await metricsSink.append(Array.from({ length: rows }, (_, i) => point("s1", `["b","amount",null,"order-${run * 100 + i}"]`, NOW + run)), NOW + run);
    const stored = await ofTool("s1");
    expect(keysOf(stored).size).toBeLessThanOrEqual(MIN_SERIES_KEPT);
    for (let i = 0; i < rows; i++) expect(keysOf(stored).has(`["b","amount",null,"order-${(runs - 1) * 100 + i}"]`)).toBe(true);
    // The ones kept besides the latest run are the ones written most recently.
    expect(keysOf(stored).has('["b","amount",null,"order-1800"]')).toBe(true);
    expect(keysOf(stored).has('["b","amount",null,"order-0"]')).toBe(false);
  });

  it("does not thrash a tool whose every run writes more values than MIN_SERIES_KEPT", async () => {
    const wide = (run: number) => Array.from({ length: MIN_SERIES_KEPT + 50 }, (_, i) => point("s2", `k${i}`, NOW + run));
    for (let run = 0; run < 3; run++) await metricsSink.append(wide(run), NOW + run);
    const stored = await ofTool("s2");
    expect(keysOf(stored).size).toBe(MIN_SERIES_KEPT + 50);
    expect(stored).toHaveLength((MIN_SERIES_KEPT + 50) * 3);
  });

  it("keeps the values of a tool looked up for many inputs, the ones looked up last", async () => {
    for (let n = 0; n < MIN_SERIES_KEPT + 10; n++) await metricsSink.append([point("s3", `["b","balance",null,null,null,"subscriber-${n}"]`, NOW + n)], NOW + n);
    const stored = keysOf(await ofTool("s3"));
    expect(stored.size).toBe(MIN_SERIES_KEPT);
    expect(stored.has(`["b","balance",null,null,null,"subscriber-${MIN_SERIES_KEPT + 9}"]`)).toBe(true);
    expect(stored.has('["b","balance",null,null,null,"subscriber-0"]')).toBe(false);
  });

  it("does not touch another tool's values", async () => {
    await metricsSink.append([point("s4", "k", NOW)], NOW);
    for (let run = 0; run < 5; run++) await metricsSink.append(Array.from({ length: 50 }, (_, i) => point("s5", `r${run}-${i}`, NOW + run)), NOW + run);
    expect(await ofTool("s4")).toHaveLength(1);
  });
});

describe.skipIf(!hasIdb)("readings of a tool that is gone", () => {
  it("removeOrphans removes every tool that is not live and keeps the others, ids that start alike included", async () => {
    for (const id of ["o-a", "o-ab", "o-b", "o-"]) await metricsSink.append([point(id, "k", NOW)], NOW);
    await metricsSink.removeOrphans(new Set(["o-ab", "o-"]));
    expect((await ofTool("o-a")).length + (await ofTool("o-b")).length).toBe(0);
    expect(await ofTool("o-ab")).toHaveLength(1);
    expect(await ofTool("o-")).toHaveLength(1);
  });

  it("is safe to run again", async () => {
    await metricsSink.append([point("o2", "k", NOW)], NOW);
    await metricsSink.removeOrphans(new Set(["o2"]));
    await metricsSink.removeOrphans(new Set(["o2"]));
    expect(await ofTool("o2")).toHaveLength(1);
  });

  it("deleteMetrics removes one tool only, and again is not an error", async () => {
    await metricsSink.append([point("d1", "k", NOW)], NOW);
    await metricsSink.append([point("d2", "k", NOW)], NOW);
    await deleteMetrics("d1");
    await deleteMetrics("d1");
    expect(await ofTool("d1")).toEqual([]);
    expect(await ofTool("d2")).toHaveLength(1);
  });
});
