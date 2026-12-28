import { storedHome } from "./library/projects";
import { newId } from "./ids";
import { withAuthDefaults } from "./request";
import { isArray, load } from "./storage";
import { isHttpMethod, type KeyValue, type RequestDef, type ResponseResult } from "./types";

/**
 * Saved requests live in collections. A collection holds folders and requests,
 * and folders can nest. Each saved request can keep any number of examples:
 * named variants of the request (different params, headers or body) with an
 * optional sample response.
 *
 * Ids are unique across the whole tree: collection, folder, request and example
 * ids never clash, so one id is enough to find any node.
 */

/** Local storage key for the saved collections. */
export const COLLECTIONS_KEY = "rest-runner.collections";
/** Old flat list of saved requests; read once to migrate into collections. */
const SAVED_KEY = "rest-runner.saved";

export interface SampleResponse {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: string;
}

/** A request definition as it was sent, with the response it got. */
export interface SentSample {
  def: RequestDef;
  response: ResponseResult;
}

/** A named variant of a saved request. `request.id` equals the example's `id`. */
export interface RequestExample {
  id: string;
  name: string;
  request: RequestDef;
  response?: SampleResponse;
}

export interface RequestNode {
  kind: "request";
  /** Same as request.id. */
  id: string;
  request: RequestDef;
  examples: RequestExample[];
}

export interface FolderNode {
  kind: "folder";
  id: string;
  name: string;
  items: TreeNode[];
}

export type TreeNode = FolderNode | RequestNode;

export interface Collection {
  id: string;
  /** The project it lives in. The library store sees to it that every saved item has one that exists. */
  projectId?: string;
  name: string;
  items: TreeNode[];
}

/** Where a new item goes: the top of a collection (folderId null) or inside a folder. */
export interface Destination {
  collectionId: string;
  folderId: string | null;
}

/** A saved request with where it sits, for pickers and lists. */
export interface RequestEntry {
  collectionId: string;
  collectionName: string;
  /** Folder names from the collection down to the request. */
  folderPath: string[];
  request: RequestDef;
  examples: RequestExample[];
}

export type Located =
  | { kind: "collection"; collection: Collection }
  | { kind: "folder"; collection: Collection; folder: FolderNode; path: FolderNode[] }
  | { kind: "request"; collection: Collection; node: RequestNode; path: FolderNode[] }
  | { kind: "example"; collection: Collection; node: RequestNode; example: RequestExample; path: FolderNode[] };

export const DEFAULT_COLLECTION_NAME = "My requests";

export function newCollection(name: string): Collection {
  return { id: newId(), name, items: [] };
}

export function newFolder(name: string): FolderNode {
  return { kind: "folder", id: newId(), name, items: [] };
}

export function requestNode(request: RequestDef, examples: RequestExample[] = []): RequestNode {
  return { kind: "request", id: request.id, request, examples };
}

export function sampleFromResponse(res: ResponseResult): SampleResponse {
  return { status: res.status, statusText: res.statusText, headers: res.headers, body: res.body };
}

/** What a new example holds: the sent request with its response, or without a sample the editor's request alone. */
export function exampleContent(editor: RequestDef, sample: SentSample | null): { request: RequestDef; response?: SampleResponse } {
  return sample ? { request: sample.def, response: sampleFromResponse(sample.response) } : { request: editor };
}

/** True when the two definitions would not send the same request. Ids, names, unused rows and other body types do not count. */
export function requestDiffers(a: RequestDef, b: RequestDef): boolean {
  return JSON.stringify(sendFields(a)) !== JSON.stringify(sendFields(b));
}

function sendFields(def: RequestDef): unknown[] {
  const rows = (list: KeyValue[]) => list.filter((r) => r.enabled && r.key.trim() !== "").map((r) => [r.key, r.value]);
  const auth = withAuthDefaults(def.auth);
  const body =
    def.bodyMode === "json" || def.bodyMode === "text" ? def.body
    : def.bodyMode === "urlencoded" ? rows(def.formBody)
    : def.bodyMode === "graphql" ? [def.body, def.graphqlVariables ?? "", def.graphqlOperationName ?? "", def.graphqlErrorsFail !== false]
    : null;
  return [
    def.method,
    def.url,
    rows(def.params),
    rows(def.headers),
    def.bodyMode,
    body,
    Object.entries(auth).sort(([x], [y]) => x.localeCompare(y)),
    def.preScript ?? "",
    def.postScript ?? "",
    def.noCertificate ?? false,
  ];
}

