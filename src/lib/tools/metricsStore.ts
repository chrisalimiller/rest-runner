import { openDatabase } from "../idb";
import { done, result } from "../testing/testRunStore";
import { expiredPoints, selectSeries, type MetricsSink, type SeriesRange } from "./metrics";
import type { MetricPoint } from "./types";

/**
 * The readings of tracked values (see metrics.ts), in a database of their own so no existing database needs a new version.
 * One store holds every reading, keyed by tool, value and time, with an index on tool and value to read one value's series.
 * Writing also removes what is too old or too many (expiredPoints), so the store never grows past its limits.
 */

export const METRICS_DB = "rest-runner-tool-metrics";
export const METRICS_DB_VERSION = 1;
const POINTS = "points";
const BY_METRIC = "by-metric";

let dbPromise: Promise<IDBDatabase> | null = null;

function openMetricsDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = openDatabase(
      indexedDB,
      METRICS_DB,
      METRICS_DB_VERSION,
      (db) => {
        if (db.objectStoreNames.contains(POINTS)) return;
        const store = db.createObjectStore(POINTS, { keyPath: ["toolId", "metricKey", "at"] });
        store.createIndex(BY_METRIC, ["toolId", "metricKey"]);
      },
      () => {
        dbPromise = null;
      },
    ).catch((e) => {
      dbPromise = null;
      throw e;
    });
  }
  return dbPromise;
}

const ofMetric = (toolId: string, metricKey: string) => IDBKeyRange.only([toolId, metricKey]);

/** Every stored reading of one value, in no particular order. */
async function readPoints(toolId: string, metricKey: string): Promise<MetricPoint[]> {
  const db = await openMetricsDb();
  return result(db.transaction(POINTS).objectStore(POINTS).index(BY_METRIC).getAll(ofMetric(toolId, metricKey)) as IDBRequest<MetricPoint[]>);
}

/** The newest reading of one value. Readings of one value sit in the index in time order, so the last one is it. */
async function newestPoint(index: IDBIndex, toolId: string, metricKey: string): Promise<MetricPoint | undefined> {
  const cursor = await result(index.openCursor(ofMetric(toolId, metricKey), "prev"));
  return cursor?.value as MetricPoint | undefined;
}

/** The real place readings are kept. */
export const metricsSink: MetricsSink = {
  async latest(toolId, keys) {
    const db = await openMetricsDb();
    const index = db.transaction(POINTS).objectStore(POINTS).index(BY_METRIC);
    const newest = await Promise.all(keys.map((k) => newestPoint(index, toolId, k)));
    return new Map(newest.flatMap((p, i) => (p ? [[keys[i], p] as const] : [])));
  },

  async append(points, now) {
    if (points.length === 0) return;
    const db = await openMetricsDb();
    // One transaction: the readings go in, then each touched value is read back and trimmed. A reading with the same key is replaced, so a run written twice is stored once.
    const tx = db.transaction(POINTS, "readwrite");
    const store = tx.objectStore(POINTS);
    for (const p of points) store.put(p);
    for (const [toolId, metricKey] of new Map(points.map((p) => [JSON.stringify([p.toolId, p.metricKey]), [p.toolId, p.metricKey] as const])).values()) {
      const all = store.index(BY_METRIC).getAll(ofMetric(toolId, metricKey));
      all.onsuccess = () => {
        for (const old of expiredPoints(all.result as MetricPoint[], now)) store.delete([old.toolId, old.metricKey, old.at]);
      };
    }
    await done(tx);
  },
};

/** Removes every reading of a tool (the tool was deleted). Nothing there is not an error, so it is safe to run again. */
export async function deleteMetrics(toolId: string): Promise<void> {
  const db = await openMetricsDb();
  const tx = db.transaction(POINTS, "readwrite");
  // [toolId] sorts before every key that starts with it, and [toolId, []] after every one whose second part is text.
  tx.objectStore(POINTS).delete(IDBKeyRange.bound([toolId], [toolId, []]));
  await done(tx);
}

/**
 * The readings of one value in a range, oldest first (see SeriesRange). This is what a chart reads. Where the readings come from is
 * `read`, so a test passes its own. A database that cannot be read gives an empty series: a chart without history is not an error.
 */
export async function seriesFor(toolId: string, metricKey: string, range: SeriesRange = {}, read: (toolId: string, metricKey: string) => Promise<MetricPoint[]> = readPoints): Promise<MetricPoint[]> {
  try {
    return selectSeries(await read(toolId, metricKey), range);
  } catch {
    return [];
  }
}

// ---- telling blocks that there is something new to read ----

const listeners = new Set<(toolId: string) => void>();

/** Calls `listener` with the id of a tool whenever a run stored readings for it. Returns the way to stop. */
export function subscribeMetrics(listener: (toolId: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function notifyMetrics(toolId: string): void {
  listeners.forEach((l) => l(toolId));
}
