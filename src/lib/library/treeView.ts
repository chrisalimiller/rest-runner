import { useSyncExternalStore } from "react";
import { existingExpanded, type Collection } from "../collections";
import { isStringArray, load, save } from "../storage";

/** What the tree of the library shows: the open rows, the row being renamed and the row to bring into view. */
export interface TreeView {
  expanded: ReadonlySet<string>;
  renamingId: string | null;
  /** The nonce makes asking for the same row twice count twice. */
  reveal: { id: string; nonce: number } | null;
}

const EXPANDED_KEY = "rest-runner.expanded";

let view: TreeView | null = null;
const listeners = new Set<() => void>();
const read = (): TreeView => (view ??= { expanded: new Set(load<string[] | null>(EXPANDED_KEY, null, isStringArray) ?? []), renamingId: null, reveal: null });
const set = (change: Partial<TreeView>) => {
  view = { ...read(), ...change };
  [...listeners].forEach((l) => l());
};

/** Before the first use every collection is open. */
export function startTree(collections: Collection[]): void {
  if (load<string[] | null>(EXPANDED_KEY, null, isStringArray) === null) set({ expanded: new Set(collections.map((c) => c.id)) });
}
export const storeTree = (collections: Collection[]) => save(EXPANDED_KEY, existingExpanded(new Set(read().expanded), collections));

export function expand(...ids: (string | null | undefined)[]): void {
  const wanted = ids.filter((id): id is string => !!id && !read().expanded.has(id));
  if (wanted.length > 0) set({ expanded: new Set([...read().expanded, ...wanted]) });
}
export function toggle(id: string): void {
  const next = new Set(read().expanded);
  if (!next.delete(id)) next.add(id);
  set({ expanded: next });
}
export const setRenaming = (renamingId: string | null) => set({ renamingId });
/** Opens the sidebar on a row. Its parents are to be opened with `expand`. */
export const reveal = (id: string) => set({ reveal: { id, nonce: (read().reveal?.nonce ?? 0) + 1 } });

export function useTreeView(): TreeView {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, read);
}
