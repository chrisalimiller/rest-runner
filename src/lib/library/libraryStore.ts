import { useRef, useSyncExternalStore } from "react";
import { COLLECTIONS_KEY, loadCollections, type Collection } from "../collections";
import { finishSchedulePin, FLOWS_KEY, loadFlows, saveFlows } from "../flows/flows";
import { redactCollectionsForStorage, TABS_KEY } from "../redactStorage";
import { saveOverDrafts, type StoredTabs } from "./tabs";
import { load, putBackText, readText, save } from "../storage";
import { requestFinder } from "../testing/caseRequest";
import { loadSuites, saveSuites, storeLinks, SUITES_KEY } from "../testing/suites";
import { loadTools, saveTools, TOOLS_KEY } from "../tools/tools";
import { keepLinked } from "./links";
import { hasActiveRecovery } from "../importJournal";
import { loadProjects, PROJECTS_KEY, saveProjects, settleHomes, type LibraryState, type Project } from "./projects";

export type { LibraryState };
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
   *
   * Every item ends up in one project that exists: see `settleHomes`. Only a change with `move` puts an item in another project.
   */
  update(change: (now: LibraryState) => LibraryState, options?: { onlyIfStored?: boolean; also?: () => boolean; move?: boolean }): { stored: boolean; rollbackFailedKeys?: string[]; blockedByRecovery?: boolean };
  /** Writes a list again if storage does not have it as it is now. False when it is still refused. */
  store(list: LibraryList): boolean;
}

/** Collections matter more than closed drafts, which stay reopenable until the app closes. */
const saveCollections = (value: Collection[]) =>
  saveOverDrafts(() => save(COLLECTIONS_KEY, value), load<StoredTabs | null>(TABS_KEY, null), (tabs) => save(TABS_KEY, tabs));

/** Write collections last so a refusal elsewhere never evicts closed drafts. */
const writers: { [K in LibraryList]: (list: LibraryState[K]) => boolean } = {
  projects: saveProjects,
  suites: saveSuites,
  flows: saveFlows,
  tools: saveTools,
  collections: saveCollections,
};
const LISTS = Object.keys(writers) as LibraryList[];
const KEYS: Record<LibraryList, string> = { projects: PROJECTS_KEY, suites: SUITES_KEY, flows: FLOWS_KEY, tools: TOOLS_KEY, collections: COLLECTIONS_KEY };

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
    const stored = { projects: loadProjects(), collections, suites: loadSuites(requestFinder(collections)), flows: loadFlows(), tools: loadTools() };
    const homed = settleHomes(null, stored);
    // The same arrays as were read: storage may still have to keep the old form of what is in them (`saveSuites`, `storeLinks`).
    for (const list of ["collections", "suites"] as const) stored[list].splice(0, stored[list].length, ...(homed[list] as never[]));
    return { ...homed, collections: stored.collections, suites: stored.suites };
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
    update(change, { onlyIfStored = false, also, move } = {}) {
      if (hasActiveRecovery()) return { stored: false, blockedByRecovery: true };
      const now = get();
      const next = settleHomes(now, keepLinked(now, change(now)), { open: openProjectId, move });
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
        const rollbackFailedKeys: string[] = [];
        // Last one first: storage goes back through sizes that fitted on the way. Then the closed drafts that made room for collections.
        for (let i = (refused === -1 ? changed.length : refused) - 1; i >= 0; i--) {
          if (!putBackText(KEYS[changed[i]], texts[i])) {
            waiting.add(changed[i]);
            rollbackFailedKeys.push(KEYS[changed[i]]);
          }
        }
        if (!putBackText(TABS_KEY, drafts)) rollbackFailedKeys.push(TABS_KEY);
        return rollbackFailedKeys.length > 0 ? { stored: false, rollbackFailedKeys } : { stored: false };
      }
      state = next;
      for (const listener of [...listeners]) listener();
      return { stored: complete };
    },
    store: (list) => !waiting.has(list) || keep(list, get()),
  };
}

/** Where new items go: the project of the item on screen. */
let openProjectId: string | null = null;
export const setOpenProject = (id: string | null) => void (openProjectId = id);
export const openProjectOf = ({ projects }: LibraryState): Project => projects.find((p) => p.id === openProjectId) ?? projects[0];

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
