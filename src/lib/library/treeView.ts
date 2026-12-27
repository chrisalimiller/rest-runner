import { useSyncExternalStore } from "react";
import { existingExpanded, type Collection, type TreeNode } from "../collections";
import { isStringArray, load, save } from "../storage";
import { rowKey, type RowKey } from "./libraryTree";

/** What the tree of the library shows: the open rows, the row being renamed and the row to bring into view. */
export interface TreeView {
  expanded: ReadonlySet<RowKey>;
  /** Projects that the person closed. Every other one is open. */
  closed: ReadonlySet<string>;
  renaming: RowKey | null;
  /** What is typed in the filter. */
  query: string;
  /** The nonce makes asking for the same row twice count twice. */
  reveal: { key: RowKey; nonce: number } | null;
}

const EXPANDED_KEY = "rest-runner.expanded";
const CLOSED_KEY = "rest-runner.closed-projects";

/** Storage has the plain ids of the open collections, folders and requests, as in earlier versions. */
const storedIds = () => load<string[] | null>(EXPANDED_KEY, null, isStringArray);
const keysIn = (items: TreeNode[]): RowKey[] => items.flatMap((n) => (n.kind === "folder" ? [rowKey("folder", n.id), ...keysIn(n.items)] : [rowKey("request", n.id)]));
const idOf = (key: RowKey) => key.slice(key.indexOf(":") + 1);

let view: TreeView | null = null;
const listeners = new Set<() => void>();
const read = (): TreeView => (view ??= { expanded: new Set(), closed: new Set(load<string[]>(CLOSED_KEY, [], isStringArray)), renaming: null, query: "", reveal: null });
const set = (change: Partial<TreeView>) => {
  view = { ...read(), ...change };
  [...listeners].forEach((l) => l());
};

/** Opens what was open. Before the first use every collection is. */
export function startTree(collections: Collection[]): void {
  const stored = storedIds();
  const ids = new Set(stored);
  const keys = collections.flatMap((c) => [rowKey("collection", c.id), ...(stored ? keysIn(c.items) : [])]);
  set({ expanded: new Set(stored ? keys.filter((key) => ids.has(idOf(key))) : keys) });
}
export const storeTree = (collections: Collection[]) => save(EXPANDED_KEY, existingExpanded(new Set([...read().expanded].map(idOf)), collections));

/** Opens rows, projects too. */
export function expand(...keys: RowKey[]): void {
  const closed = [...read().closed].filter((id) => !keys.includes(rowKey("project", id)));
  if (closed.length < read().closed.size) setClosed(new Set(closed));
  const wanted = keys.filter((key) => !key.startsWith("project:") && !read().expanded.has(key));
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
export function toggle(key: RowKey): void {
  const next = new Set(read().expanded);
  if (!next.delete(key)) next.add(key);
  set({ expanded: next });
}
export const setRenaming = (renaming: RowKey | null) => set({ renaming });
export const setQuery = (query: string) => set({ query });
/** Opens the sidebar on a row. Its parents are to be opened with `expand`. */
export const reveal = (key: RowKey) => set({ query: "", reveal: { key, nonce: (read().reveal?.nonce ?? 0) + 1 } });

export function useTreeView(): TreeView {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, read);
}
