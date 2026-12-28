import {
  cleanCollections,
  isRequestDef,
  listRequests,
  locate,
  newCollection,
  requestNode,
  updateRequest,
  type Collection,
} from "./collections";
import { redactCollectionsForStorage } from "./redactStorage";
import { storedSecrets } from "./secrets";
import type { ExportedCertificate } from "./certificatesFile";
import { cleanEnvironments, type Environment } from "./environments";
import { importFlowsFile, readFlowsFile } from "./flows/flowFile";
import { cleanImportedFlows } from "./flows/flows";
import type { Flow } from "./flows/types";
import { arriveTool } from "./tools/environment";
import { cleanImportedTools } from "./tools/tools";
import { assertToolsVersionReadable, mergeToolsAndRequests, toolsVersionNeeded, type ToolsVersion } from "./tools/toolsFile";
import type { Tool } from "./tools/types";
import { cleanCarried, idsIn, landNodes, linkImportedFlow, linkImportedSuite, linkImportedTool, mergeById, newFileIds, type ExportedRequest, type FileIds } from "./library/importLinks";
import { cleanProjects, landProject, projectsForFile, storedHome, withoutHome, type Project } from "./library/projects";
import { requestFinder } from "./testing/caseRequest";
import { importSuitesFile, readSuitesFile } from "./testing/suiteFile";
import { cleanImportedSuites, suitesForFile, type ImportedSuite } from "./testing/suites";
import { validateImportedMethods } from "./importMethods";
import type { SavedSuite, TestSuite } from "./testing/types";
import { detectPostmanFile, importPostmanCollection, importPostmanEnvironment } from "./postman";
import type { RequestDef } from "./types";
import { flowUsesCaptures, flowUsesLoopFeatures } from "./flows/loopRows";
import { flowUsesValues } from "./flows/values";
import { assertFileVersionReadable, containsGraphql } from "./graphql";
import { cleanFileSheets, type FileSheet } from "./sheet/sheetFile";

/** Versions 5, 6 and 7 add GraphQL, CSV Loop settings and response capture. Version 8 adds cases that link to a saved request, projects, and the values flow steps keep and set. */
const WORKSPACE_FILE_VERSION = 8;

/**
 * File format for exporting and importing a whole workspace: collections,
 * environments, test suites, flows and tools (and, from version 4, certificate rules). Version 3 files (no certificates),
 * version 2 files (no suites or flows) and
 * version 1 files (a flat `savedRequests` list) still import, and so do the
 * separate suites and flows files.
 */
export interface WorkspaceFile {
  app: "rest-runner";
  kind: "workspace";
  version: 4 | 5 | 6 | 7 | 8;
  exportedAt: string;
  /** Version 8. A file without them, which every older one is, goes into the project that is open. */
  projects?: readonly Project[];
  collections: Collection[];
  environments: Environment[];
  suites: (SavedSuite | TestSuite)[];
  flows: Flow[];
  /** Tools. Files from before Tools existed have none. */
  tools?: Tool[];
  toolsVersion?: Exclude<ToolsVersion, 1>;
  /** Certificate rules, without key material unless the export included the files. Version 4 and later. */
  certificates?: ExportedCertificate[];
  /** The rows of requests that have some. Version 8. */
  sheets?: FileSheet[];
}

/** Everything a workspace file holds. */
export interface Workspace {
  projects?: Project[];
  collections: Collection[];
  environments: Environment[];
  suites: SavedSuite[];
  flows: Flow[];
  tools: Tool[];
}

export const IMPORTED_COLLECTION_NAME = "Imported requests";

/** The environments as they are written to a file: secret values are emptied (the flag stays) unless asked for. */
export function exportEnvironments(environments: Environment[], includeSecrets: boolean): Environment[] {
  if (includeSecrets) return environments;
  return environments.map((env) => ({ ...env, vars: env.vars.map((v) => (v.secret ? { ...v, value: "" } : v)) }));
}

