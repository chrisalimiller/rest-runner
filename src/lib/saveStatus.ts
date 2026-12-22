import { sampleKey, saveKey } from "./requestSaves";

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
  /** Reports that the action was dropped. */
  lost: () => void;
  /** For a save: storage has its content anyway, so dropping it loses nothing to report. */
  covered?: () => boolean;
  /** Still applies after the request is saved again (a sample response). */
  outlives?: boolean;
  /** Also stores the request as it was sent, so discarding the edits takes it back. */
  withRequest?: boolean;
}

/** `seen` is the stored version the action was made on, or the one an older action wrote in the same Retry. */
export type SaveAction = (seen?: string) => SaveAttempt;

interface Pending {
  run: SaveAction;
  target?: SaveTarget;
  seen?: string;
}

/** The stored copy changed since the action was made, and that matters to it. */
const stale = ({ target, seen }: Pending) => !!target && !target.outlives && target.version() !== seen;

/** The explicit actions that storage refused and that can still succeed. */
export class PendingSaves {
  private readonly actions = new Map<string, Pending>();

  get hasPending(): boolean {
    return this.actions.size > 0;
  }

  attempt(key: string, run: SaveAction, target?: SaveTarget): void {
    const entry = { run, target, seen: target?.version() };
    const result = run(entry.seen);
    if (result === "gone") return;
    this.actions.delete(key);
    if (result === "refused") this.actions.set(key, entry);
    else if (target) this.dropStale(target.id);
  }

  cancel(key: string): void {
    this.actions.delete(key);
  }

  /** Discarding a request's edits takes back its pending save, and a sample response that would store them. */
  discard(requestId: string): void {
    this.cancel(saveKey(requestId));
    const sample = this.actions.get(sampleKey(requestId));
    if (sample?.target?.withRequest) this.drop(sampleKey(requestId), sample);
  }

  /** Runs the actions in the order they were made. */
  retry(): void {
    const queue = [...this.actions];
    queue.forEach(([key, entry], i) => {
      if (this.actions.get(key) !== entry) return;
      if (stale(entry)) return this.drop(key, entry);
      const result = entry.run(entry.seen);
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
    const target = entry.target;
    if (!target?.covered?.()) target?.lost();
  }

  private dropStale(requestId: string): void {
    for (const [key, entry] of this.actions) {
      if (entry.target?.id === requestId && stale(entry)) this.drop(key, entry);
    }
  }
}
