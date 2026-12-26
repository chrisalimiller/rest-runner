import { cloneWithNewIds, type Collection, type FolderNode, type RequestNode, type TreeNode } from "../collections";
import type { Flow } from "../flows/types";
import { newId } from "../ids";
import { uniqueName, type Resolution } from "../importFlow";
import type { Tool } from "../tools/types";
import { linkRequest, requestFinder, resolveCase, type SavedSuite } from "../testing/caseRequest";
import { settleLinks, type Settled } from "./links";

/**
 * PROTOTYPE for the beta plan, sections 2.3, 2.4 and traces 5: collections land first and give a map of ids,
 * then everything from the same file is rewritten through that file's map.
 */

export interface LinkWorkspace {
  collections: Collection[];
  suites: SavedSuite[];
  flows: Flow[];
  tools: Tool[];
}

/** One file, with the user's answer per item. A missing answer for a clash means the item is left out. */
export interface FileImport {
  file: LinkWorkspace;
  /** By item id. Not listed: import, and keep both on a clash. */
  answers?: Record<string, Resolution | "skip">;
}

const norm = (s: string) => s.trim().toLowerCase();

function idsOf(items: TreeNode[]): string[] {
  return items.flatMap((i) => (i.kind === "folder" ? [i.id, ...idsOf(i.items)] : [i.id, ...i.examples.map((e) => e.id)]));
}

/** Copies a node with new ids and notes each request's and example's new id. */
function copyNode(node: TreeNode, ids: Map<string, string>): TreeNode {
  const copy = cloneWithNewIds(node);
  const walk = (a: TreeNode, b: TreeNode) => {
    if (a.kind === "folder") return a.items.forEach((x, i) => walk(x, (b as FolderNode).items[i]));
    ids.set(a.id, b.id);
    a.examples.forEach((e, i) => ids.set(e.id, (b as RequestNode).examples[i].id));
  };
  walk(node, copy);
  return copy;
}

const sameLooks = (a: RequestNode, b: RequestNode) => norm(a.request.name) === norm(b.request.name) && a.request.method === b.request.method && a.request.url === b.request.url;

/** Like importFlow's merge, but each item here is matched at most once, by id before looks, and examples keep the ids they had here. */
function mergeItems(existing: TreeNode[], incoming: TreeNode[], ids: Map<string, string>): TreeNode[] {
  const out = [...existing];
  const taken = new Set<string>();
  const wantedById = new Set(incoming.filter((n) => existing.some((x) => x.kind === "request" && x.id === n.id)).map((n) => n.id));
  for (const node of incoming) {
    if (node.kind === "folder") {
      const i = out.findIndex((x) => x.kind === "folder" && norm(x.name) === norm(node.name));
      if (i >= 0) out[i] = { ...(out[i] as FolderNode), items: mergeItems((out[i] as FolderNode).items, node.items, ids) };
      else out.push(copyNode(node, ids));
      continue;
    }
    let i = out.findIndex((x) => x.kind === "request" && x.id === node.id);
    if (i < 0) i = out.findIndex((x) => x.kind === "request" && !taken.has(x.id) && !wantedById.has(x.id) && sameLooks(x, node));
    if (i < 0) {
      const copy = copyNode(node, ids);
      taken.add(copy.id);
      out.push(copy);
      continue;
    }
    const old = out[i] as RequestNode;
    taken.add(old.id);
    ids.set(node.id, old.id);
    const free = [...old.examples];
    const claim = (test: (e: RequestNode["examples"][number]) => boolean) => {
      const at = free.findIndex(test);
      return at < 0 ? null : free.splice(at, 1)[0].id;
    };
    const byId = new Map(node.examples.map((e) => [e.id, claim((x) => x.id === e.id)]));
    out[i] = {
      ...old,
      request: { ...structuredClone(node.request), id: old.id },
      examples: node.examples.map((e) => {
        const id = byId.get(e.id) ?? claim((x) => norm(x.name) === norm(e.name)) ?? newId();
        ids.set(e.id, id);
        return { ...structuredClone(e), id, request: { ...structuredClone(e.request), id } };
      }),
    };
  }
  return out;
}

