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
