import { evictedSeries, expiredPoints, MAX_METRIC_AGE_MS, type MetricsSink } from "./metrics";
import type { MetricPoint } from "./types";

/**
 * A MetricsSink that keeps readings in a list, for tests that need no database. It follows the same rules as metricsSink: one
 * step reads what was stored before and stores the readings, and what is too old, too many for a value or too many values for the tool
 * goes at once. `delayMs` makes a call wait that long before it runs, as a database that is still opening would.
 */
export function memoryMetricsSink(delayMs = 0) {
  const store = {
    points: [] as MetricPoint[],
    appends: 0,
    sink: {
      async append(points, now) {
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
        store.appends++;
        const before = new Map<string, MetricPoint>();
        if (points.length === 0) return before;
        const toolId = points[0].toolId;
        const keys = new Set(points.map((p) => p.metricKey));
        for (const key of keys) {
          const newest = store.points.filter((p) => p.toolId === toolId && p.metricKey === key).sort((a, b) => b.at - a.at)[0];
          if (newest) before.set(key, newest);
        }
        for (const p of points) store.points = [...store.points.filter((x) => !(x.toolId === p.toolId && x.metricKey === p.metricKey && x.at === p.at)), p];
        for (const key of keys) {
          const old = new Set(expiredPoints(store.points.filter((p) => p.toolId === toolId && p.metricKey === key), now));
          store.points = store.points.filter((p) => !old.has(p));
        }
        store.points = store.points.filter((p) => p.at >= now - MAX_METRIC_AGE_MS);
        const newest = new Map<string, number>();
        for (const p of store.points) if (p.toolId === toolId) newest.set(p.metricKey, Math.max(newest.get(p.metricKey) ?? 0, p.at));
        const gone = new Set(evictedSeries(newest, keys));
        store.points = store.points.filter((p) => p.toolId !== toolId || !gone.has(p.metricKey));
        return before;
      },
      async removeOrphans(live) {
        store.points = store.points.filter((p) => live.has(p.toolId));
      },
    } satisfies MetricsSink,
    /** What deleteMetrics does to the real store. */
    deleteTool(toolId: string) {
      store.points = store.points.filter((p) => p.toolId !== toolId);
    },
  };
  return store;
}