/** Turns the old flat list of saved requests into one collection. */
export function migrateSavedRequests(saved: RequestDef[]): Collection[] {
  if (saved.length === 0) return [];
  return [{ ...newCollection(DEFAULT_COLLECTION_NAME), items: saved.map((r) => requestNode(r)) }];
}

/** Finds any node by id. */
export function locate(collections: Collection[], id: string): Located | null {
  for (const collection of collections) {
    if (collection.id === id) return { kind: "collection", collection };
    const found = locateIn(collection, collection.items, id, []);
    if (found) return found;
  }
  return null;
}

function locateIn(collection: Collection, items: TreeNode[], id: string, path: FolderNode[]): Located | null {
  for (const item of items) {
    if (item.kind === "folder") {
      if (item.id === id) return { kind: "folder", collection, folder: item, path };
      const found = locateIn(collection, item.items, id, [...path, item]);
      if (found) return found;
    } else {
      if (item.id === id) return { kind: "request", collection, node: item, path };
      const example = item.examples.find((e) => e.id === id);
      if (example) return { kind: "example", collection, node: item, example, path };
    }
  }
  return null;
}

/** Every saved request in tree order, with its collection and folder path. */
export function listRequests(collections: Collection[]): RequestEntry[] {
  const out: RequestEntry[] = [];
  const walk = (c: Collection, items: TreeNode[], path: string[]) => {
    for (const item of items) {
      if (item.kind === "folder") walk(c, item.items, [...path, item.name]);
      else out.push({ collectionId: c.id, collectionName: c.name, folderPath: path, request: item.request, examples: item.examples });
    }
  };
  for (const c of collections) walk(c, c.items, []);
  return out;
}

/** All requests and examples in a list of nodes, flattened (used for counts and id checks). */
function allIds(items: TreeNode[]): string[] {
  return items.flatMap((i) => (i.kind === "folder" ? [i.id, ...allIds(i.items)] : [i.id, ...i.examples.map((e) => e.id)]));
}

/** The expanded ids that still exist, so deleted collections and folders are not remembered forever. */
export function existingExpanded(expanded: Iterable<string>, collections: Collection[]): string[] {
  const ids = new Set(collections.flatMap((c) => [c.id, ...allIds(c.items)]));
  return [...expanded].filter((id) => ids.has(id));
}

// ---- Immutable tree edits -------------------------------------------------

function mapItems(items: TreeNode[], fn: (node: TreeNode) => TreeNode | null): TreeNode[] {
  const out: TreeNode[] = [];
  for (const item of items) {
    const mapped = fn(item);
    if (mapped === null) continue;
    out.push(mapped.kind === "folder" ? { ...mapped, items: mapItems(mapped.items, fn) } : mapped);
  }
  return out;
}

/** Applies fn to every node in every collection; return null to remove a node. */
function mapTree(collections: Collection[], fn: (node: TreeNode) => TreeNode | null): Collection[] {
  return collections.map((c) => ({ ...c, items: mapItems(c.items, fn) }));
}

/** Adds nodes at a destination (end of the collection or folder). */
export function insertAt(collections: Collection[], dest: Destination, nodes: TreeNode[]): Collection[] {
  return collections.map((c) => {
    if (c.id !== dest.collectionId) return c;
    if (dest.folderId === null) return { ...c, items: [...c.items, ...nodes] };
    return {
      ...c,
      items: mapItems(c.items, (n) => (n.kind === "folder" && n.id === dest.folderId ? { ...n, items: [...n.items, ...nodes] } : n)),
    };
  });
}

/** Replaces a saved request's definition, keeping its examples. */
export function updateRequest(collections: Collection[], def: RequestDef): Collection[] {
  return mapTree(collections, (n) => (n.kind === "request" && n.id === def.id ? { ...n, request: def } : n));
}

/** Replaces an example's request (and name from it), keeping its sample response. */
export function updateExample(collections: Collection[], def: RequestDef): Collection[] {
  return mapTree(collections, (n) =>
    n.kind === "request" && n.examples.some((e) => e.id === def.id)
      ? { ...n, examples: n.examples.map((e) => (e.id === def.id ? { ...e, name: def.name, request: def } : e)) }
      : n,
  );
}

/** Adds an example to a saved request. The example gets fresh ids. */
export function addExample(
  collections: Collection[],
  requestId: string,
  name: string,
  def: RequestDef,
  response?: SampleResponse,
): { collections: Collection[]; example: RequestExample } {
  const id = newId();
  const example: RequestExample = { id, name, request: { ...cloneRequest(def, id), name }, ...(response ? { response } : {}) };
  const next = mapTree(collections, (n) => (n.kind === "request" && n.id === requestId ? { ...n, examples: [...n.examples, example] } : n));
  return { collections: next, example };
}

