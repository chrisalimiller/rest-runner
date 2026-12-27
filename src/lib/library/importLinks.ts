import { cleanCollections, locate, newCollection, newFolder, type Collection, type FolderNode, type RequestExample, type RequestNode, type TreeNode } from "../collections";
import { completeRequest } from "../defaults";
import type { Flow } from "../flows/types";
import { newId } from "../ids";
import { withoutHome } from "./projects";
import { migrateCase, requestFinder, type FindRequest } from "../testing/caseRequest";
import { differingParts, sameRequest } from "../testing/requestSame";
import { isWholeCase, type ImportedSuite } from "../testing/suites";
import type { SavedSuite } from "../testing/types";
import type { Tool } from "../tools/types";

// Each file needs its own map because exports can reuse ids.
export interface FileIds {
  requests: Map<string, string>;
  suites: Map<string, string>;
}
export const newFileIds = (): FileIds => ({ requests: new Map(), suites: new Map() });

const norm = (s: string) => s.trim().toLowerCase();

function nodeIds(items: TreeNode[]): string[] {
  return items.flatMap((i) => (i.kind === "folder" ? [i.id, ...nodeIds(i.items)] : [i.id, ...i.examples.map((e) => e.id)]));
}
export const idsIn = (collections: Collection[]): Set<string> => new Set(collections.flatMap((c) => [c.id, ...nodeIds(c.items)]));

const note = (ids: FileIds, from: string, to: string) => {
  // Twice in one file: links mean the first, as everywhere.
  if (!ids.requests.has(from)) ids.requests.set(from, to);
};

function landExample(e: RequestExample, id: string, ids: FileIds): RequestExample {
  note(ids, e.id, id);
  return { ...e, id, request: { ...e.request, id } };
}

/** The file's nodes as they are added here. An id that is in use gets a new one; `fresh` gives every node a new one. */
export function landNodes(items: TreeNode[], used: Set<string>, ids: FileIds, fresh = false): TreeNode[] {
  const take = (id: string) => {
    const next = fresh || used.has(id) ? newId() : id;
    used.add(next);
    return next;
  };
  return items.map((n): TreeNode => {
    const id = take(n.id);
    if (n.kind === "folder") return { ...n, id, items: landNodes(n.items, used, ids, fresh) };
    note(ids, n.id, id);
    return { ...n, id, request: { ...n.request, id }, examples: n.examples.map((e) => landExample(e, take(e.id), ids)) };
  });
}

/** The file's version of a request that is here. It keeps its id, and its examples keep theirs. */
function updateNode(old: RequestNode, node: RequestNode, used: Set<string>, ids: FileIds): RequestNode {
  note(ids, node.id, old.id);
  const free = [...old.examples];
  const claim = (test: (e: RequestExample) => boolean) => {
    const at = free.findIndex(test);
    return at < 0 ? null : free.splice(at, 1)[0].id;
  };
  const byId = node.examples.map((e) => claim((x) => x.id === e.id));
  const examples = node.examples.map((e, i) => {
    const id = byId[i] ?? claim((x) => norm(x.name) === norm(e.name)) ?? (used.has(e.id) ? newId() : e.id);
    used.add(id);
    return landExample(e, id, ids);
  });
  return { ...old, request: { ...node.request, id: old.id }, examples };
}

const sameLooks = (a: RequestNode, b: RequestNode) => norm(a.request.name) === norm(b.request.name) && a.request.method === b.request.method && a.request.url === b.request.url;

/** Merges a file's collection into the one here. A request is matched by id anywhere in it, then by name, method and URL in the same folder, and each one here at most once. */
export function mergeNodes(existing: TreeNode[], incoming: TreeNode[], used: Set<string>, ids: FileIds): TreeNode[] {
  const requestsIn = (items: TreeNode[]): RequestNode[] => items.flatMap((i) => (i.kind === "folder" ? requestsIn(i.items) : [i]));
  const here = new Map(requestsIn(existing).map((r) => [r.id, r]));
  const taken = new Set(requestsIn(incoming).map((r) => r.id).filter((id) => here.has(id)));
  const updates = new Map<string, RequestNode>();
  const merge = (into: TreeNode[], from: TreeNode[]): TreeNode[] => {
    const out = [...into];
    for (const node of from) {
      if (node.kind === "folder") {
        const i = out.findIndex((x) => x.kind === "folder" && norm(x.name) === norm(node.name));
        if (i >= 0) {
          const folder = out[i] as FolderNode;
          out[i] = { ...folder, items: merge(folder.items, node.items) };
          continue;
        }
        const items = merge([], node.items);
        if (items.length > 0 || node.items.length === 0) out.push({ ...landNodes([{ ...node, items: [] }], used, ids)[0], items } as FolderNode);
        continue;
      }
      let old = updates.has(node.id) ? undefined : here.get(node.id);
      old ??= out.find((x): x is RequestNode => x.kind === "request" && here.has(x.id) && !taken.has(x.id) && sameLooks(x, node));
      if (!old) {
        out.push(...landNodes([node], used, ids));
        continue;
      }
      taken.add(old.id);
      updates.set(old.id, updateNode(old, node, used, ids));
    }
    return out;
  };
  const put = (items: TreeNode[]): TreeNode[] => items.map((n) => (n.kind === "folder" ? { ...n, items: put(n.items) } : (updates.get(n.id) ?? n)));
  return put(merge(existing, incoming));
}

