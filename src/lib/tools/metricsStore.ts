import { getActiveEnvironmentId } from "../activeEnvironment";
import { loadEnvironments } from "../environments";
import { openDatabase } from "../idb";
import { libraryStore } from "../library/libraryStore";
import { done, result } from "../testing/testRunStore";
import { resolveToolEnvironment } from "./environment";
import { evictedSeries, expiredPoints, MAX_METRIC_AGE_MS, selectSeries, withEnvironment, type MetricsSink, type SeriesRange } from "./metrics";
import type { MetricPoint } from "./types";

/**
 * The readings of tracked values (see metrics.ts), in a database of their own so no existing database needs a new version.
 * One store holds every reading, keyed by tool, value and time, with an index on time so that what is too old can be found in every
 * tool at once. A write is one transaction: it reads what was stored before, stores the readings and removes what is too old, too many
 * for a value and too many values for the tool, so the store never grows past its limits (see MetricsSink.append).
 */

export const METRICS_DB = "rest-runner-tool-metrics";
/** 2: every key names the environment it was read from. */
export const METRICS_DB_VERSION = 2;
const POINTS = "points";
const BY_AT = "by-at";

/** Each tool's environment now, by tool id. A tool on "No environment" is left out: its keys already say so. */
function toolEnvironments(): Map<string, string> {
  const environments = loadEnvironments();
  const app = getActiveEnvironmentId();
  return new Map(
    libraryStore.get().tools.flatMap((tool): [string, string][] => {
      const on = resolveToolEnvironment(tool, environments, app);
      const id = on.usable ? on.environment?.id : on.environmentId;
      return id ? [[tool.id, id]] : [];
    }),
  );
}

/** Move legacy readings in the IndexedDB version transaction. Merge collisions, keeping one reading per timestamp. */
function nameEnvironments(store: IDBObjectStore, environments: ReadonlyMap<string, string>) {
  if (environments.size === 0) return;
  // Build the time index once after moving the points instead of updating it for every old and new key.
  store.deleteIndex(BY_AT);
  let remaining = environments.size;
  for (const [toolId, environmentId] of environments) {
    const request = store.getAll(ofTool(toolId)) as IDBRequest<MetricPoint[]>;
    request.onsuccess = () => {
      const keys = new Map<string, string>();
      for (const point of request.result) {
        let metricKey = keys.get(point.metricKey);
        if (metricKey === undefined) {
          metricKey = withEnvironment(point.metricKey, environmentId);
          keys.set(point.metricKey, metricKey);
          if (metricKey !== point.metricKey) store.delete(ofMetric(toolId, point.metricKey));
        }
        if (metricKey === point.metricKey) continue;
        store.put({ ...point, metricKey });
      }
      if (--remaining === 0) store.createIndex(BY_AT, "at");
    };
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openMetricsDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    const environments = toolEnvironments();
    dbPromise = openDatabase(
      indexedDB,
      METRICS_DB,
      METRICS_DB_VERSION,
      (db, tx) => {
        if (db.objectStoreNames.contains(POINTS)) return nameEnvironments(tx.objectStore(POINTS), environments);
        const store = db.createObjectStore(POINTS, { keyPath: ["toolId", "metricKey", "at"] });
        store.createIndex(BY_AT, "at");
      },
      () => {
        dbPromise = null;
      },
      null,
    ).catch((e) => {
      dbPromise = null;
      throw e;
    });
  }
  return dbPromise;
}

// A key is [toolId, metricKey, at]; an array sorts before every longer array it starts, and an array sorts after every text, so these two ranges hold
// every reading of one value, and every reading of one tool.
const ofMetric = (toolId: string, metricKey: string) => IDBKeyRange.bound([toolId, metricKey], [toolId, metricKey, Infinity]);
const ofTool = (toolId: string) => IDBKeyRange.bound([toolId], [toolId, []]);

/** Every stored reading of one value, oldest first. */
async function readPoints(toolId: string, metricKey: string): Promise<MetricPoint[]> {
  const db = await openMetricsDb();
  return result(db.transaction(POINTS).objectStore(POINTS).getAll(ofMetric(toolId, metricKey)) as IDBRequest<MetricPoint[]>);
}

