import { cleanCollections, locate, type Collection } from "../collections";
import { completeRequest } from "../defaults";
import type { Environment } from "../environments";
import { addByPath, mergeById, replaceNode, type ExportedRequest } from "../flows/flowFile";
import { validateImportedMethods } from "../importMethods";
import { redactCollectionsForStorage } from "../redactStorage";
import { containsGraphql } from "../graphql";
import { usesLayoutV6 } from "./layout";
import { toolUsesLists, toolUsesRows } from "./lists";
import { isMetaPath } from "./responseValue";
import { arriveTool } from "./environment";
import { cleanImportedTools, cleanTools } from "./tools";
import { cleanNeeds, cleanSamples, toolsNeeds, type ToolNeed, type ToolSample, type ToolsNeeds } from "./toolsShare";
import { expressionCallsFunction } from "./transforms";
import { V6_FORMATS, V6_INPUT_KINDS, type BlockField, type Paginate, type Tool } from "./types";

export const TOOLS_FILE_VERSION = 7;

export type ToolsVersion = 1 | 2 | 3 | 5 | 6 | 7;

/** File format for exporting tools together with the saved requests they use. Same shape and rules as the flows file. */
export interface ToolsFile {
  app: "rest-runner";
  kind: "tools";
  version: ToolsVersion | 4;
  exportedAt: string;
  tools: Tool[];
  requests: ExportedRequest[];
  /** The environment variables the requests need (names only, never values). Version 6. Missing when there are none. */
  needs?: ToolsNeeds;
  /** The last successful answer of each call, secrets masked. Version 6. Only when the exporter asked for them. */
  samples?: ToolSample[];
}

/** The saved requests the given tools call. A call to an example brings its whole request along. */
export function requestsUsedBy(tools: Tool[], collections: Collection[]): ExportedRequest[] {
  const out = new Map<string, ExportedRequest>();
  for (const t of tools) {
    for (const c of t.calls) {
      const found = locate(collections, c.requestId);
      if (!found || (found.kind !== "request" && found.kind !== "example")) continue;
      out.set(found.node.id, { collectionName: found.collection.name, folderPath: found.path.map((p) => p.name), node: found.node });
    }
  }
  return [...out.values()];
}

const pagePaths = (p: Paginate): string[] => [p.itemsPath, ...(p.kind === "next-link" ? [p.path] : p.kind === "cursor" ? [p.cursorPath] : [])];

/** Every response path a tool holds. One that starts with @status, @duration or @header. reads the response itself; an app that predates that reads it as a JSON key and shows a blank. */
function toolPaths(t: Tool): string[] {
  return [
    ...t.blocks.flatMap((b) => b.fields.map((f) => f.path)),
    ...t.calls.flatMap((c) => [
      ...Object.values(c.mappings).flatMap((m) => (m.call ? [m.call.path] : [])),
      ...(c.lists ?? []).flatMap((l) => [l.path, l.labelPath]),
      ...(c.pickRow ? [c.pickRow.listPath, c.pickRow.labelPath] : []),
      ...(c.paginate ? pagePaths(c.paginate) : []),
    ]),
  ];
}

const usesV5 = (t: Tool) =>
  t.blocks.some((b) => b.type === "text" || b.type === "image" || b.fields.some((f) => f.hidden)) ||
  t.calls.some((c) => c.paginate !== undefined || c.lists?.some((l) => (l.transforms?.length ?? 0) > 0)) ||
  toolPaths(t).some(isMetaPath);

/** Colour rules, history (`track`, `alert`), and the formats a version 5 app does not know. A format inside a Fields block's own table counts too. */
const fieldUsesV6 = (f: BlockField) =>
  (f.rules?.length ?? 0) > 0 ||
  f.track === true ||
  f.alert === true ||
  V6_FORMATS.includes(f.format) ||
  (f.list?.item?.kind === "rows" && f.list.item.columns.some((c) => V6_FORMATS.includes(c.format)));

/** A compute step that calls a function (today(), daysAgo(n), ...): an older app cannot read it and drops the step. */
const computeCallsFunction = (t: Tool) => t.calls.some((c) => c.lists?.some((l) => l.transforms?.some((s) => s.kind === "compute" && expressionCallsFunction(s.expr))));

