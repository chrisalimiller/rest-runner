import { saveKey } from "./requestSaves";

/** Which stores last failed to save, for a notice that stays until a retry succeeds. */

const STORE_NAMES = {
  collections: "Collections",
  tabs: "Open tabs",
  history: "History",
  scriptVars: "Script variables",
  environments: "Environments",
};

export type SaveStore = keyof typeof STORE_NAMES;

/** The stores whose last save failed. */
export type SaveFailures = readonly SaveStore[];

/** The failures after one store's save. Returns the same list when nothing changed. */
export function recordSave(failures: SaveFailures, store: SaveStore, ok: boolean): SaveFailures {
  if (failures.includes(store) === !ok) return failures;
  return ok ? failures.filter((s) => s !== store) : [...failures, store];
}

/** The notice text, or null when everything is saved. */
export function saveFailureMessage(failures: SaveFailures): string | null {
  if (failures.length === 0) return null;
  const names = (Object.keys(STORE_NAMES) as SaveStore[]).filter((s) => failures.includes(s)).map((s) => STORE_NAMES[s]);
  return `Could not save: ${names.join(", ")}.`;
}

export type SaveResult<T> = { saved: true; value: T } | { saved: false };

/** For explicit saves: stores the candidate, and hands it back to apply only when storage took it. */
export function commitSave<T>(candidate: T, save: (value: T) => boolean): SaveResult<T> {
  return save(candidate) ? { saved: true, value: candidate } : { saved: false };
}

/** `gone`: the action no longer applies, because its target was deleted, replaced or saved since. */
export type SaveAttempt = "saved" | "refused" | "gone";

/** The request an action writes over. */
export interface SaveTarget {
  id: string;
  /** The stored copy as it is now. */
  version: () => string;
  /** Reports that the action was dropped because the stored copy changed. */
  lost: () => void;
}

interface Pending {
  run: () => SaveAttempt;
  target?: SaveTarget;
  seen?: string;
}

/** The explicit actions that storage refused and that can still succeed. */
export class PendingSaves {
  private readonly actions = new Map<string, Pending>();

  get hasPending(): boolean {
    return this.actions.size > 0;
  }

  attempt(key: string, run: () => SaveAttempt, target?: SaveTarget): void {
    const entry = { run, target, seen: target?.version() };
    const result = run();
    if (result === "gone") return;
    this.actions.delete(key);
    if (result === "refused") this.actions.set(key, entry);
    else if (target) this.dropStale(target.id);
  }

  cancel(key: string): void {
    this.actions.delete(key);
  }

  /** Discarding a request's edits takes back its pending save. */
  discard(requestId: string): void {
    this.cancel(saveKey(requestId));
  }

  /** Runs the actions in the order they were made. */
  retry(): void {
    const queue = [...this.actions];
    queue.forEach(([key, entry], i) => {
      if (this.actions.get(key) !== entry) return;
      if (entry.target && entry.target.version() !== entry.seen) return this.drop(key, entry);
      const result = entry.run();
      if (result === "refused") return;
      this.actions.delete(key);
      const id = entry.target?.id;
      if (result !== "saved" || !id) return;
      // Actions made after this one are newer than what it wrote, so they still apply.
      for (const [, later] of queue.slice(i + 1)) if (later.target?.id === id) later.seen = later.target.version();
      this.dropStale(id);
    });
  }

  private drop(key: string, entry: Pending): void {
    this.actions.delete(key);
    entry.target?.lost();
  }

  private dropStale(requestId: string): void {
    for (const [key, entry] of this.actions) {
      if (entry.target?.id === requestId && entry.target.version() !== entry.seen) this.drop(key, entry);
    }
  }
}

/** A refused write leaves local edits authoritative until they can be saved. */
export function reloadAfterSaveFailure(refused: boolean, retry: () => void, reload: () => void): void {
  if (refused) retry();
  else reload();
}