/** A saved request that a suite, flow or tool in the file uses, with where it sat so the import can put it back in the same place. */
export interface ExportedRequest {
  collectionName: string;
  folderPath: string[];
  node: RequestNode;
}

export function requestsForFile(ids: Iterable<string>, collections: Collection[]): ExportedRequest[] {
  const out = new Map<string, ExportedRequest>();
  for (const id of ids) {
    const found = locate(collections, id);
    if (!found || (found.kind !== "request" && found.kind !== "example")) continue;
    out.set(found.node.id, { collectionName: found.collection.name, folderPath: found.path.map((p) => p.name), node: found.node });
  }
  return [...out.values()];
}

export const linkedRequestIds = (suites: readonly SavedSuite[]): string[] => suites.flatMap((s) => s.cases.flatMap((c) => (c.request.kind === "linked" ? [c.request.requestId] : [])));

export function cleanCarried(input: unknown): ExportedRequest[] {
  return (Array.isArray(input) ? (input as Partial<ExportedRequest>[]) : []).flatMap((r) => {
    if (!r || typeof r !== "object") return [];
    const [node] = cleanCollections([{ id: "import", name: "import", items: [r.node] }])[0].items;
    if (!node || node.kind !== "request") return [];
    return [
      {
        collectionName: typeof r.collectionName === "string" && r.collectionName ? r.collectionName : "Imported requests",
        folderPath: Array.isArray(r.folderPath) ? r.folderPath.filter((p): p is string => typeof p === "string") : [],
        node: { ...node, request: completeRequest(node.request) ?? node.request, examples: node.examples.map((e) => ({ ...e, request: completeRequest(e.request) ?? e.request })) },
      },
    ];
  });
}

export const carriedFinder = (requests: readonly ExportedRequest[]): FindRequest => requestFinder([{ id: "", name: "", items: requests.map((r) => r.node) }]);

/** Which saved requests imported items point at. A flow step or a tool call sends the request as it is here; a case can keep its own version of a part. */
export interface Uses {
  sent: Set<string>;
  linked: Set<string>;
}
export function usesOf(items: { suites?: readonly ImportedSuite[]; flows?: readonly Flow[]; tools?: readonly Tool[] }): Uses {
  const flowRequests = (items.flows ?? []).flatMap((f) => f.nodes.flatMap((n) => (n.type === "run-request" ? [n.requestId] : [])));
  const linked = (items.suites ?? []).flatMap((s) => s.cases.flatMap((c) => (isWholeCase(c) && c.sourceRequestId ? [c.sourceRequestId] : [])));
  return { sent: new Set([...flowRequests, ...(items.tools ?? []).flatMap((t) => t.calls.map((c) => c.requestId))]), linked: new Set(linked) };
}

/**
 * Brings in the requests that came along with a file's suites, flows and tools. They are not a collection: each is matched by id.
 * One that is here is updated when a step or call sends it, and keeps the examples the file does not have. When only cases link to it,
 * it stays as it is, and the cases keep the difference. `others` holds the ids that other files of the same import use.
 * `beside` holds those that items use which land beside what is here: one that would send something else lands beside the one here too.
 * `updated` also counts the requests that were the same. `kept` counts those that stay and differ from what a case in the file links to.
 */