/** An input of a kind added in version 6, or a derived value; also what an older app would drop or read as a text input. */
const inputsUseV6 = (t: Tool) => (t.derived?.length ?? 0) > 0 || t.inputs.some((i) => V6_INPUT_KINDS.includes(i.kind));

const usesV6 = (t: Tool) => t.refresh !== undefined || inputsUseV6(t) || usesLayoutV6(t) || computeCallsFunction(t) || t.blocks.some((b) => b.type === "chart" || b.fields.some(fieldUsesV6));

/** A call that reuses answers (cacheSeconds): an older app would drop the setting and send every time. */
const usesV7 = (t: Tool) => t.calls.some((c) => c.cacheSeconds !== undefined);

export function toolsVersionNeeded(tools: Tool[]): ToolsVersion {
  return tools.some(usesV7) ? 7 : tools.some(usesV6) ? 6 : tools.some(usesV5) ? 5 : tools.some(toolUsesRows) ? 3 : tools.some(toolUsesLists) ? 2 : 1;
}

/** A file that lists what its tools need, or carries sample answers, cannot be read by an older app: it would drop both without a word. */
const usesV6Extras = (extras: { needs?: ToolsNeeds; samples?: ToolSample[] }) => (extras.needs?.variables.length ?? 0) > 0 || (extras.samples?.length ?? 0) > 0;

export function toolsFileVersionNeeded(tools: Tool[], requests: ExportedRequest[], extras: { needs?: ToolsNeeds; samples?: ToolSample[] } = {}): ToolsFile["version"] {
  const needed = toolsVersionNeeded(tools);
  if (usesV6Extras(extras)) return Math.max(6, needed) as ToolsVersion;
  return needed < 4 && containsGraphql(requests) ? 4 : needed;
}

/** Throws when a file says it needs a newer tools format than this app reads. */
export function assertToolsVersionReadable(version: unknown): void {
  if (typeof version === "number" && version > TOOLS_FILE_VERSION) throw new Error("This file needs a newer REST Runner.");
}

export interface ToolsExportOptions {
  /** The exporter's environments: only to tell which needed variables are secret. Their values never go in the file. */
  environments?: readonly Environment[];
  /** Sample answers to include (see buildSamples). Left out by default. */
  samples?: ToolSample[];
}

/** Known secrets in saved example responses are masked, as in the workspace file. */
export function toToolsFile(tools: Tool[], collections: Collection[], options: ToolsExportOptions = {}): string {
  const requests = requestsUsedBy(tools, redactCollectionsForStorage(collections) as Collection[]);
  const needs = toolsNeeds(tools, collections, options.environments);
  const samples = options.samples?.filter((s) => tools.some((t) => t.id === s.toolId));
  const extras = { needs, samples };
  const file: ToolsFile = {
    app: "rest-runner",
    kind: "tools",
    version: toolsFileVersionNeeded(tools, requests, extras),
    exportedAt: new Date().toISOString(),
    tools,
    requests,
    ...(needs.variables.length > 0 ? { needs } : {}),
    ...(samples?.length ? { samples } : {}),
  };
  return JSON.stringify(file, null, 2);
}

/** What a tools file asks of the importer and offers it. Never throws: text that is not a tools file gives nothing. */
export function readToolsShare(text: string): { needs: ToolNeed[]; samples: ToolSample[] } {
  try {
    const data = JSON.parse(text.replace(/^﻿/, "")) as Partial<ToolsFile> | null;
    if (!data || typeof data !== "object" || data.app !== "rest-runner" || data.kind !== "tools") return { needs: [], samples: [] };
    return { needs: cleanNeeds(data.needs), samples: cleanSamples(data.samples, cleanTools(data.tools)) };
  } catch {
    return { needs: [], samples: [] };
  }
}

export interface ToolsImport {
  tools: Tool[];
  collections: Collection[];
  /** Ids of imported tools that replaced one already here: their unsaved Build edits no longer match. */
  replacedIds: string[];
  /** Tools whose locked environment is not here, so they follow the app. */
  unlocked: string[];
  counts: { tools: [added: number, replaced: number]; requests: [number, number] };
}

