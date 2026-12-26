import { useRef, useSyncExternalStore } from "react";
import { COLLECTIONS_KEY, loadCollections, type Collection } from "../collections";
import { FLOWS_KEY, loadFlows, saveFlows } from "../flows/flows";
import type { Flow } from "../flows/types";
import { redactCollectionsForStorage, TABS_KEY } from "../redactStorage";
import { saveOverDrafts, type StoredTabs } from "../requestTabs";
import { load, save } from "../storage";
import { loadSuites, saveSuites, SUITES_KEY } from "../testing/suites";
import type { TestSuite } from "../testing/types";
import { loadTools, saveTools, TOOLS_KEY } from "../tools/tools";
import type { Tool } from "../tools/types";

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

/** Write collections last so a refusal elsewhere never evicts closed drafts. */
const writers: { [K in LibraryList]: (list: LibraryState[K]) => boolean } = {
  suites: saveSuites,
  flows: saveFlows,
  tools: saveTools,
  collections: saveCollections,
};
const LISTS = Object.keys(writers) as LibraryList[];
const KEYS: Record<LibraryList, string> = { suites: SUITES_KEY, flows: FLOWS_KEY, tools: TOOLS_KEY, collections: COLLECTIONS_KEY };

const readText = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
/** Puts back exactly what was there, which fits where a repaired form may not. */
const putBackText = (key: string, text: string | null) => {
  if (text === null || readText(key) === text) return;
  try {
    localStorage.setItem(key, text);
  } catch {
    // Storage is fuller than before: the list stays waiting.
  }
};

const write = <K extends LibraryList>(list: K, from: LibraryState): boolean => writers[list](from[list]);

export function createLibraryStore(): LibraryStore {
  let state: LibraryState | null = null;
  /** Last saved values for rollback. */
  let stored: LibraryState;
  /** Rewrite initial lists because loading can repair or migrate them. */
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
      const texts = new Map([...changed.map((list) => KEYS[list]), TABS_KEY].map((key) => [key, readText(key)]));
      const wasWaiting = [...waiting];
      const refused = changed.findIndex((list) => !keep(list, next));
      const complete = refused === -1 && (also?.() ?? true);
      if (!complete && (onlyIfStored || also || changed.length > 1)) {
        const written = refused === -1 ? changed : changed.slice(0, refused);
        // Last one first: storage goes back through sizes that fitted on the way.
        const notPutBack = written.reverse().filter((list) => {
          if (keep(list, before)) return false;
          putBackText(KEYS[list], texts.get(KEYS[list]) ?? null);
          return true;
        });
        // Closed drafts given up to make room for the collections.
        putBackText(TABS_KEY, texts.get(TABS_KEY) ?? null);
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

/** With `live` off, retain the snapshot to avoid rendering hidden sections. */
export function useLibrary<K extends LibraryList>(list: K, live = true): LibraryState[K] {
  const shown = useRef(libraryStore.get()[list]);
  const read = () => (live ? libraryStore.get()[list] : shown.current);
  const value = useSyncExternalStore(libraryStore.subscribe, read, read);
  shown.current = value;
  return value;
}