/** Sets or clears an example's sample response. */
export function setExampleResponse(collections: Collection[], exampleId: string, response: SampleResponse | undefined): Collection[] {
  return mapTree(collections, (n) => {
    if (n.kind !== "request" || !n.examples.some((e) => e.id === exampleId)) return n;
    return {
      ...n,
      examples: n.examples.map((e) => {
        if (e.id !== exampleId) return e;
        const copy: RequestExample = { ...e, response };
        if (!response) delete copy.response;
        return copy;
      }),
    };
  });
}

/** Replaces an example's request and sample response together, keeping its id and name. */
export function setExampleSample(collections: Collection[], exampleId: string, sample: SentSample): Collection[] {
  return mapTree(collections, (n) => {
    if (n.kind !== "request" || !n.examples.some((e) => e.id === exampleId)) return n;
    return {
      ...n,
      examples: n.examples.map((e) =>
        e.id === exampleId ? { ...e, request: { ...cloneRequest(sample.def, e.id), name: e.name }, response: sampleFromResponse(sample.response) } : e,
      ),
    };
  });
}

/** Renames a collection, folder, request or example. */
export function rename(collections: Collection[], id: string, name: string): Collection[] {
  return collections.map((c) => {
    if (c.id === id) return { ...c, name };
    return {
      ...c,
      items: mapItems(c.items, (n) => {
        if (n.id === id) return n.kind === "folder" ? { ...n, name } : { ...n, request: { ...n.request, name } };
        if (n.kind === "request" && n.examples.some((e) => e.id === id)) {
          return { ...n, examples: n.examples.map((e) => (e.id === id ? { ...e, name, request: { ...e.request, name } } : e)) };
        }
        return n;
      }),
    };
  });
}

/** Removes a collection, folder (with its contents), request (with its examples) or example. */
export function remove(collections: Collection[], id: string): Collection[] {
  return mapTree(
    collections.filter((c) => c.id !== id),
    (n) => {
      if (n.id === id) return null;
      if (n.kind === "request" && n.examples.some((e) => e.id === id)) return { ...n, examples: n.examples.filter((e) => e.id !== id) };
      return n;
    },
  );
}

/** Undo of an import: removes its requests, then each folder or collection it made (inner first) that nothing else was put in. */
export function removeImported(collections: Collection[], requestIds: readonly string[], containerIds: readonly string[]): Collection[] {
  const without = requestIds.reduce(remove, collections);
  return containerIds.reduce((acc, id) => {
    const at = locate(acc, id);
    const items = at?.kind === "collection" ? at.collection.items : at?.kind === "folder" ? at.folder.items : null;
    return items?.length === 0 ? remove(acc, id) : acc;
  }, without);
}

const idsIn = (items: TreeNode[]): string[] => items.flatMap((n) => (n.kind === "folder" ? idsIn(n.items) : [n.id, ...n.examples.map((e) => e.id)]));

/** What an Undo puts back: without the requests and examples that are saved again somewhere by now. The newer ones stay. */
function withoutSaved(items: TreeNode[], saved: ReadonlySet<string>): TreeNode[] {
  if (!idsIn(items).some((id) => saved.has(id))) return items;
  return items.flatMap((n): TreeNode[] => {
    if (n.kind === "folder") return [{ ...n, items: withoutSaved(n.items, saved) }];
    return saved.has(n.id) ? [] : [{ ...n, examples: n.examples.filter((e) => !saved.has(e.id)) }];
  });
}

/** A request that was saved again since stays as it is, and gets back the examples that were deleted with the old one. */
function returnExamples(collections: Collection[], deleted: TreeNode[], saved: ReadonlySet<string>): Collection[] {
  const lost = new Map<string, RequestExample[]>();
  const find = (items: TreeNode[]): void => items.forEach((n) => {
    if (n.kind === "folder") return find(n.items);
    const examples = saved.has(n.id) ? n.examples.filter((e) => !saved.has(e.id)) : [];
    if (examples.length > 0) lost.set(n.id, examples);
  });
  find(deleted);
  if (lost.size === 0) return collections;
  const add = (items: TreeNode[]): TreeNode[] =>
    items.map((n) => (n.kind === "folder" ? { ...n, items: add(n.items) } : lost.has(n.id) ? { ...n, examples: [...n.examples, ...lost.get(n.id)!] } : n));
  return collections.map((c) => ({ ...c, items: add(c.items) }));
}

/**
 * Like `remove`, but also returns a function that puts the item back where it was
 * (same parent, same position) in whatever the collections look like by then. A request that was saved again
 * since is not put back a second time.
 * Used for Undo; returns null when the id isn't there.
 */