export function landCarried(collections: Collection[], requests: readonly ExportedRequest[], uses: Uses, ids: FileIds, others: ReadonlySet<string> = new Set(), beside: ReadonlySet<string> = new Set()): { collections: Collection[]; added: number; updated: number; changed: number; kept: number } {
  const used = idsIn(collections);
  let next = collections;
  let added = 0;
  let updated = 0;
  let changed = 0;
  let kept = 0;
  for (const r of requests) {
    const all = [r.node.id, ...r.node.examples.map((e) => e.id)];
    const sent = all.some((id) => uses.sent.has(id));
    if (!sent && !all.some((id) => uses.linked.has(id))) continue;
    const at = locate(next, r.node.id);
    const here = at?.kind === "request" ? at.node : null;
    const apart = all.some((id) => beside.has(id));
    const versions = (id: string) => [here, r.node].map((n) => (n?.id === id ? n.request : n?.examples.find((e) => e.id === id)?.request));
    const same = (id: string) => {
      const [a, b] = versions(id);
      return !!a && !!b && sameRequest(a, b);
    };
    const sendsOther = (id: string) => {
      const [a, b] = versions(id);
      return !!b && (!a || differingParts(a, b).length > 0);
    };
    if (here && (!sent || (apart && all.every((id) => !uses.sent.has(id) || same(id))))) {
      for (const id of all) note(ids, id, id);
      if (all.some((id) => uses.linked.has(id) && sendsOther(id))) kept += 1;
      continue;
    }
    if (here && !apart && (!others.has(here.id) || JSON.stringify(here) === JSON.stringify(r.node))) {
      const file = updateNode(here, r.node, used, ids);
      const node = { ...file, examples: [...file.examples, ...here.examples.filter((e) => !file.examples.some((x) => x.id === e.id))] };
      if (JSON.stringify(node) !== JSON.stringify(here)) changed += 1;
      next = replaceNode(next, node);
      updated += 1;
      continue;
    }
    next = addByPath(next, r.collectionName, r.folderPath, landNodes([r.node], used, ids)[0] as RequestNode);
    added += 1;
  }
  return { collections: next, added, updated, changed, kept };
}

/** For an import summary. `cases` names whose cases they are. */
export const describeKept = (kept: number, cases: string): string =>
  `Left ${kept} ${kept === 1 ? "request here as it is" : "requests here as they are"}. ${cases} keep what is different.`;

function addByPath(collections: Collection[], collectionName: string, folderPath: string[], node: RequestNode): Collection[] {
  const list = [...collections];
  let ci = list.findIndex((c) => c.name === collectionName);
  if (ci === -1) {
    list.push(newCollection(collectionName));
    ci = list.length - 1;
  }
  const add = (items: TreeNode[], path: string[]): TreeNode[] => {
    if (path.length === 0) return [...items, node];
    const [head, ...rest] = path;
    const i = items.findIndex((x) => x.kind === "folder" && x.name === head);
    if (i === -1) return [...items, { ...newFolder(head), items: add([], rest) }];
    const folder = items[i] as FolderNode;
    return items.map((x, j) => (j === i ? { ...folder, items: add(folder.items, rest) } : x));
  };
  list[ci] = { ...list[ci], items: add(list[ci].items, folderPath) };
  return list;
}

function replaceNode(collections: Collection[], node: RequestNode): Collection[] {
  const walk = (items: TreeNode[]): TreeNode[] => items.map((i) => (i.kind === "folder" ? { ...i, items: walk(i.items) } : i.id === node.id ? node : i));
  return collections.map((c) => ({ ...c, items: walk(c.items) }));
}

/** An imported suite in its stored form. Each case is linked to what its request became here, and sends what it sent where it came from. */
export function linkImportedSuite(suite: ImportedSuite, ids: FileIds, find: FindRequest): SavedSuite {
  const landed = (id: string) => ids.requests.get(id) ?? id;
  return {
    ...suite,
    cases: suite.cases.map((c) => {
      if (isWholeCase(c)) return migrateCase({ ...c, sourceRequestId: c.sourceRequestId && landed(c.sourceRequestId) }, find);
      return { ...c, request: c.request.kind === "linked" ? { ...c.request, requestId: landed(c.request.requestId) } : c.request };
    }),
  };
}

export function linkImportedFlow(flow: Flow, ids: FileIds): Flow {
  return {
    ...flow,
    nodes: flow.nodes.map((n) => {
      if (n.type === "run-request") return { ...n, requestId: ids.requests.get(n.requestId) ?? n.requestId };
      if (n.type === "run-case" || n.type === "run-suite") return { ...n, suiteId: ids.suites.get(n.suiteId) ?? n.suiteId };
      return n;
    }),
  };
}

export const linkImportedTool = (tool: Tool, ids: FileIds): Tool => ({ ...tool, calls: tool.calls.map((c) => ({ ...c, requestId: ids.requests.get(c.requestId) ?? c.requestId })) });

/** By id. A new item has no project of its own yet, whatever its file says: the library store gives it one. */
export function mergeById<T extends { id: string; projectId?: string }>(current: T[], incoming: T[]): { list: T[]; added: number; replaced: number } {
  const list = [...current];
  let added = 0;
  let replaced = 0;
  for (const item of incoming.map(withoutHome)) {
    const i = list.findIndex((x) => x.id === item.id);
    if (i === -1) {
      list.push(item);
      added += 1;
    } else {
      list[i] = item;
      replaced += 1;
    }
  }
  return { list, added, replaced };
}
