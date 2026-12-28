import type { SavedSuite } from "../testing/types";
import { libraryStore, type LibraryState } from "./libraryStore";
import { rowsGo } from "./usedBy";
import { relinkSettled, settleLinks, undoOfDelete, type Settled } from "./links";

interface HeldDelete {
  /** `place` returns the suites with the deleted one back in, or null when there is no place for it any more: then nothing changes and it answers false. */
  putBack(place: (suites: SavedSuite[], back: SavedSuite) => SavedSuite[] | null): boolean;
  /** Call when the notice goes away without Undo. */
  end(): void;
}

/**
 * Keeps a deleted suite for the Undo in its notice, or a suite that holds only the deleted case. A request that is deleted in the meantime
 * is kept for its cases as it was then, as it is for the cases in the library.
 */
export function holdDeleted(suite: SavedSuite): HeldDelete {
  let held = suite;
  let { collections } = libraryStore.get();
  const settled: Settled[] = [];
  const links = undoOfDelete();
  const stop = libraryStore.subscribe(() => {
    const now = libraryStore.get().collections;
    if (now === collections) return;
    const next = settleLinks(collections, now, [held]);
    settled.push(...next.settled);
    // A request that is back is followed again now, not at the Undo: an edit of it in between must reach the case.
    held = relinkSettled(now, next.suites, [...links.left, ...settled])[0];
    collections = now;
  });
  return {
    putBack(place) {
      if (!place(libraryStore.get().suites, held)) return false;
      stop();
      libraryStore.update((now) => {
        const next: LibraryState = { ...now, suites: place(now.suites, held) ?? now.suites };
        return { ...next, suites: links.relink(now, next, settled) };
      });
      return true;
    },
    end() {
      stop();
      links.end();
    },
  };
}

const cases = (n: number) => `${n} test case${n === 1 ? "" : "s"}`;

/** `label` is like: the request "List people". `kept` counts the test cases that used it. */
export function deletedNotice(label: string, kept: number, openTabs: number, usedBy = "", rows = 0): string {
  return [
    `Deleted ${label}`,
    ...(usedBy ? [usedBy] : []),
    ...(kept > 0 ? [`${cases(kept)} ${kept === 1 ? "keeps its" : "keep their"} own copy`] : []),
    ...(openTabs > 0 ? [openTabs === 1 ? "Its open tab stays as unsaved request" : `${openTabs} open tabs stay as unsaved requests`] : []),
    ...(rows > 0 ? [rowsGo(rows)] : []),
  ].join(". ");
}

/** After an Undo that found requests saved again since the delete. `itself`: the deleted request is one of them. */
export function savedAgainNotice(label: string, itself: boolean, count: number): string {
  if (itself) return `Kept the newer version of ${label}. It was saved again after you deleted it.`;
  return `Restored ${label}, except ${count === 1 ? "one request that was" : `${count} requests that were`} saved again somewhere else since. The newer ${count === 1 ? "version stays" : "versions stay"} there.`;
}

export function notDeletedNotice(label: string, kept: number): string {
  if (kept === 0) return `Could not delete ${label}: local storage is full.`;
  return `Could not delete ${label}: ${cases(kept)} would keep ${kept === 1 ? "its" : "their"} own copy, and local storage has no room for that. Remove large CSV files from suites, then try again.`;
}