export function removeWithRestore(collections: Collection[], id: string): { collections: Collection[]; restore: (current: Collection[]) => Collection[] } | null {
  const found = locate(collections, id);
  if (!found) return null;
  const next = remove(collections, id);
  const savedIn = (cur: Collection[]) => new Set(cur.flatMap((c) => idsIn(c.items)));
  const insertInto = (items: TreeNode[], parentId: string | null, index: number, node: TreeNode, collectionItems: TreeNode[]): TreeNode[] => {
    const put = (list: TreeNode[]) => (list.some((x) => x.id === node.id) ? list : [...list.slice(0, index), node, ...list.slice(index)]);
    if (parentId === null) return put(items);
    let placed = false;
    const walk = (list: TreeNode[]): TreeNode[] =>
      list.map((n) => {
        if (n.kind !== "folder") return n;
        if (n.id === parentId) {
          placed = true;
          return { ...n, items: put(n.items) };
        }
        return { ...n, items: walk(n.items) };
      });
    const out = walk(items);
    // The folder is gone too: put the item at the top of the collection instead.
    return placed ? out : [...collectionItems, node];
  };

  if (found.kind === "collection") {
    const index = collections.findIndex((c) => c.id === id);
    const collection = found.collection;
    return {
      collections: next,
      restore: (cur) => {
        if (cur.some((c) => c.id === id)) return cur;
        const saved = savedIn(cur);
        const back = { ...collection, items: withoutSaved(collection.items, saved) };
        return returnExamples([...cur.slice(0, index), back, ...cur.slice(index)], collection.items, saved);
      },
    };
  }
  if (found.kind === "example") {
    const index = found.node.examples.findIndex((e) => e.id === id);
    const example = found.example;
    const requestId = found.node.id;
    const addBack = (items: TreeNode[]): TreeNode[] =>
      items.map((n) => {
        if (n.kind === "folder") return { ...n, items: addBack(n.items) };
        if (n.id !== requestId || n.examples.some((e) => e.id === id)) return n;
        return { ...n, examples: [...n.examples.slice(0, index), example, ...n.examples.slice(index)] };
      });
    return { collections: next, restore: (cur) => (savedIn(cur).has(id) ? cur : cur.map((c) => ({ ...c, items: addBack(c.items) }))) };
  }
  const node: TreeNode = found.kind === "folder" ? found.folder : found.node;
  const path = found.path;
  const parentId = path.length ? path[path.length - 1].id : null;
  const siblings = parentId === null ? found.collection.items : path[path.length - 1].items;
  const index = siblings.findIndex((x) => x.id === id);
  const collectionId = found.collection.id;
  return {
    collections: next,
    restore: (cur) => {
      const saved = savedIn(cur);
      const [back] = withoutSaved([node], saved);
      return returnExamples(back ? cur.map((c) => (c.id === collectionId ? { ...c, items: insertInto(c.items, parentId, index, back, c.items) } : c)) : cur, [node], saved);
    },
  };
}

/** A deep copy of a request whose params, headers and form rows have their own ids. */
function cloneRequest(def: RequestDef, id: string): RequestDef {
  const copy = structuredClone(def);
  const rows = (list: KeyValue[]) => list.map((r) => ({ ...r, id: newId() }));
  return { ...copy, id, params: rows(copy.params), headers: rows(copy.headers), formBody: rows(copy.formBody ?? []) };
}

/** The request each copy was made of, so that what is stored beside a request (its rows) can be copied too. */
const copiedFrom = new WeakMap<RequestDef, string>();

/** The id of the request this one is a copy of. Answers once, and only in the session that made the copy. */
export function takeCopySource(copy: RequestDef): string | undefined {
  const from = copiedFrom.get(copy);
  copiedFrom.delete(copy);
  return from;
}

/** Deep copy of a node with new ids throughout. */
export function cloneWithNewIds(node: TreeNode): TreeNode {
  if (node.kind === "folder") return { ...node, id: newId(), items: node.items.map(cloneWithNewIds) };
  const id = newId();
  const request = cloneRequest(node.request, id);
  copiedFrom.set(request, node.id);
  return {
    kind: "request",
    id,
    request,
    examples: node.examples.map((e) => {
      const eid = newId();
      return { ...structuredClone(e), id: eid, request: cloneRequest(e.request, eid) };
    }),
  };
}