/** Merges the saved requests of a file into the collections: the same id is replaced, new ones go back where they sat (made if missing). */
export function mergeRequests(collections: Collection[], incoming: unknown): { collections: Collection[]; counts: [number, number] } {
  let next = collections;
  let added = 0;
  let replacedCount = 0;
  for (const r of Array.isArray(incoming) ? (incoming as Partial<ExportedRequest>[]) : []) {
    if (!r || typeof r !== "object") continue;
    const [incoming] = cleanCollections([{ id: "import", name: "import", items: [r.node] }])[0].items;
    if (!incoming || incoming.kind !== "request") continue;
    const node = {
      ...incoming,
      request: completeRequest(incoming.request) ?? incoming.request,
      examples: incoming.examples.map((example) => ({
        ...example,
        request: completeRequest(example.request) ?? example.request,
      })),
    };
    const replaced = replaceNode(next, node);
    if (replaced) {
      next = replaced;
      replacedCount += 1;
    } else {
      const folderPath = Array.isArray(r.folderPath) ? r.folderPath.filter((p): p is string => typeof p === "string") : [];
      next = addByPath(next, typeof r.collectionName === "string" && r.collectionName ? r.collectionName : "Imported requests", folderPath, node);
      added += 1;
    }
  }
  return { collections: next, counts: [added, replacedCount] };
}

/**
 * The shared part of a tools file and a workspace file: clean the tools, then merge them and their requests. `environments` are the
 * ones here, which a lock may point at; null leaves the locks as the file has them, for the Import dialog to settle.
 */
export function mergeToolsAndRequests(incomingTools: unknown, incomingRequests: unknown, current: { tools: Tool[]; collections: Collection[] }, environments: readonly Environment[] | null): ToolsImport {
  const incoming = cleanImportedTools(incomingTools);
  const cleaned = environments ? incoming.map((t) => arriveTool(t, environments)) : incoming;
  const unlocked = incoming.filter((t, i) => t.settings.environment.kind !== cleaned[i].settings.environment.kind).map((t) => t.name);
  const tools = mergeById(current.tools, cleaned);
  const reqs = mergeRequests(current.collections, incomingRequests);
  const replacedIds = cleaned.filter((t) => current.tools.some((x) => x.id === t.id)).map((t) => t.id);
  return { tools: tools.list, collections: reqs.collections, replacedIds, unlocked, counts: { tools: [tools.added, tools.replaced], requests: reqs.counts } };
}

/**
 * Merges an exported tools file. A tool or saved request with the same id is replaced; everything else is added.
 * Tools are checked with cleanTools, so a broken file cannot put a malformed tool on screen.
 */
export function importToolsFile(text: string, current: { tools: Tool[]; collections: Collection[]; environments: readonly Environment[] }): ToolsImport {
  let data: Partial<ToolsFile>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("The file is not valid JSON.");
  }
  if (!data || data.app !== "rest-runner" || data.kind !== "tools") throw new Error("This is not a REST Runner tools file.");
  assertToolsVersionReadable(data.version);
  validateImportedMethods([data.requests]);
  return mergeToolsAndRequests(data.tools, data.requests, current, current.environments);
}

export function describeToolsImport(name: string, c: ToolsImport["counts"], replacedNames: string[] = []): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const added = [c.tools[0] ? plural(c.tools[0], "tool") : "", c.requests[0] ? plural(c.requests[0], "request") : ""].filter(Boolean);
  const updated = [c.tools[1] ? plural(c.tools[1], "tool") : "", c.requests[1] ? plural(c.requests[1], "request") : ""].filter(Boolean);
  const names = c.tools[1] > 0 && replacedNames.length > 0 && replacedNames.length <= 3 ? ` (${replacedNames.join(", ")})` : "";
  const parts = [added.length ? `Added ${added.join(" and ")}` : "", updated.length ? `${added.length ? "updated" : "Updated"} ${updated.join(" and ")}${names}` : ""].filter(Boolean);
  return `${parts.join("; ") || "Nothing new"} from ${name}.`;
}
