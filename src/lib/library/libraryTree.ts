import { countRequests, type Collection, type Destination, type Located, type TreeNode } from "../collections";
import { filterCollections } from "../collectionFilter";
import type { VisibleTreeRow } from "../treeMotion";
import type { LibraryState } from "./projects";

/** The tree of the sidebar: projects with their collections, folders, requests, examples, suites, flows and tools. */

export type LibraryRowKind = "project" | "collection" | "folder" | "request" | "example" | "suite" | "flow" | "tool";

/**
 * What a row is known by on screen. Each kind has ids of its own, so a request and a suite can have the same one. Items, tabs, links and
 * storage keep the plain id.
 */
export type RowKey = `${LibraryRowKind}:${string}`;
export const rowKey = (kind: LibraryRowKind, id: string): RowKey => `${kind}:${id}`;

/** The rows to open so that something in a collection shows: its project, its collection, its folders, and the request of an example. */
export function rowsAbove(found: Located): RowKey[] {
  const { projectId, id } = found.collection;
  return [
    ...(projectId ? [rowKey("project", projectId)] : []),
    ...(found.kind === "collection" ? [] : [rowKey("collection", id), ...found.path.map((f) => rowKey("folder", f.id))]),
    ...(found.kind === "example" ? [rowKey("request", found.node.id)] : []),
  ];
}
/** The rows of a place that something is saved to. */
export const rowsOf = ({ collectionId, folderId }: Destination): RowKey[] => [rowKey("collection", collectionId), ...(folderId ? [rowKey("folder", folderId)] : [])];

export interface LibraryRow {
  key: RowKey;
  id: string;
  kind: LibraryRowKind;
  name: string;
  /** Set on a row that has or can have rows under it. */
  open?: boolean;
  children?: LibraryRow[];
  /** Requests in a collection, examples of a request. */
  count?: number;
  method?: string;
  url?: string;
  /** The status of an example's sample. */
  status?: number;
  /** The collection a row is in, for the menu of a folder. */
  collectionId?: string;
  /** Project: its only collection, whose own level is left out, so its menu holds what belongs to that collection. */
  only?: { id: string; name: string };
  /** A suite, flow or tool of a project whose collections are rows of their own: it stands beside them, not in the last one. */
  beside?: true;
  /** Project: how many collections it has. */
  collections?: number;
}

export interface TreeOptions {
  expanded: ReadonlySet<RowKey>;
  closed: ReadonlySet<string>;
  query: string;
  /** A hidden collection level shows while its name is being changed. */
  renaming?: RowKey | null;
}

export function libraryTree(library: LibraryState, { expanded, closed, query, renaming = null }: TreeOptions): LibraryRow[] {
  const q = query.trim().toLowerCase();
  const all = q !== "";
  const has = (name: string) => name.toLowerCase().includes(q);
  const isOpen = (key: RowKey) => all || expanded.has(key);

  const nodes = (items: TreeNode[], collectionId: string): LibraryRow[] =>
    items.map((item): LibraryRow => {
      if (item.kind === "folder") {
        const key = rowKey("folder", item.id);
        const open = isOpen(key);
        return { key, id: item.id, kind: "folder", name: item.name, open, collectionId, children: open ? nodes(item.items, collectionId) : [] };
      }
      const { request, examples } = item;
      const key = rowKey("request", item.id);
      const row: LibraryRow = { key, id: item.id, kind: "request", name: request.name, method: request.method, url: request.url };
      if (examples.length === 0) return row;
      const open = isOpen(key);
      return { ...row, open, count: examples.length, children: open ? examples.map((ex) => ({ key: rowKey("example", ex.id), id: ex.id, kind: "example", name: ex.name, url: request.name, status: ex.response?.status })) : [] };
    });
  const collectionRow = (c: Collection): LibraryRow => {
    const key = rowKey("collection", c.id);
    const open = isOpen(key);
    return { key, id: c.id, kind: "collection", name: c.name, open, count: countRequests(c.items), children: open ? nodes(c.items, c.id) : [] };
  };

  return library.projects.flatMap((project): LibraryRow[] => {
    const mine = <T extends { projectId?: string }>(list: readonly T[]) => list.filter((x) => x.projectId === project.id);
    const collections = mine(library.collections);
    const whole = !all || has(project.name);
    const shown = whole ? collections : filterCollections(collections, q);
    const only = collections.length === 1 && rowKey("collection", collections[0].id) !== renaming ? collections[0] : null;
    const beside = shown.length > 0 && !only;
    const leaves = (list: readonly { id: string; name: string; projectId?: string }[], kind: "suite" | "flow" | "tool") =>
      mine(list).filter((x) => whole || has(x.name)).map((x): LibraryRow => ({ key: rowKey(kind, x.id), id: x.id, kind, name: x.name || "(unnamed)", ...(beside ? { beside } : {}) }));
    const items = [...leaves(library.suites, "suite"), ...leaves(library.flows, "flow"), ...leaves(library.tools, "tool")];
    if (!whole && shown.length === 0 && items.length === 0) return [];
    const open = all || !closed.has(project.id);
    return [
      {
        key: rowKey("project", project.id),
        id: project.id,
        kind: "project",
        name: project.name,
        open,
        collections: collections.length,
        ...(only ? { only: { id: only.id, name: only.name } } : {}),
        children: open ? [...(only ? shown.flatMap((c) => nodes(c.items, c.id)) : shown.map(collectionRow)), ...items] : [],
      },
    ];
  });
}

/** The rows from top to bottom, as the arrow keys go. */
export function visibleRows(tree: readonly LibraryRow[]): VisibleTreeRow[] {
  const rows: VisibleTreeRow[] = [];
  const visit = (list: readonly LibraryRow[], parentId: RowKey | null) => {
    for (const row of list) {
      rows.push({ id: row.key, parentId, expanded: row.open });
      if (row.children) visit(row.children, row.key);
    }
  };
  visit(tree, null);
  return rows;
}

/** Rows under a row that are on screen, for deciding whether opening it moves. */
export const countRows = (rows: readonly LibraryRow[] = []): number => rows.reduce((n, r) => n + 1 + countRows(r.children), 0);

/**
 * Where the focus goes when its row is gone: the row that took its place, else the one above. `before` are the rows as they were.
 */
export function rowAfter(before: readonly VisibleTreeRow[], now: readonly VisibleTreeRow[], id: string): string | undefined {
  const at = before.findIndex((r) => r.id === id);
  const left = new Set(now.map((r) => r.id));
  const next = before.slice(at + 1).find((r) => left.has(r.id)) ?? before.slice(0, Math.max(0, at)).reverse().find((r) => left.has(r.id));
  return (next ?? now[0])?.id;
}
