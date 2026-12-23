/**
 * Requests keeps a change storage refused only in memory. Whatever is about to write over what Requests shows
 * (an import, after which it reads storage again) has Requests store that first, and does nothing if it cannot.
 */
let flush: (() => boolean) | null = null;
let recordEnvironmentWrite: ((saved: boolean) => void) | undefined;

/** Requests registers how to store what it is holding; it answers false while anything is still refused. */
export function setPendingWrites(store: (() => boolean) | null): void {
  flush = store;
}

export const UNSAVED_FIRST = "unsaved changes in Requests must be stored first. Freeing space will help";

export const UNSAVED_ENVIRONMENTS = "Could not start: Environments could not be saved. Free some storage space and try again.";

export function recordEnvironmentSave(saved: boolean): void {
  recordEnvironmentWrite?.(saved);
}

/** Reports whether all refused writes were saved, and whether any environment write failed. */
export function storePendingWrites(): { all: boolean; environments: boolean } {
  let environments = true;
  recordEnvironmentWrite = (saved) => { environments = environments && saved; };
  try {
    const all = flush?.() ?? true;
    return { all, environments };
  } finally {
    recordEnvironmentWrite = undefined;
  }
}

export function requireStoredWrites(): void {
  if (!storePendingWrites().all) throw new Error(UNSAVED_FIRST);
}