function landCollection(here: Collection[], c: Collection, answer: Resolution, ids: Map<string, string>): Collection[] {
  const clash = here.find((x) => norm(x.name) === norm(c.name));
  if (clash && answer === "merge") return here.map((x) => (x === clash ? { ...x, items: mergeItems(x.items, c.items, ids) } : x));
  const others = clash && answer === "replace" ? here.filter((x) => x !== clash) : here;
  const used = new Set(others.flatMap((x) => [x.id, ...idsOf(x.items)]));
  // An id that is in use outside the replaced collection would be there twice (a request that was moved since the export).
  const fresh = (clash && answer === "keep-both") || [c.id, ...idsOf(c.items)].some((id) => used.has(id));
  const items = fresh ? c.items.map((n) => copyNode(n, ids)) : c.items;
  if (!fresh) for (const id of idsOf(items)) ids.set(id, id);
  if (clash && answer === "replace") return here.map((x) => (x === clash ? { ...x, items } : x));
  return [...here, { ...c, id: fresh ? newId() : c.id, name: uniqueName(c.name, new Set(here.map((x) => norm(x.name)))), items }];
}

/** Puts an item in its list and returns the id it got. */
function land<T extends { id: string; name: string }>(list: T[], item: T, answer: Resolution): { list: T[]; id: string } {
  const clash = list.find((x) => norm(x.name) === norm(item.name));
  if (clash && answer === "replace") return { list: list.map((x) => (x === clash ? { ...item, id: clash.id, name: clash.name } : x)), id: clash.id };
  const id = clash || list.some((x) => x.id === item.id) ? newId() : item.id;
  return { list: [...list, { ...item, id, name: uniqueName(item.name, new Set(list.map((x) => norm(x.name)))) }], id };
}

export function importLinked(current: LinkWorkspace, files: readonly FileImport[]): { workspace: LinkWorkspace; settled: Settled[]; missing: string[] } {
  let { collections, suites, flows, tools } = current;
  const answerFor = (f: FileImport, id: string) => f.answers?.[id] ?? "keep-both";

  // One map per file: two exports of the same workspace use the same ids for different versions.
  const maps = files.map((f) => {
    const ids = new Map<string, string>();
    for (const c of f.file.collections) {
      const answer = answerFor(f, c.id);
      if (answer !== "skip") collections = landCollection(collections, c, answer, ids);
    }
    return ids;
  });

  // Cases already here, against what is left. Done before the new ones are added.
  const s = settleLinks(current.collections, collections, suites);
  suites = s.suites;

  const find = requestFinder(collections);
  const missing: string[] = [];
  files.forEach((f, n) => {
    const ids = maps[n];
    const inFile = requestFinder(f.file.collections);
    const suiteIds = new Map<string, string>();
    for (const suite of f.file.suites) {
      const answer = answerFor(f, suite.id);
      if (answer === "skip") continue;
      const cases = suite.cases.map((c) => {
        if (c.request.kind === "own") return c;
        // Read against the file first, then linked to what landed. So a case sends what it sent where it came from,
        // also when its collection was not imported, or was merged into something else.
        const r = resolveCase(c, inFile);
        if (!r.ok) {
          missing.push(c.id);
          return c;
        }
        const landed = ids.get(c.request.requestId) ?? c.request.requestId;
        return { ...c, request: linkRequest(r.testCase.request, landed, find) };
      });
      const landed = land(suites, { ...suite, cases }, answer);
      suites = landed.list;
      suiteIds.set(suite.id, landed.id);
    }
    const request = (id: string) => ids.get(id) ?? id;
    for (const flow of f.file.flows) {
      const answer = answerFor(f, flow.id);
      if (answer === "skip") continue;
      const nodes = flow.nodes.map((x) =>
        x.type === "run-request" ? { ...x, requestId: request(x.requestId) } : x.type === "run-suite" || x.type === "run-case" ? { ...x, suiteId: suiteIds.get(x.suiteId) ?? x.suiteId } : x,
      );
      flows = land(flows, { ...flow, nodes }, answer).list;
    }
    for (const tool of f.file.tools) {
      const answer = answerFor(f, tool.id);
      if (answer !== "skip") tools = land(tools, { ...tool, calls: tool.calls.map((c) => ({ ...c, requestId: request(c.requestId) })) }, answer).list;
    }
  });
  return { workspace: { collections, suites, flows, tools }, settled: s.settled, missing };
}
