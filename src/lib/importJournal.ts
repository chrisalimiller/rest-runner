import { ENVIRONMENTS_KEY } from "./environments";
import { done, openDatabase, result } from "./idb";
import { newId } from "./ids";
import { putBackText, readText } from "./storage";

export const IMPORT_RECOVERY_DB = "rest-runner-import-recovery";
export const IMPORT_RECOVERY_VERSION = 1;
export const IMPORT_RECOVERY_STORE = "journal";
const ACTIVE_KEY = "active";

export type ImportJournalPhase = "pending" | "failed-rollback";
export type ImportJournalOp = "import" | "undo";

export interface ImportJournalEntry {
  id: typeof ACTIVE_KEY;
  txnId: string;
  phase: ImportJournalPhase;
  op: ImportJournalOp;
  createdAt: string;
  reason?: string;
  /** Before-snapshots of participating localStorage keys. Secret values in ENVIRONMENTS_KEY are always blanked. */
  snapshots: Record<string, string | null>;
  /** Keys whose rollback write failed, when known. */
  failedKeys: string[];
  /** Auxiliary effects attempted outside localStorage (sheets, lookups, certificates). Never claimed atomic. */
  auxiliaryNotes: string[];
}

export type RecoveryResult =
  | { status: "clean" }
  | { status: "recovered"; entry: ImportJournalEntry }
  | { status: "blocked"; entry: ImportJournalEntry; failedKeys: string[]; error: string }
  | { status: "unavailable"; error: string };

/** Error thrown when an import or undo could not be safely rolled back or is blocked by an unresolved recovery journal. */
export class ImportRecoveryError extends Error {
  readonly rollbackFailed: boolean;
  readonly partialState: boolean;
  readonly failedKeys: string[];
  readonly auxiliaryNotes: string[];
  readonly entry: ImportJournalEntry | null;

  constructor(
    message: string,
    opts: {
      rollbackFailed?: boolean;
      partialState?: boolean;
      failedKeys?: readonly string[];
      auxiliaryNotes?: readonly string[];
      entry?: ImportJournalEntry | null;
    } = {},
  ) {
    super(message);
    this.name = "ImportRecoveryError";
    this.rollbackFailed = opts.rollbackFailed ?? false;
    this.partialState = opts.partialState ?? this.rollbackFailed;
    this.failedKeys = [...(opts.failedKeys ?? [])];
    this.auxiliaryNotes = [...(opts.auxiliaryNotes ?? [])];
    this.entry = opts.entry ?? null;
  }
}

export const isImportRecoveryError = (e: unknown): e is ImportRecoveryError =>
  e instanceof ImportRecoveryError;

/**
 * Strips every secret value from serialized environments JSON so plaintext secrets are never written to IndexedDB
 * or recovery exports. Unparseable text returns null rather than risking a leak.
 */
export function redactEnvironmentsText(text: string | null): string | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return null;
    const redacted = parsed.map((env) => {
      if (!env || typeof env !== "object") return env;
      const e = env as Record<string, unknown>;
      if (!Array.isArray(e.vars)) return env;
      return {
        ...e,
        vars: e.vars.map((v) =>
          v && typeof v === "object" && (v as { secret?: unknown }).secret === true
            ? { ...(v as Record<string, unknown>), value: "" }
            : v,
        ),
      };
    });
    return JSON.stringify(redacted);
  } catch {
    return null;
  }
}

export function snapshotKeyText(key: string): string | null {
  const raw = readText(key);
  return key === ENVIRONMENTS_KEY ? redactEnvironmentsText(raw) : raw;
}

export function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined" && indexedDB !== null;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let dbFactory: IDBFactory | null = null;