export function toWorkspaceFile(
  collections: Collection[],
  environments: Environment[],
  options: { includeSecrets?: boolean; projects?: readonly Project[]; suites?: SavedSuite[]; flows?: Flow[]; tools?: Tool[]; certificates?: ExportedCertificate[]; sheets?: FileSheet[] } = {},
): string {
  const includeSecrets = options.includeSecrets ?? false;
  if (!includeSecrets) {
    // Saved example responses may hold a value a server echoed back; mask known secrets there (requests are left as they are).
    const known = [...storedSecrets(), ...environments.flatMap((e) => e.vars.filter((v) => v.secret && v.value !== "").map((v) => v.value))];
    collections = redactCollectionsForStorage(collections, known) as Collection[];
  }
  environments = exportEnvironments(environments, includeSecrets);
  const projects = projectsForFile(options.projects);
  const homes = projects.length > 0;
  const { suites, linked } = suitesForFile(options.suites ?? [], homes);
  const inFile = <T extends { projectId?: string }>(items: T[] = []): T[] => (homes ? items : items.map(withoutHome));
  const file: WorkspaceFile = {
    app: "rest-runner",
    kind: "workspace",
    version: linked || homes || options.flows?.some(flowUsesValues) ? 8
      : options.flows?.some(flowUsesCaptures) ? 7
      : options.flows?.some(flowUsesLoopFeatures) ? 6
      : containsGraphql([collections, suites, options.flows, options.tools]) ? 5 : 4,
    exportedAt: new Date().toISOString(),
    ...(homes ? { projects } : {}),
    collections: inFile(collections),
    environments,
    suites,
    flows: inFile(options.flows),
    ...(options.tools?.length ? { tools: inFile(options.tools) } : {}),
    ...(options.tools?.length && toolsVersionNeeded(options.tools) > 1 ? { toolsVersion: toolsVersionNeeded(options.tools) as Exclude<ToolsVersion, 1> } : {}),
    ...(options.certificates?.length ? { certificates: options.certificates } : {}),
  };
  if (options.sheets?.length) Object.assign(file, { version: WORKSPACE_FILE_VERSION, sheets: options.sheets } satisfies Partial<WorkspaceFile>);
  return JSON.stringify(file, null, 2);
}

export interface ImportResult {
  collections: Collection[];
  environments: Environment[];
  added: number;
  replaced: number;
  /** Things in a Postman file that could not be carried over. */
  warnings?: string[];
}

export interface WorkspaceImport extends Workspace {
  /** Things in a Postman file that could not be carried over. */
  warnings?: string[];
  /** Rows by the request they belong to now. `writeWorkspace` puts them there. */
  sheets?: Map<string, FileSheet>;
  /** What changed, as [added, updated] pairs. */
  counts: { collections: [number, number]; environments: [number, number]; suites: [number, number]; flows: [number, number]; tools: [number, number]; requests: [number, number] };
}

function isEnvironment(x: unknown): x is Environment {
  const e = x as Environment;
  return !!e && typeof e.id === "string" && typeof e.name === "string" && Array.isArray(e.vars);
}

/** An imported secret with no value (the file was exported without secrets) keeps the value already on this computer. */
function keepSecretValues(incoming: Environment, current: Environment | undefined): Environment {
  if (!current) return incoming;
  return {
    ...incoming,
    vars: incoming.vars.map((v) => {
      if (!v.secret || v.value !== "") return v;
      const mine = current.vars.find((c) => c.id === v.id) ?? current.vars.find((c) => c.key === v.key && c.key !== "");
      return mine?.secret ? { ...v, value: mine.value } : v;
    }),
  };
}

/**
 * Reads an exported file and merges it in. A collection or environment with the
 * same id replaces the current one; others are added. Requests from an old
 * version 1 file replace saved requests with the same id wherever they are, and
 * new ones go into an "Imported requests" collection.
 */
export function importWorkspaceFile(text: string, collections: Collection[], environments: Environment[]): ImportResult {
  const postman = detectPostman(text);
  if (postman) {
    const zero: [number, number] = [0, 0];
    const r = importPostman(postman.kind, postman.data, { collections, environments, suites: [], flows: [], tools: [] }, { collections: zero, environments: zero, suites: zero, flows: zero, tools: zero, requests: zero });
    const added = r.counts.collections[0] + r.counts.environments[0];
    const replaced = r.counts.collections[1] + r.counts.environments[1];
    return { collections: r.collections, environments: r.environments, added, replaced, warnings: r.warnings };
  }
  return importCollectionsAndEnvironments(parseExport(text), collections, environments, newFileIds());
}

function parseExport(text: string): Record<string, unknown> {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("The file is not valid JSON.");
  }
  if (!data || data.app !== "rest-runner") throw new Error("This is not a REST Runner export file.");
  validateImportedMethods([data.collections, data.savedRequests, data.suites, data.requests]);
  return data;
}

function detectPostman(text: string): { kind: "collection" | "environment"; data: unknown } | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const kind = detectPostmanFile(data);
  return kind ? { kind, data } : null;
}

/**
 * A Postman collection or environment file, merged by id so importing it again replaces it.
 * A collection's own variables are not turned into an environment here; the Import dialog offers them as an opt-in.
 */
