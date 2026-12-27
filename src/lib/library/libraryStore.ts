import { useRef, useSyncExternalStore } from "react";
import { COLLECTIONS_KEY, loadCollections, type Collection } from "../collections";
import { finishSchedulePin, FLOWS_KEY, loadFlows, saveFlows } from "../flows/flows";
import type { Flow } from "../flows/types";
import { redactCollectionsForStorage, TABS_KEY } from "../redactStorage";
import { saveOverDrafts, type StoredTabs } from "../requestTabs";
import { load, putBackText, readText, save } from "../storage";
import { requestFinder } from "../testing/caseRequest";
import { loadSuites, saveSuites, storeLinks, SUITES_KEY } from "../testing/suites";
import type { SavedSuite } from "../testing/types";
import { loadTools, saveTools, TOOLS_KEY } from "../tools/tools";
import type { Tool } from "../tools/types";
import { keepLinked } from "./links";

export interface LibraryState {
  collections: Collection[];
  suites: SavedSuite[];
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
   * alone as they are. A case whose saved request goes away in `change` keeps that request as its own, as part of the same change.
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

const write = <K extends LibraryList>(list: K, from: LibraryState): boolean => writers[list](from[list]);

export function createLibraryStore(): LibraryStore {
  let state: LibraryState | null = null;
  let collectionsRead: Collection[] | null = null;
  /** Rewrite initial lists because loading can repair or migrate them. */
  const waiting = new Set<LibraryList>(LISTS);
  const listeners = new Set<() => void>();

  // Read at first use, after `upgradeEnvironmentStorage` and the storage redaction are in place.
  const get = () => (state ??= read());
  const read = (): LibraryState => {
    const collections = (collectionsRead = loadCollections());
    return { collections, suites: loadSuites(requestFinder(collections)), flows: loadFlows(), tools: loadTools() };
  };

  const keep = (list: LibraryList, next: LibraryState): boolean => {
    const linksStored = list !== "collections" || next.collections === collectionsRead || storeLinks(next.suites);
    const ok = linksStored && write(list, next);
    if (ok) waiting.delete(list);
    else waiting.add(list);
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
      const next = keepLinked(now, change(now));
      const changed = LISTS.filter((list) => next[list] !== now[list]);
      if (changed.length === 0) return { stored: also?.() ?? true };
      // An upgrade of old schedules that still waits is not part of this change, so it is stored before the text is kept.
      if (changed.includes("flows")) finishSchedulePin();
      const texts = changed.map((list) => readText(KEYS[list]));
      const drafts = readText(TABS_KEY);
      const wasWaiting = [...waiting];
      const refused = changed.findIndex((list) => !keep(list, next));
      const complete = refused === -1 && (also?.() ?? true);
      if (!complete && (onlyIfStored || also || changed.length > 1)) {
        waiting.clear();
        for (const list of wasWaiting) waiting.add(list);
        // Last one first: storage goes back through sizes that fitted on the way. Then the closed drafts that made room for collections.
        for (let i = (refused === -1 ? changed.length : refused) - 1; i >= 0; i--) if (!putBackText(KEYS[changed[i]], texts[i])) waiting.add(changed[i]);
        putBackText(TABS_KEY, drafts);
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
