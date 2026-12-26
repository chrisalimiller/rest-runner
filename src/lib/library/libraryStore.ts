import { useRef, useSyncExternalStore } from "react";
import { COLLECTIONS_KEY, loadCollections, type Collection } from "../collections";
import { loadFlows, saveFlows } from "../flows/flows";
import type { Flow } from "../flows/types";
import { redactCollectionsForStorage, TABS_KEY } from "../redactStorage";
import { saveOverDrafts, type StoredTabs } from "../requestTabs";
import { load, save } from "../storage";
import { loadSuites, saveSuites } from "../testing/suites";
import type { TestSuite } from "../testing/types";
import { loadTools, saveTools } from "../tools/tools";
import type { Tool } from "../tools/types";

/** Everything the user has saved, apart from environments and certificates, which belong to the whole app. */
export interface LibraryState {
  collections: Collection[];
  suites: TestSuite[];
  flows: Flow[];
  tools: Tool[];
}
export type LibraryList = keyof LibraryState;

export interface LibraryStore {
  /** The items as they are now, with any change that storage refused. */
  get(): LibraryState;
  subscribe(listener: () => void): () => void;
  /**
   * The only way to change saved items. `change` gets the current items, never a copy from a render, and returns the lists it leaves
   * alone as they are.
   *
   * When storage refuses a change of one list, the change stays in memory and is written with the next one. A change of several lists
   * belongs together, so a refusal changes nothing, in memory or in storage. `onlyIfStored` asks the same for one list. `also` writes
   * something outside the library that belongs with the change, after the lists. Its refusal (false) counts like that of a list.
   */
  update(change: (now: LibraryState) => LibraryState, options?: { onlyIfStored?: boolean; also?: () => boolean }): { stored: boolean };
  /** Writes a list again if storage does not have it as it is now. False when it is still refused. */
  store(list: LibraryList): boolean;
}

/** Collections matter more than closed drafts, which stay reopenable until the app closes. */
const saveCollections = (value: Collection[]) =>
  saveOverDrafts(() => save(COLLECTIONS_KEY, value), load<StoredTabs | null>(TABS_KEY, null), (tabs) => save(TABS_KEY, tabs));

/** In the order they are written. Collections go last, so closed drafts are given up only once the rest has fitted. */
const writers: { [K in LibraryList]: (list: LibraryState[K]) => boolean } = {
  suites: saveSuites,
  flows: saveFlows,
  tools: saveTools,
  collections: saveCollections,
};
const LISTS = Object.keys(writers) as LibraryList[];

const write = <K extends LibraryList>(list: K, from: LibraryState): boolean => writers[list](from[list]);

export function createLibraryStore(): LibraryStore {
  let state: LibraryState | null = null;
  /** What storage holds, to put back when only part of an all-or-nothing change fitted. */
  let stored: LibraryState;
  /** Lists to write even if they do not change. At the start all of them: what was read may have been repaired or from an older version. */
  const waiting = new Set<LibraryList>(LISTS);
  const listeners = new Set<() => void>();

  // Read at first use, after `upgradeEnvironmentStorage` and the storage redaction are in place.
  const get = () => (state ??= stored = { collections: loadCollections(), suites: loadSuites(), flows: loadFlows(), tools: loadTools() });

  const keep = (list: LibraryList, next: LibraryState): boolean => {
    const ok = write(list, next);
    if (ok) {
      stored = { ...stored, [list]: next[list] };
      waiting.delete(list);
    } else waiting.add(list);
    return ok;
  };

  return {
    get,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    update(change, { onlyIfStored = false, also } = {}) {
      const now = get();
      const next = change(now);
      const changed = LISTS.filter((list) => next[list] !== now[list]);
      if (changed.length === 0) return { stored: also?.() ?? true };
      const before = stored;
      const wasWaiting = [...waiting];
      const refused = changed.findIndex((list) => !keep(list, next));
      const complete = refused === -1 && (also?.() ?? true);
      if (!complete && (onlyIfStored || also || changed.length > 1)) {
        const written = refused === -1 ? changed : changed.slice(0, refused);
        // Last one first: storage goes back through sizes that fitted on the way.
        const notPutBack = written.reverse().filter((list) => !keep(list, before));
        waiting.clear();
        for (const list of [...wasWaiting, ...notPutBack]) waiting.add(list);
        return { stored: false };
      }
      state = next;
      for (const listener of [...listeners]) listener();
      return { stored: complete };
    },
    store: (list) => !waiting.has(list) || keep(list, get()),
  };
}

export const libraryStore = createLibraryStore();

/**
 * For collections that take in requests from a file. Masks known secrets in example answers in memory too: a secret that is replaced
 * later is no longer known, and the next save would write it as it is.
 */
export const maskAnswers = (collections: Collection[]) => redactCollectionsForStorage(collections) as Collection[];

/** Changes one list. See `LibraryStore.update`. */
export function updateList<K extends LibraryList>(list: K, change: (now: LibraryState[K]) => LibraryState[K]): void {
  libraryStore.update((now) => ({ ...now, [list]: change(now[list]) }));
}

/**
 * One list, live. Only a change of that list renders the component again. With `live` false (a section that is not on screen) it keeps
 * showing what it had, so editing in one section does not render the others.
 */
export function useLibrary<K extends LibraryList>(list: K, live = true): LibraryState[K] {
  const shown = useRef(libraryStore.get()[list]);
  const read = () => (live ? libraryStore.get()[list] : shown.current);
  const value = useSyncExternalStore(libraryStore.subscribe, read, read);
  shown.current = value;
  return value;
}