function importPostman(kind: "collection" | "environment", data: unknown, current: Workspace, counts: WorkspaceImport["counts"]): WorkspaceImport {
  if (kind === "environment") {
    const { environment, warnings } = importPostmanEnvironment(data);
    const e = mergeById(current.environments, [environment]);
    return { ...current, environments: e.list, warnings, counts: { ...counts, environments: [e.added, e.replaced] } };
  }
  const { collection, warnings } = importPostmanCollection(data);
  const previous = current.collections.find((x) => x.id === collection.id);
  const c = mergeById(current.collections, [collection]);
  if (previous && [previous, collection].every((col) => listRequests([col]).some((x) => (x.request.preScript ?? "") + (x.request.postScript ?? "") !== ""))) {
    warnings.push("Re-importing replaced any scripts you converted.");
  }
  return {
    ...current,
    collections: c.list,
    warnings,
    counts: { ...counts, collections: [c.added, c.replaced] },
  };
}

/**
 * Reads any REST Runner export (a workspace file of any version, a test suites
 * file or a flows file) and merges everything in it into the current workspace.
 */
export function importWorkspace(text: string, current: Workspace): WorkspaceImport {
  const zero: [number, number] = [0, 0];
  const counts: WorkspaceImport["counts"] = { collections: zero, environments: zero, suites: zero, flows: zero, tools: zero, requests: zero };
  const postman = detectPostman(text);
  if (postman) return importPostman(postman.kind, postman.data, current, counts);
  const data = parseExport(text);
  if (data.kind === "flows") {
    const r = importFlowsFile(text, current);
    return { ...current, flows: r.flows, suites: r.suites, collections: r.collections, counts: { ...counts, flows: r.counts.flows, suites: r.counts.suites, requests: r.counts.requests } };
  }
  if (data.kind === "tools") {
    assertToolsVersionReadable(data.version);
    const r = mergeToolsAndRequests(data.tools, data.requests, current, current.environments);
    return { ...current, tools: r.tools, collections: r.collections, counts: { ...counts, tools: r.counts.tools, requests: r.counts.requests } };
  }
  if (data.kind === "test-suites") {
    const r = importSuitesFile(text, current);
    return { ...current, suites: r.suites, collections: r.collections, counts: { ...counts, suites: [r.added, r.replaced], requests: r.requests } };
  }
  const file = readWorkspaceFile(data);
  const ids = newFileIds();
  const base = importCollectionsAndEnvironments(data, current.collections, current.environments, ids);
  const find = requestFinder(base.collections);
  const suites = mergeById(current.suites, file.suites.map((s) => linkImportedSuite(s, ids, find)));
  const flows = mergeById(current.flows, file.flows.map((f) => linkImportedFlow(f, ids)));
  const tools = mergeById(current.tools, file.tools.map((t) => linkImportedTool(arriveTool(t, base.environments), ids)));
  const incomingEnvs = (Array.isArray(data.environments) ? data.environments : []).filter(isEnvironment);
  // Every project of the file, also one with nothing in it. What was here before keeps its own.
  const homes = new Map<string, string>();
  let projects: Project[] = current.projects ?? [];
  for (const p of current.projects ? file.projects : []) {
    const r = landProject(projects, p);
    projects = r.projects;
    if (r.landed) homes.set(p.id, r.landed.id);
  }
  const carried = new Map([...file.collections, ...file.suites, ...file.flows, ...file.tools].map((x) => [x.id, x.projectId]));
  const housed = <T extends { id: string; projectId?: string }>(list: T[], before: readonly T[]): T[] =>
    list.map((x) => {
      const mine = before.find((y) => y.id === x.id);
      const home = mine ? mine.projectId : homes.get(carried.get(x.id) ?? "");
      return home ? { ...x, projectId: home } : withoutHome(x);
    });
  const envReplaced = incomingEnvs.filter((e) => current.environments.some((x) => x.id === e.id)).length;
  const envCount: [number, number] = [incomingEnvs.length - envReplaced, envReplaced];
  return {
    ...current,
    ...(current.projects ? { projects } : {}),
    collections: housed(base.collections, current.collections),
    environments: base.environments,
    suites: housed(suites.list, current.suites),
    flows: housed(flows.list, current.flows),
    tools: housed(tools.list, current.tools),
    sheets: landedSheets(cleanFileSheets(data.sheets), ids),
    counts: {
      ...counts,
      collections: [base.added - envCount[0], base.replaced - envCount[1]],
      environments: envCount,
      suites: [suites.added, suites.replaced],
      flows: [flows.added, flows.replaced],
      tools: [tools.added, tools.replaced],
    },
  };
}

/** The file's rows by the id each request got here. Those of a request that did not come along are left out. */
export function landedSheets(sheets: readonly FileSheet[], ids: FileIds): Map<string, FileSheet> {
  return new Map(sheets.flatMap((s) => (ids.requests.has(s.requestId) ? [[ids.requests.get(s.requestId)!, s] as const] : [])));
}

interface FileContents {
  projects: Project[];
  /** Rows, by the ids in the file. */
  sheets?: FileSheet[];
  collections: Collection[];
  environments: Environment[];
  suites: ImportedSuite[];
  flows: Flow[];
  tools: Tool[];
  /** The saved requests that came along with the suites, flows or tools. A workspace file has them in its collections. */
  requests: ExportedRequest[];
}

