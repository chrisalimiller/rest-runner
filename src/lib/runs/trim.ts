import { done, result } from "../idb";
import type { StoredRun } from "./record";

/** The run database, and which saved runs leave it: after 30 days, or the oldest above about 1 GB. Pinned and running ones stay. */

export const RUNS_DB = "rest-runner-runs";
export const RUNS_DB_VERSION = 2;
export const RUNS = "runs";
export const PIECES = "pieces";
export const LISTINGS = "listings";
export const PENDING_DELETES = "pending-deletes";
export const ALL_STORES = [RUNS, PIECES, LISTINGS];
/** One number under MASK_VERSION: it goes up with every added or changed secret, and says nothing about them. */
export const META = "meta";
export const MASK_VERSION = "mask-version";
/** Which rules of masking the saved runs have been brought up to. */
export const MASK_RULES = "mask-rules";

/** `[startedAt, id]`: runs of the same moment have an order too, so a page can go on after any of them. */
export const BY_START = "start";
/** `[trimAt, bytes]` and `[pinnedAt, bytes]`: sizes are read from the keys alone. A run without the date is not in the index. */
export const BY_TRIM = "trim";
export const BY_PIN = "pin";
export const BY_STATE = "state";
export const BY_MASK = "mask";
export const BY_LIST = "list";

export function upgradeRuns(db: IDBDatabase, _tx?: IDBTransaction, oldVersion = 0): void {
  if (oldVersion < 1) {
    const runs = db.createObjectStore(RUNS, { keyPath: "id" });
    runs.createIndex(BY_START, ["startedAt", "id"]);
    runs.createIndex(BY_TRIM, ["trimAt", "bytes"]);
    runs.createIndex(BY_PIN, ["pinnedAt", "bytes"]);
    runs.createIndex(BY_STATE, "summary.state.at");
    runs.createIndex(BY_MASK, "maskedAt");
    db.createObjectStore(META);
    db.createObjectStore(PIECES, { keyPath: ["runId", "seq"] }).createIndex(BY_MASK, ["runId", "maskedAt"]);
    db.createObjectStore(LISTINGS, { keyPath: ["runId", "step"] }).createIndex(BY_LIST, "lists", { multiEntry: true });
  }
  if (oldVersion < 2 && !db.objectStoreNames.contains(PENDING_DELETES)) {
    db.createObjectStore(PENDING_DELETES, { keyPath: "token" });
  }
}

export interface RunLimits {
  ageMs: number;
  bytes: number;
}
export const RUN_LIMITS: RunLimits = { ageMs: 30 * 24 * 60 * 60 * 1000, bytes: 1024 ** 3 };

export interface Candidate {
  id: string;
  trimAt: string;
  bytes: number;
}

/** How many runs go in one transaction, so that others get their turn. */
const DELETE_BATCH = 20;

/** Lets the window draw and answer between two steps of long work. */
export const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function sizes(db: IDBDatabase, index: string): Promise<Candidate[]> {
  return new Promise((resolve, reject) => {
    const found: Candidate[] = [];
    const req = db.transaction(RUNS).objectStore(RUNS).index(index).openKeyCursor();
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return resolve(found);
      const [trimAt, bytes] = cursor.key as [string, number];
      found.push({ id: cursor.primaryKey as string, trimAt, bytes });
      cursor.continue();
    };
  });
}

/** Every run that may be removed, oldest first. */
export const removable = (db: IDBDatabase) => sizes(db, BY_TRIM);
export const pinned = (db: IDBDatabase) => sizes(db, BY_PIN);

/** The oldest runs to remove: all past the age, then as many as it takes to fit. `runs` is oldest first. */
export function overLimits(runs: readonly Candidate[], now: number, limits: RunLimits): Candidate[] {
  const oldest = new Date(now - limits.ageMs).toISOString();
  let total = runs.reduce((sum, r) => sum + r.bytes, 0);
  const out: Candidate[] = [];
  for (const run of runs) {
    if (run.trimAt >= oldest && total <= limits.bytes) break;
    out.push(run);
    total -= run.bytes;
  }
  return out;
}

export function deleteRunIn(tx: IDBTransaction, id: string): void {
  // An array sorts after every number, so this is every key of the run.
  const all = IDBKeyRange.bound([id], [id, []]);
  tx.objectStore(PIECES).delete(all);
  tx.objectStore(LISTINGS).delete(all);
  tx.objectStore(RUNS).delete(id);
}

/** Removes the candidates that are still as they were picked, in the caller's transaction. One that was pinned or changed since stays. */
export async function removeCandidates(tx: IDBTransaction, candidates: readonly Candidate[]): Promise<string[]> {
  const removed: string[] = [];
  await Promise.all(
    candidates.map(async (c) => {
      const now = await result(tx.objectStore(RUNS).get(c.id) as IDBRequest<StoredRun | undefined>);
      if (now?.trimAt === c.trimAt && now.bytes === c.bytes && now.summary.state.at !== "running") {
        deleteRunIn(tx, c.id);
        removed.push(c.id);
      }
    }),
  );
  return removed;
}

export async function removeInBatches(db: IDBDatabase, candidates: readonly Candidate[]): Promise<string[]> {
  const removed: string[] = [];
  for (let i = 0; i < candidates.length; i += DELETE_BATCH) {
    const tx = db.transaction(ALL_STORES, "readwrite");
    const committed = done(tx);
    const [batch] = await Promise.all([removeCandidates(tx, candidates.slice(i, i + DELETE_BATCH)), committed]);
    removed.push(...batch);
    await pause();
  }
  return removed;
}