/** The newest reading of one value. */
async function newestPoint(store: IDBObjectStore, toolId: string, metricKey: string): Promise<MetricPoint | undefined> {
  const cursor = await result(store.openCursor(ofMetric(toolId, metricKey), "prev"));
  return cursor?.value as MetricPoint | undefined;
}

/** Calls `visit` with each key a cursor finds, and with what it returns as where to go next (nothing: the next key). */
function walk<K extends IDBValidKey>(request: IDBRequest<IDBCursor | null>, visit: (cursor: IDBCursor & { key: K }) => IDBValidKey | void): Promise<void> {
  return new Promise((resolve, reject) => {
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve();
      const next = visit(cursor as IDBCursor & { key: K });
      if (next === undefined) cursor.continue();
      else cursor.continue(next);
    };
  });
}

/** Removes every reading older than 90 days, of every tool. */
function dropExpired(store: IDBObjectStore, now: number): Promise<void> {
  const old = store.index(BY_AT).openKeyCursor(IDBKeyRange.upperBound(now - MAX_METRIC_AGE_MS, true));
  return walk(old, (cursor) => void store.delete(cursor.primaryKey));
}

/** The time of the newest reading of every value of a tool. Walks the tool's keys from the end, jumping past the rest of a value once it has its newest. */
async function newestPerSeries(store: IDBObjectStore, toolId: string): Promise<Map<string, number>> {
  const newest = new Map<string, number>();
  await walk<[string, string, number]>(store.openKeyCursor(ofTool(toolId), "prev"), (cursor) => {
    const [, metricKey, at] = cursor.key;
    newest.set(metricKey, at);
    return [toolId, metricKey];
  });
  return newest;
}

/** The real place readings are kept. */
export const metricsSink: MetricsSink = {
  async newest(toolId, metricKey) {
    const db = await openMetricsDb();
    return newestPoint(db.transaction(POINTS).objectStore(POINTS), toolId, metricKey);
  },

  async append(points, now) {
    const before = new Map<string, MetricPoint>();
    if (points.length === 0) return before;
    const db = await openMetricsDb();
    const tx = db.transaction(POINTS, "readwrite");
    const store = tx.objectStore(POINTS);
    const finished = done(tx);
    // Without a handler, a transaction that fails after we stopped awaiting it would be reported as unhandled.
    finished.catch(() => {});
    try {
      // The points of one run: one tool, each value once. A reading with the same key is replaced, so a run written twice is stored once.
      const toolId = points[0].toolId;
      const keys = [...new Set(points.map((p) => p.metricKey))];
      (await Promise.all(keys.map((key) => newestPoint(store, toolId, key)))).forEach((newest, i) => newest && before.set(keys[i], newest));
      for (const p of points) store.put(p);
      const stored = await Promise.all(keys.map((key) => result(store.getAll(ofMetric(toolId, key)) as IDBRequest<MetricPoint[]>)));
      for (const old of stored.flatMap((all) => expiredPoints(all, now))) store.delete([old.toolId, old.metricKey, old.at]);
      await dropExpired(store, now);
      for (const key of evictedSeries(await newestPerSeries(store, toolId), new Set(keys))) store.delete(ofMetric(toolId, key));
    } catch (e) {
      try {
        tx.abort();
      } catch {
        // The transaction had already ended.
      }
      throw e;
    }
    await finished;
    return before;
  },

  async removeOrphans(live) {
    const db = await openMetricsDb();
    const tx = db.transaction(POINTS, "readwrite");
    const store = tx.objectStore(POINTS);
    const orphans: string[] = [];
    // One key per tool: [toolId, []] sorts after every reading of that tool and before the next tool's.
    await walk<[string, string, number]>(store.openKeyCursor(), (cursor) => {
      const [toolId] = cursor.key;
      if (!live.has(toolId)) orphans.push(toolId);
      return [toolId, []];
    });
    for (const toolId of orphans) store.delete(ofTool(toolId));
    await done(tx);
  },
};

/** Removes every reading of a tool (the tool was deleted). Nothing there is not an error, so it is safe to run again. */
export async function deleteMetrics(toolId: string): Promise<void> {
  const db = await openMetricsDb();
  const tx = db.transaction(POINTS, "readwrite");
  tx.objectStore(POINTS).delete(ofTool(toolId));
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