/** The file's own collections, which still say their project. */
function readCollections(data: Record<string, unknown>): { collections: Collection[]; environments: Environment[] } {
  const homes = new Map(cleanCollections(data.collections).map((c) => [c.id, storedHome(c)]));
  const read = importCollectionsAndEnvironments(data, [], [], newFileIds());
  return { ...read, collections: read.collections.map((c) => ({ ...c, ...homes.get(c.id) })) };
}

function readWorkspaceFile(data: Record<string, unknown>): FileContents {
  if (!["projects", "collections", "savedRequests", "environments", "suites", "flows", "tools"].some((k) => Array.isArray(data[k]))) {
    throw new Error("This REST Runner file has no collections, environments, test suites, flows or tools to import.");
  }
  assertFileVersionReadable(data.version, WORKSPACE_FILE_VERSION);
  assertToolsVersionReadable(data.toolsVersion);
  const { collections, environments } = readCollections(data);
  // Read against the file itself first, so that a case sends what it sent there, whatever happens to its collection here.
  return { projects: cleanProjects(data.projects), collections, environments, suites: cleanImportedSuites(data.suites, requestFinder(collections)), flows: cleanImportedFlows(data.flows), tools: cleanImportedTools(data.tools), requests: [], sheets: cleanFileSheets(data.sheets) };
}

export function readRestRunnerFile(text: string): FileContents {
  const data = parseExport(text);
  const none: FileContents = { projects: [], collections: [], environments: [], suites: [], flows: [], tools: [], requests: [] };
  if (data.kind === "flows") return { ...none, ...readFlowsFile(data) };
  if (data.kind === "test-suites") return { ...none, ...readSuitesFile(data) };
  if (data.kind === "tools") {
    assertToolsVersionReadable(data.version);
    return { ...none, tools: cleanImportedTools(data.tools), requests: cleanCarried(data.requests) };
  }
  return readWorkspaceFile(data);
}

function importCollectionsAndEnvironments(data: Record<string, unknown>, collections: Collection[], environments: Environment[], ids: FileIds): ImportResult {
  const envs = cleanEnvironments((Array.isArray(data.environments) ? data.environments : []).filter(isEnvironment));
  const e = mergeById(
    environments,
    envs.map((env) => keepSecretValues(env, environments.find((x) => x.id === env.id))),
  );

  let nextCollections: Collection[];
  let added = e.added;
  let replaced = e.replaced;

  if (Array.isArray(data.collections)) {
    nextCollections = collections;
    for (const c of cleanCollections(data.collections)) {
      const landed = { ...c, items: landNodes(c.items, idsIn(nextCollections.filter((x) => x.id !== c.id)), ids) };
      const m = mergeById(nextCollections, [landed]);
      nextCollections = m.list;
      added += m.added;
      replaced += m.replaced;
    }
  } else {
    // Version 1: a flat list of requests.
    const reqs = (Array.isArray(data.savedRequests) ? data.savedRequests : []).filter(isRequestDef);
    nextCollections = collections;
    const fresh: RequestDef[] = [];
    for (const r of reqs) {
      if (locate(nextCollections, r.id)?.kind === "request") {
        nextCollections = updateRequest(nextCollections, r);
        replaced += 1;
      } else {
        fresh.push(r);
      }
    }
    if (fresh.length > 0) {
      let target = nextCollections.find((c) => c.name === IMPORTED_COLLECTION_NAME);
      if (!target) {
        target = newCollection(IMPORTED_COLLECTION_NAME);
        nextCollections = [...nextCollections, target];
      }
      const id = target.id;
      nextCollections = nextCollections.map((c) => (c.id === id ? { ...c, items: [...c.items, ...fresh.map((r) => requestNode(r))] } : c));
      added += fresh.length;
    }
  }

  return { collections: nextCollections, environments: e.list, added, replaced };
}

/** One line for the notice after an import: "Imported x.json: collections: 1 added; flows: 1 added." */
export function describeWorkspaceImport(name: string, c: WorkspaceImport["counts"]): string {
  const part = (label: string, [a, r]: [number, number]) => (a || r ? `${label}: ${[a ? `${a} added` : "", r ? `${r} updated` : ""].filter(Boolean).join(", ")}` : null);
  const parts = [
    part("collections", c.collections),
    part("saved requests", c.requests),
    part("environments", c.environments),
    part("suites", c.suites),
    part("flows", c.flows),
    part("tools", c.tools),
  ].filter(Boolean);
  return `Imported ${name}: ${parts.join("; ") || "nothing new"}.${c.flows[0] || c.flows[1] ? " Imported schedules are off; review and enable them in each flow." : ""}`;
}
