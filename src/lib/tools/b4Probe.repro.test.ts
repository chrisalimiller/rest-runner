// @vitest-environment node
// Needs `npm i --no-save fake-indexeddb@6.2.9`; skips without it.
import { expect, it } from "vitest";
import { installFakeIndexedDb } from "./fakeIndexedDbHelper";
import { metricsSink, deleteMetrics, seriesFor } from "./metricsStore";
import { MAX_POINTS_PER_METRIC } from "./metrics";

const hasIdb = await installFakeIndexedDb();

it.skipIf(!hasIdb)("deleteMetrics only removes its own tool, for awkward ids; concurrent appends keep exactly the newest 1000", async () => {
  const ids = ["A", "AB", "A\u0000", "A ", "", "a", "[A]", "A,k"];
  const now = Date.now();
  for (const id of ids) await metricsSink.append([{ toolId: id, metricKey: "k", at: now, value: 1 }, { toolId: id, metricKey: "[\"x\"]", at: now, value: 1 }], now);
  await deleteMetrics("A");
  const left: string[] = [];
  for (const id of ids) if ((await seriesFor(id, "k")).length) left.push(id);
  expect(left.sort()).toEqual(ids.filter((i) => i !== "A").sort());
  expect(await seriesFor("A", "[\"x\"]")).toEqual([]);
  // two windows write 600 each at interleaved times at once
  const mk = (off: number) => Array.from({ length: 600 }, (_, i) => ({ toolId: "C", metricKey: "k", at: now - 100000 + i * 2 + off, value: i }));
  await Promise.all([metricsSink.append(mk(0), now), metricsSink.append(mk(1), now)]);
  const s = await seriesFor("C", "k");
  expect(s.length).toBe(MAX_POINTS_PER_METRIC);
  expect(s[s.length - 1].at).toBe(now - 100000 + 599 * 2 + 1);
});