function openJournalDb(): Promise<IDBDatabase> {
  if (!hasIndexedDb()) return Promise.reject(new Error("IndexedDB is not available."));
  // Reopen if tests replaced global indexedDB (e.g. fake-indexeddb reset).
  if (dbFactory !== indexedDB) {
    dbPromise = null;
    dbFactory = indexedDB;
  }
  dbPromise ??= openDatabase(
    indexedDB,
    IMPORT_RECOVERY_DB,
    IMPORT_RECOVERY_VERSION,
    (db) => {
      if (!db.objectStoreNames.contains(IMPORT_RECOVERY_STORE)) {
        db.createObjectStore(IMPORT_RECOVERY_STORE, { keyPath: "id" });
      }
    },
    () => {
      dbPromise = null;
    },
    5000,
    "the import recovery journal",
  ).catch((err) => {
    dbPromise = null;
    throw err;
  });
  return dbPromise;
}

/** For tests: drop cached DB handle so reopening simulates a fresh process restart. */
export function resetImportJournalCache(): void {
  dbPromise = null;
  dbFactory = null;
  activeRecovery = null;
  listeners.clear();
}

let activeRecovery: ImportJournalEntry | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const fn of [...listeners]) fn();
}

export function getActiveRecovery(): ImportJournalEntry | null {
  return activeRecovery;
}

export function hasActiveRecovery(): boolean {
  return activeRecovery !== null;
}

export function setActiveRecovery(entry: ImportJournalEntry | null): void {
  activeRecovery = entry;
  notify();
}

