import { withoutHome } from "../library/projects";
import type { Collection } from "../collections";
import { carriedFinder, cleanCarried, describeKept, landCarried, linkedRequestIds, linkImportedFlow, linkImportedSuite, mergeById, newFileIds, requestsForFile, usesOf, type ExportedRequest } from "../library/importLinks";
import { requestFinder } from "../testing/caseRequest";
import { cleanImportedSuites, suitesForFile, type ImportedSuite } from "../testing/suites";
import { validateImportedMethods } from "../importMethods";
import { redactCollectionsForStorage } from "../redactStorage";
import type { SavedSuite, TestSuite } from "../testing/types";
import { cleanImportedFlows } from "./flows";
import { flowUsesCaptures, flowUsesLoopFeatures } from "./loopRows";
import { flowUsesValues } from "./values";
import type { Flow } from "./types";
import { assertFileVersionReadable, containsGraphql } from "../graphql";

/** The newest flows file this app reads. Version 2 holds a GraphQL request; version 3 a Loop with row, delay or stop settings, or an End row step; version 4 a Loop with captured values; version 5 cases that link to a saved request or Run request steps with keeps or takes. */
const FLOWS_FILE_VERSION = 5;

/** File format for exporting flows together with the suites and saved requests they run. */
export interface FlowsFile {
  app: "rest-runner";
  kind: "flows";
  version: 1 | 2 | 3 | 4 | 5;
  exportedAt: string;
  flows: Flow[];
  suites: (SavedSuite | TestSuite)[];
  requests: ExportedRequest[];
}

function itemsUsedBy(flows: Flow[], suites: SavedSuite[], collections: Collection[]): { suites: SavedSuite[]; requests: ExportedRequest[] } {
  const nodes = flows.flatMap((f) => f.nodes);
  const suiteIds = new Set(nodes.flatMap((n) => (n.type === "run-case" || n.type === "run-suite" ? [n.suiteId] : [])));
  const used = suites.filter((s) => suiteIds.has(s.id));
  return { suites: used, requests: requestsForFile([...nodes.flatMap((n) => (n.type === "run-request" ? [n.requestId] : [])), ...linkedRequestIds(used)], collections) };
}

/** Known secrets in saved example responses are masked, as in the workspace file. */
export function toFlowsFile(flows: Flow[], suites: SavedSuite[], collections: Collection[]): string {
  const used = itemsUsedBy(flows, suites, redactCollectionsForStorage(collections) as Collection[]);
  const { suites: written, linked } = suitesForFile(used.suites);
  const usesLoop = flows.some(flowUsesLoopFeatures);
  const version = linked || flows.some(flowUsesValues) ? 5 : flows.some(flowUsesCaptures) ? 4 : usesLoop ? 3 : containsGraphql([flows, written, used.requests]) ? 2 : 1;
  const file: FlowsFile = { app: "rest-runner", kind: "flows", version, exportedAt: new Date().toISOString(), flows: flows.map(withoutHome), suites: written, requests: used.requests };
  return JSON.stringify(file, null, 2);
}

export function readFlowsFile(data: Record<string, unknown>): { flows: Flow[]; suites: ImportedSuite[]; requests: ExportedRequest[] } {
  assertFileVersionReadable(data.version, FLOWS_FILE_VERSION);
  validateImportedMethods([data.requests, data.suites]);
  const requests = cleanCarried(data.requests);
  return { flows: cleanImportedFlows(data.flows), suites: cleanImportedSuites(data.suites, carriedFinder(requests)), requests };
}

export interface FlowsImport {
  flows: Flow[];
  suites: SavedSuite[];
  collections: Collection[];
  counts: { flows: [added: number, replaced: number]; suites: [number, number]; requests: [number, number] };
  /** Requests that stay as they are and differ from what a test case in the file links to. */
  kept: number;
}

/**
 * Merges an exported flows file. Anything with the same id (flow, suite, saved request)
 * is replaced; everything else is added. New saved requests go back into a collection and
 * folders with the same names they had, made if missing.
 */
export function importFlowsFile(text: string, current: { flows: Flow[]; suites: SavedSuite[]; collections: Collection[] }): FlowsImport {
  let data: Partial<FlowsFile>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("The file is not valid JSON.");
  }
  if (data.app !== "rest-runner" || data.kind !== "flows") throw new Error("This is not a REST Runner flows file.");
  const file = readFlowsFile(data as Record<string, unknown>);
  const ids = newFileIds();
  const { collections, added, updated, kept } = landCarried(current.collections, file.requests, usesOf(file), ids);
  const find = requestFinder(collections);
  const suites = mergeById(current.suites, file.suites.map((s) => linkImportedSuite(s, ids, find)));
  const flows = mergeById(current.flows, file.flows.map((x) => linkImportedFlow(x, ids)));
  return {
    flows: flows.list,
    suites: suites.list,
    collections,
    counts: { flows: [flows.added, flows.replaced], suites: [suites.added, suites.replaced], requests: [added, updated] },
    kept,
  };
}

export function describeImport(name: string, { counts: c, kept }: Pick<FlowsImport, "counts" | "kept">): string {
  const part = (label: string, [a, r]: [number, number]) => (a || r ? `${label}: ${a} added, ${r} updated` : null);
  const parts = [part("flows", c.flows), part("suites", c.suites), part("saved requests", c.requests)].filter(Boolean);
  return `Imported ${name}: ${parts.join("; ") || "nothing new"}. ${kept > 0 ? `${describeKept(kept, "The test cases")} ` : ""}Imported schedules are off; review and enable them in each flow.`;
}
