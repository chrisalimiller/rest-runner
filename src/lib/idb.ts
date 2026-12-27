/** How long to wait for the database before giving up, so a run never hangs on "Running". */
export const DB_TIMEOUT_MS = 5000;

const blocked = (what: string) => `another REST Runner window is holding ${what} open. Close it and try again.`;
const slow = (what: string) => `${what} did not open in time. If another REST Runner window is open, close it and try again.`;

/**
 * Opens an IndexedDB database and closes the connection when another window requests a version change.
 * A blocked open rejects immediately and a slow open times out unless the caller passes null to wait for either.
 */
export function openDatabase(
  indexedDb: IDBFactory,
  name: string,
  version: number,
  /** `tx` is the upgrade's own transaction, so an upgrade can reach stores that already exist (to add an index, say). */
  upgrade: (db: IDBDatabase, tx: IDBTransaction, oldVersion: number) => void,
  onClosed: () => void,
  timeoutMs: number | null = DB_TIMEOUT_MS,
  /** What the database holds, for its messages. */
  what = "the run history",
): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    let gaveUp = false;
    const fail = (error: Error) => {
      if (gaveUp) return;
      gaveUp = true;
      clearTimeout(timer);
      reject(error);
    };
    const timer = timeoutMs === null ? undefined : setTimeout(() => fail(new Error(slow(what))), timeoutMs);
    const req = indexedDb.open(name, version);
    req.onupgradeneeded = (e) => upgrade(req.result, req.transaction!, e.oldVersion);
    if (timeoutMs !== null) req.onblocked = () => fail(new Error(blocked(what)));
    req.onsuccess = () => {
      const db = req.result;
      // Opened after we stopped waiting: let it go so it blocks nobody.
      if (gaveUp) return db.close();
      clearTimeout(timer);
      db.onversionchange = () => {
        db.close();
        onClosed();
      };
      resolve(db);
    };
    req.onerror = () => fail(req.error ?? new Error(`${what} could not be opened.`));
  });
}

/** Resolves once the transaction is committed. An error ends in an abort, and only then is the reason known. */
export function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("the write was stopped."));
  });
}

export function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Does all of `work` in one transaction, or none of it. When the database refused a request, the transaction has the reason. */
export async function allOrNothing(tx: IDBTransaction, work: () => Promise<void>): Promise<void> {
  const committed = done(tx);
  const guarded = work().catch(async (e) => {
    if (!tx.error) tx.abort();
    await committed.catch(() => {});
    throw tx.error ?? e;
  });
  await Promise.all([guarded, committed.catch(() => guarded.then(() => committed))]);
}

export const isFull = (e: unknown) => e instanceof Error && e.name === "QuotaExceededError";