export function subscribeRecovery(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Captures a secret-free before-snapshot and persists it durably before any import/undo mutates storage. */
export async function beginImportJournal(op: ImportJournalOp, keys: readonly string[]): Promise<ImportJournalEntry | null> {
  if (activeRecovery) {
    throw new ImportRecoveryError(
      "A previous import or undo did not finish recovering. Free storage space and retry recovery first.",
      { rollbackFailed: true, failedKeys: activeRecovery.failedKeys, auxiliaryNotes: activeRecovery.auxiliaryNotes, entry: activeRecovery },
    );
  }
  if (!hasIndexedDb()) return null;
  const snapshots: Record<string, string | null> = {};
  for (const key of keys) snapshots[key] = snapshotKeyText(key);
  const entry: ImportJournalEntry = {
    id: ACTIVE_KEY,
    txnId: newId(),
    phase: "pending",
    op,
    createdAt: new Date().toISOString(),
    snapshots,
    failedKeys: [],
    auxiliaryNotes: [],
  };
  let db: IDBDatabase;
  try {
    db = await openJournalDb();
  } catch (e) {
    throw new Error(`Could not open the recovery journal before ${op}: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    const tx = db.transaction(IMPORT_RECOVERY_STORE, "readwrite");
    tx.objectStore(IMPORT_RECOVERY_STORE).put(entry);
    await done(tx);
  } catch (e) {
    throw new Error(`Could not save the recovery journal before ${op}: ${e instanceof Error ? e.message : String(e)}`);
  }
  return entry;
}

/** Updates an existing journal entry in place (best-effort) and sets the in-memory recovery gate immediately. */
export async function markImportRollbackFailed(
  entry: ImportJournalEntry | null,
  failedKeys: readonly string[],
  reason: string,
  auxiliaryNotes: readonly string[] = [],
): Promise<ImportJournalEntry> {
  const next: ImportJournalEntry = entry
    ? {
        ...entry,
        phase: "failed-rollback",
        reason,
        failedKeys: [...new Set([...entry.failedKeys, ...failedKeys])],
        auxiliaryNotes: [...new Set([...entry.auxiliaryNotes, ...auxiliaryNotes])],
      }
    : {
        id: ACTIVE_KEY,
        txnId: newId(),
        phase: "failed-rollback",
        op: "import",
        createdAt: new Date().toISOString(),
        reason,
        snapshots: {},
        failedKeys: [...new Set(failedKeys)],
        auxiliaryNotes: [...new Set(auxiliaryNotes)],
      };
  setActiveRecovery(next);
  if (hasIndexedDb() && entry) {
    try {
      const db = await openJournalDb();
      const tx = db.transaction(IMPORT_RECOVERY_STORE, "readwrite");
      tx.objectStore(IMPORT_RECOVERY_STORE).put(next);
      await done(tx);
    } catch {
      // The durable "pending" snapshot written before mutation remains intact in IndexedDB.
    }
  }
  return next;
}

/** Removes the active journal record once the operation (or recovery) is complete. Returns false if deletion refused. */
export async function clearImportJournal(txnId: string): Promise<boolean> {
  if (activeRecovery?.txnId === txnId) setActiveRecovery(null);
  if (!hasIndexedDb()) return true;
  try {
    const db = await openJournalDb();
    const readTx = db.transaction(IMPORT_RECOVERY_STORE, "readonly");
    const existing = (await result(readTx.objectStore(IMPORT_RECOVERY_STORE).get(ACTIVE_KEY))) as ImportJournalEntry | undefined;
    if (!existing || existing.txnId !== txnId) return true;
    const writeTx = db.transaction(IMPORT_RECOVERY_STORE, "readwrite");
    writeTx.objectStore(IMPORT_RECOVERY_STORE).delete(ACTIVE_KEY);
    await done(writeTx);
    return true;
  } catch {
    return false;
  }
}

/**
 * Replays an active recovery journal snapshot back into localStorage.
 * Must be called on startup before any store reads, migrations, or UI writes.
 */
export async function recoverImportJournal(): Promise<RecoveryResult> {
  if (!hasIndexedDb()) return { status: "clean" };
  let db: IDBDatabase;
  try {
    db = await openJournalDb();
  } catch (e) {
    return { status: "unavailable", error: e instanceof Error ? e.message : String(e) };
  }
  let entry: ImportJournalEntry | undefined;
  try {
    const tx = db.transaction(IMPORT_RECOVERY_STORE, "readonly");
    entry = (await result(tx.objectStore(IMPORT_RECOVERY_STORE).get(ACTIVE_KEY))) as ImportJournalEntry | undefined;
  } catch (e) {
    return { status: "unavailable", error: e instanceof Error ? e.message : String(e) };
  }
  if (!entry) {
    setActiveRecovery(null);
    return { status: "clean" };
  }
  const failedKeys: string[] = [];
  const entries = Object.entries(entry.snapshots);
  for (const [key, text] of entries) {
    if (!putBackText(key, text)) failedKeys.push(key);
  }
  if (failedKeys.length > 0) {
    const blocked: ImportJournalEntry = {
      ...entry,
      phase: "failed-rollback",
      failedKeys,
      reason: entry.reason ?? "Local storage refused to restore one or more keys.",
    };
    setActiveRecovery(blocked);
    try {
      const tx = db.transaction(IMPORT_RECOVERY_STORE, "readwrite");
      tx.objectStore(IMPORT_RECOVERY_STORE).put(blocked);
      await done(tx);
    } catch {
      // Keep the prior durable entry intact.
    }
    return {
      status: "blocked",
      entry: blocked,
      failedKeys,
      error: `Could not restore ${failedKeys.join(", ")}. Free storage space and retry recovery.`,
    };
  }
  const cleared = await clearImportJournal(entry.txnId);
  if (!cleared) {
    const blocked: ImportJournalEntry = {
      ...entry,
      phase: "failed-rollback",
      failedKeys: [],
      reason: "Data was restored, but the recovery journal could not be cleared.",
    };
    setActiveRecovery(blocked);
    return {
      status: "blocked",
      entry: blocked,
      failedKeys: [],
      error: "Data was restored, but the recovery journal could not be cleared. Free storage space and retry recovery.",
    };
  }
  setActiveRecovery(null);
  return { status: "recovered", entry };
}

/** Builds a non-secret diagnostic JSON snapshot for manual inspection or support. */
export function buildRecoveryExport(entry: ImportJournalEntry): string {
  return JSON.stringify(
    {
      format: "rest-runner-import-recovery",
      version: IMPORT_RECOVERY_VERSION,
      txnId: entry.txnId,
      op: entry.op,
      phase: entry.phase,
      createdAt: entry.createdAt,
      reason: entry.reason ?? null,
      failedKeys: entry.failedKeys,
      auxiliaryNotes: entry.auxiliaryNotes,
      snapshots: entry.snapshots,
    },
    null,
    2,
  );
}
