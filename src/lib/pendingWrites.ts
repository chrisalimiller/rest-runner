/**
 * Requests keeps a change storage refused only in memory. Whatever is about to write over what Requests shows
 * (an import, after which it reads storage again) has Requests store that first, and does nothing if it cannot.
 */
let flush: (() => boolean) | null = null;

/** Requests registers how to store what it is holding; it answers false while anything is still refused. */
export function setPendingWrites(store: (() => boolean) | null): void {
  flush = store;
}

export const UNSAVED_FIRST = "unsaved changes in Requests must be stored first. Freeing space will help";

/** Tries to store anything Requests was refused. True when nothing is left waiting. */
export function storePendingWrites(): boolean {
  return flush ? flush() : true;
}

export function requireStoredWrites(): void {
  if (!storePendingWrites()) throw new Error(UNSAVED_FIRST);
}