/** Copies a folder, request or example and places the copy right after the original. Returns the copy's id. */
export function duplicate(collections: Collection[], id: string): { collections: Collection[]; newId: string | null } {
  const found = locate(collections, id);
  if (!found || found.kind === "collection") return { collections, newId: null };
  if (found.kind === "example") {
    const r = addExample(collections, found.node.id, `${found.example.name} copy`, found.example.request, found.example.response);
    return { collections: r.collections, newId: r.example.id };
  }
  const original = found.kind === "folder" ? found.folder : found.node;
  const copy = cloneWithNewIds(original);
  if (copy.kind === "folder") copy.name = `${copy.name} copy`;
  else copy.request.name = `${copy.request.name} copy`;
  const insertAfter = (items: TreeNode[]): TreeNode[] =>
    items.flatMap((n) => {
      if (n.id === id) return [n, copy];
      return [n.kind === "folder" ? { ...n, items: insertAfter(n.items) } : n];
    });
  return { collections: collections.map((c) => ({ ...c, items: insertAfter(c.items) })), newId: copy.id };
}

/** True if a folder or request can be moved to the destination (a folder cannot go inside itself). */
export function canMove(collections: Collection[], id: string, dest: Destination): boolean {
  const found = locate(collections, id);
  if (!found || (found.kind !== "folder" && found.kind !== "request")) return false;
  if (dest.folderId === null) return true;
  if (found.kind === "folder") return dest.folderId !== id && !allIds(found.folder.items).includes(dest.folderId);
  return true;
}

/** Moves a folder or request to the end of another collection or folder. */
export function move(collections: Collection[], id: string, dest: Destination): Collection[] {
  if (!canMove(collections, id, dest)) return collections;
  const found = locate(collections, id)!;
  const node = found.kind === "folder" ? found.folder : (found as Extract<Located, { kind: "request" }>).node;
  return insertAt(remove(collections, id), dest, [node]);
}

/** Every place a new item can go, as labels like "Collection / Folder / Sub". */
export function destinations(collections: Collection[]): { dest: Destination; label: string; depth: number }[] {
  const out: { dest: Destination; label: string; depth: number }[] = [];
  const walk = (c: Collection, items: TreeNode[], label: string, depth: number) => {
    for (const item of items) {
      if (item.kind !== "folder") continue;
      const l = `${label} / ${item.name}`;
      out.push({ dest: { collectionId: c.id, folderId: item.id }, label: l, depth });
      walk(c, item.items, l, depth + 1);
    }
  };
  for (const c of collections) {
    out.push({ dest: { collectionId: c.id, folderId: null }, label: c.name, depth: 0 });
    walk(c, c.items, c.name, 1);
  }
  return out;
}

/** Counts the requests in a list of nodes, including those in sub-folders. */
export function countRequests(items: TreeNode[]): number {
  return items.reduce((n, i) => n + (i.kind === "folder" ? countRequests(i.items) : 1), 0);
}

// ---- Loading and validating ----------------------------------------------

function isRequestDef(x: unknown): x is RequestDef {
  const r = x as RequestDef;
  return !!r && typeof r.id === "string" && typeof r.url === "string" && isHttpMethod(r.method) && Array.isArray(r.headers) && Array.isArray(r.params);
}

function cleanNode(x: unknown): TreeNode | null {
  const n = x as TreeNode;
  if (!n || typeof n !== "object") return null;
  if (n.kind === "folder" && typeof n.id === "string") {
    return { kind: "folder", id: n.id, name: typeof n.name === "string" ? n.name : "Folder", items: cleanItems(n.items) };
  }
  if (n.kind === "request" && isRequestDef(n.request)) {
    const examples = (Array.isArray(n.examples) ? n.examples : [])
      .filter((e) => e && typeof e.id === "string" && isRequestDef(e.request))
      .map((e) => ({ ...e, name: typeof e.name === "string" ? e.name : "Example", request: { ...e.request, id: e.id } }));
    return { kind: "request", id: n.request.id, request: n.request, examples };
  }
  return null;
}

function cleanItems(items: unknown): TreeNode[] {
  return Array.isArray(items) ? items.map(cleanNode).filter((n): n is TreeNode => n !== null) : [];
}

/** Keeps only well-formed collections and nodes (for loading from storage or a file). */
export function cleanCollections(x: unknown): Collection[] {
  if (!Array.isArray(x)) return [];
  return x
    .filter((c) => c && typeof c.id === "string")
    .map((c) => ({ id: c.id, name: typeof c.name === "string" ? c.name : "Collection", ...storedHome(c), items: cleanItems(c.items) }));
}

export function loadCollections(): Collection[] {
  const stored = load<unknown>(COLLECTIONS_KEY, null);
  if (stored !== null) return cleanCollections(stored);
  return migrateSavedRequests(load<unknown[]>(SAVED_KEY, [], isArray).filter(isRequestDef));
}

export { isRequestDef };
