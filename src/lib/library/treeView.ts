import { useSyncExternalStore } from "react";
import { existingExpanded, type Collection } from "../collections";
import { isStringArray, load, save } from "../storage";

/** What the tree of the library shows: the open rows, the row being renamed and the row to bring into view. */
export interface TreeView {
  expanded: ReadonlySet<string>;
  /** Projects that the person closed. Every other one is open. */
  closed: ReadonlySet<string>;
  renamingId: string | null;
  /** What is typed in the filter. */
  query: string;
  /** The nonce makes asking for the same row twice count twice. */
  reveal: { id: string; nonce: number } | null;
}

const EXPANDED_KEY = "rest-runner.expanded";
const CLOSED_KEY = "rest-runner.closed-projects";

let view: TreeView | null = null;
const listeners = new Set<() => void>();
const read = (): TreeView => (view ??= { expanded: new Set(load<string[] | null>(EXPANDED_KEY, null, isStringArray) ?? []), closed: new Set(load<string[]>(CLOSED_KEY, [], isStringArray)), renamingId: null, query: "", reveal: null });
const set = (change: Partial<TreeView>) => {
  view = { ...read(), ...change };
  [...listeners].forEach((l) => l());
};

/** Before the first use every collection is open. */
export function startTree(collections: Collection[]): void {
  if (load<string[] | null>(EXPANDED_KEY, null, isStringArray) === null) set({ expanded: new Set(collections.map((c) => c.id)) });
}
export const storeTree = (collections: Collection[]) => save(EXPANDED_KEY, existingExpanded(new Set(read().expanded), collections));

/** Opens rows, projects too. */
export function expand(...ids: (string | null | undefined)[]): void {
  if (ids.some((id) => id && read().closed.has(id))) setClosed(new Set([...read().closed].filter((id) => !ids.includes(id))));
  const wanted = ids.filter((id): id is string => !!id && !read().expanded.has(id));
  if (wanted.length > 0) set({ expanded: new Set([...read().expanded, ...wanted]) });
}
function setClosed(closed: ReadonlySet<string>): void {
  set({ closed });
  save(CLOSED_KEY, [...closed]);
}
export function toggleProject(id: string): void {
  const next = new Set(read().closed);
  if (!next.delete(id)) next.add(id);
  setClosed(next);
}
export function toggle(id: string): void {
  const next = new Set(read().expanded);
  if (!next.delete(id)) next.add(id);
  set({ expanded: next });
}
export const setRenaming = (renamingId: string | null) => set({ renamingId });
export const setQuery = (query: string) => set({ query });
/** Opens the sidebar on a row. Its parents are to be opened with `expand`. */
export const reveal = (id: string) => set({ query: "", reveal: { id, nonce: (read().reveal?.nonce ?? 0) + 1 } });

export function useTreeView(): TreeView {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, read);
}
