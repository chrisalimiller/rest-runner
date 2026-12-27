import { locate, type Collection, type TreeNode } from "../collections";
import { parseCsv } from "../csv";
import { NODE_OUTPUTS, type Flow, type FlowNode, type RunRequestNode } from "../flows/types";
import { displayKeepPath } from "../flows/values";
import { requestPlaceholders } from "../request";
import type { BatchEnd } from "../batch";
import type { RunSummary } from "../run";
import { findPlaceholders } from "../template";
import { overriddenParts, PART_NAMES } from "../testing/caseRequest";
import type { RequestPart } from "../testing/requestSame";
import type { SavedSuite } from "../testing/types";
import type { Tool } from "../tools/types";
import type { RequestDef } from "../types";
import type { LibraryState } from "./projects";
import { readableFlowSteps } from "./useIn";

export type LibrarySlice = Pick<LibraryState, "collections" | "suites" | "flows" | "tools"> & {
  projects?: LibraryState["projects"];
};

export interface ViaExample {
  id: string;
  name: string;
}

export interface CaseUse {
  kind: "case";
  key: string;
  suiteId: string;
  suiteName: string;
  projectId?: string;
  projectName?: string;
  caseId: string;
  caseName: string;
  /** 1-based position in the suite. */
  caseNumber: number;
  /** Number of CSV data rows in the suite, or 0. */
  csvRows: number;
  overrides: readonly RequestPart[];
  sourceId: string;
  viaExample?: ViaExample;
}

export interface FlowStepTake {
  name: string;
  /** Name of the earlier step that keeps or sets the referenced variable, when known. */
  from?: string;
}

export interface FlowStepKeep {
  name: string;
  path: string;
}

export interface FlowStepUse {
  kind: "flow-step";
  key: string;
  flowId: string;
  flowName: string;
  projectId?: string;
  projectName?: string;
  nodeId: string;
  stepLabel: string;
  /** 1-based step number in walk order from Start or Schedule, or null if unreachable. */
  stepNumber: number | null;
  takes: readonly FlowStepTake[];
  keeps: readonly FlowStepKeep[];
  sourceId: string;
  viaExample?: ViaExample;
}

export interface ToolCallUse {
  kind: "tool-call";
  key: string;
  toolId: string;
  toolName: string;
  projectId?: string;
  projectName?: string;
  callId: string;
  callName: string;
  write: boolean;
  sourceId: string;
  viaExample?: ViaExample;
}

export interface CsvRunUse {
  kind: "csv-run";
  key: string;
  runId: string;
  csvName: string;
  totalRows: number;
  passed: number;
  failed: number;
  completed: number;
  end: BatchEnd;
  error?: string;
  broken?: string;
  startedAt: string;
  environmentName?: string;
  sourceId: string;
  viaExample?: ViaExample;
}

export type RequestUse = CaseUse | FlowStepUse | ToolCallUse | CsvRunUse;

export interface UsedByCounts {
  suites: number;
  cases: number;
  flows: number;
  steps: number;
  tools: number;
  calls: number;
  csvRuns: number;
}

export interface RequestUses {
  items: readonly RequestUse[];
  cases: readonly CaseUse[];
  flowSteps: readonly FlowStepUse[];
  toolCalls: readonly ToolCallUse[];
  csvRuns: readonly CsvRunUse[];
  counts: UsedByCounts;
  /** True when at least one suite, flow or tool links to the request. */
  hasLiveUses: boolean;
}

export interface UsedItemSummary {
  kind: "suite" | "flow" | "tool";
  id: string;
  name: string;
  projectName?: string;
}

export interface UsedByOptions {
  /** Also include uses of the request's examples (tagged with `viaExample`). */
  includeExamples?: boolean;
  /** Saved CSV run summaries (newest first). */
  csvRuns?: readonly RunSummary[];
  /** Maximum distinct newest CSV runs to include. Defaults to 5. */
  maxCsvRuns?: number;
}

// ---- WeakMap caches per library list so typing in a request never walks the library ----

interface CollectionsIndex {
  requests: Map<string, RequestDef>;
  examplesOf: Map<string, ViaExample[]>;
}

const collectionsCache = new WeakMap<readonly Collection[], CollectionsIndex>();

function indexCollections(collections: readonly Collection[]): CollectionsIndex {
  const hit = collectionsCache.get(collections);
  if (hit) return hit;
  const requests = new Map<string, RequestDef>();
  const examplesOf = new Map<string, ViaExample[]>();
  const walk = (items: readonly TreeNode[]) => {
    for (const item of items) {
      if (item.kind === "folder") {
        walk(item.items);
        continue;
      }
      if (!requests.has(item.id)) requests.set(item.id, item.request);
      if (item.examples.length > 0) {
        examplesOf.set(
          item.id,
          item.examples.map((e) => ({ id: e.id, name: e.name })),
        );
      }
      for (const ex of item.examples) {
        if (!requests.has(ex.id)) requests.set(ex.id, ex.request);
      }
    }
  };
  for (const c of collections) walk(c.items);
  const built: CollectionsIndex = { requests, examplesOf };
  collectionsCache.set(collections, built);
  return built;
}

const projectsCache = new WeakMap<readonly { id: string; name: string }[], Map<string, string>>();

function indexProjects(projects: readonly { id: string; name: string }[] | undefined): Map<string, string> {
  if (!projects) return new Map();
  const hit = projectsCache.get(projects);
  if (hit) return hit;
  const map = new Map(projects.map((p) => [p.id, p.name]));
  projectsCache.set(projects, map);
  return map;
}

type RawCaseUse = Omit<CaseUse, "key" | "projectName" | "viaExample">;
const suitesCache = new WeakMap<readonly SavedSuite[], Map<string, RawCaseUse[]>>();

function indexSuites(suites: readonly SavedSuite[]): Map<string, RawCaseUse[]> {
  const hit = suitesCache.get(suites);
  if (hit) return hit;
  const map = new Map<string, RawCaseUse[]>();
  for (const suite of suites) {
    const csvRows = suite.data ? parseCsv(suite.data.text).rows.length : 0;
    const suiteName = suite.name || "(unnamed suite)";
    for (let i = 0; i < suite.cases.length; i++) {
      const c = suite.cases[i];
      if (c.request.kind !== "linked") continue;
      const entry: RawCaseUse = {
        kind: "case",
        suiteId: suite.id,
        suiteName,
        projectId: suite.projectId,
        caseId: c.id,
        caseName: c.name || `Case ${i + 1}`,
        caseNumber: i + 1,
        csvRows,
        overrides: overriddenParts(c),
        sourceId: c.request.requestId,
      };
      const list = map.get(entry.sourceId);
      if (list) list.push(entry);
      else map.set(entry.sourceId, [entry]);
    }
  }
  suitesCache.set(suites, map);
  return map;
}

interface RawFlowTake {
  name: string;
  fromNode?: FlowNode;
}

interface RawFlowStepUse {
  flowId: string;
  flowName: string;
  projectId?: string;
  node: RunRequestNode;
  stepNumber: number | null;
  explicitTakes: RawFlowTake[];
  keeps: FlowStepKeep[];
  /** Earlier variable producers in the same flow, keyed by variable name. */
  producers: Map<string, FlowNode>;
  sourceId: string;
}

const flowsCache = new WeakMap<readonly Flow[], Map<string, RawFlowStepUse[]>>();

/** Matches the insertion menu for flows that can be read as steps. */
function stepNumbersOf(flow: Flow): Map<string, number> {
  const plan = readableFlowSteps(flow);
  if (plan.readable) return new Map(plan.steps.map(({ nodeId, stepNumber }) => [nodeId, stepNumber]));
  const numbers = new Map<string, number>();
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const outByNode = new Map<string, Flow["edges"]>();
  for (const e of flow.edges) {
    const list = outByNode.get(e.source);
    if (list) list.push(e);
    else outByNode.set(e.source, [e]);
  }
  const roots = [
    ...flow.nodes.filter((n) => n.type === "start"),
    ...flow.nodes.filter((n) => n.type === "schedule"),
  ];
  const visited = new Set<string>();
  const queue: string[] = roots.map((r) => r.id);
  for (const id of queue) visited.add(id);
  let seq = 0;
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    const node = byId.get(id);
    if (!node || node.type === "note") continue;
    if (node.type !== "start" && node.type !== "schedule") {
      numbers.set(id, ++seq);
    }
    const edges = outByNode.get(id) ?? [];
    const order = NODE_OUTPUTS[node.type];
    const sorted = [...edges].sort((a, b) => order.indexOf(a.sourceHandle) - order.indexOf(b.sourceHandle));
    for (const e of sorted) {
      if (!visited.has(e.target) && byId.has(e.target)) {
        visited.add(e.target);
        queue.push(e.target);
      }
    }
  }
  return numbers;
}

function indexFlows(flows: readonly Flow[]): Map<string, RawFlowStepUse[]> {
  const hit = flowsCache.get(flows);
  if (hit) return hit;
  const map = new Map<string, RawFlowStepUse[]>();
  for (const flow of flows) {
    const flowName = flow.name || "(unnamed flow)";
    const numbers = stepNumbersOf(flow);
    const produces = new Map<string, { names: string[]; node: FlowNode }>();
    for (const n of flow.nodes) {
      const names = (n.type === "run-request" ? (n.keeps ?? []).map((k) => k.name.trim()) : n.type === "set-var" ? [n.name.trim()] : []).filter(Boolean);
      if (names.length > 0) produces.set(n.id, { names, node: n });
    }
    const previous = new Map<string, string | null>();
    if (produces.size > 0) {
      // Stop at a branch, merge or loop boundary where a producer may not have run.
      for (const edge of flow.edges) {
        const follows = edge.sourceHandle === "next" || edge.sourceHandle === "passed";
        previous.set(edge.target, follows && !previous.has(edge.target) ? edge.source : null);
      }
    }

    for (const n of flow.nodes) {
      if (n.type !== "run-request" || !n.requestId) continue;
      const myStep = numbers.get(n.id) ?? null;
      const producers = new Map<string, FlowNode>();
      if (myStep !== null && previous.has(n.id)) {
        const seen = new Set([n.id]);
        for (let id = previous.get(n.id); id && !seen.has(id); id = previous.get(id)) {
          seen.add(id);
          const producer = produces.get(id);
          for (const name of producer?.names ?? []) {
            if (producer && !producers.has(name)) producers.set(name, producer.node);
          }
        }
      }
      const explicitTakes: RawFlowTake[] = (n.takes ?? [])
        .filter((t) => t.name.trim() !== "")
        .map((t) => {
          const ref = findPlaceholders(t.value).find((ph) => producers.has(ph));
          return { name: t.name.trim(), fromNode: ref ? producers.get(ref) : undefined };
        });
      const keeps: FlowStepKeep[] = (n.keeps ?? [])
        .filter((k) => k.name.trim() !== "" || k.path.trim() !== "")
        .map((k) => ({ name: k.name.trim(), path: displayKeepPath(k.path) }));

      const entry: RawFlowStepUse = {
        flowId: flow.id,
        flowName,
        projectId: flow.projectId,
        node: n,
        stepNumber: myStep,
        explicitTakes,
        keeps,
        producers,
        sourceId: n.requestId,
      };
      const list = map.get(entry.sourceId);
      if (list) list.push(entry);
      else map.set(entry.sourceId, [entry]);
    }
  }
  flowsCache.set(flows, map);
  return map;
}

type RawToolCallUse = Omit<ToolCallUse, "key" | "projectName" | "viaExample">;
const toolsCache = new WeakMap<readonly Tool[], Map<string, RawToolCallUse[]>>();

function indexTools(tools: readonly Tool[]): Map<string, RawToolCallUse[]> {
  const hit = toolsCache.get(tools);
  if (hit) return hit;
  const map = new Map<string, RawToolCallUse[]>();
  for (const tool of tools) {
    const toolName = tool.name || "(unnamed tool)";
    for (const call of tool.calls) {
      if (!call.requestId) continue;
      const entry: RawToolCallUse = {
        kind: "tool-call",
        toolId: tool.id,
        toolName,
        projectId: tool.projectId,
        callId: call.id,
        callName: call.name || "Call",
        write: !!call.write,
        sourceId: call.requestId,
      };
      const list = map.get(entry.sourceId);
      if (list) list.push(entry);
      else map.set(entry.sourceId, [entry]);
    }
  }
  toolsCache.set(tools, map);
  return map;
}

const csvRunsCache = new WeakMap<readonly RunSummary[], Map<string, RunSummary[]>>();

function indexCsvRuns(runs: readonly RunSummary[]): Map<string, RunSummary[]> {
  const hit = csvRunsCache.get(runs);
  if (hit) return hit;
  const map = new Map<string, RunSummary[]>();
  const sorted = [...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  for (const run of sorted) {
    if (!run.requestId) continue;
    const list = map.get(run.requestId);
    if (list) list.push(run);
    else map.set(run.requestId, [run]);
  }
  csvRunsCache.set(runs, map);
  return map;
}

function producerName(node: FlowNode, requests: Map<string, RequestDef>): string {
  if (node.label?.trim()) return node.label.trim();
  if (node.type === "run-request") return requests.get(node.requestId)?.name || "Run request";
  if (node.type === "set-var") return node.name ? `Set ${node.name}` : "Set variable";
  return "earlier step";
}

function buildFlowStepUse(raw: RawFlowStepUse, requests: Map<string, RequestDef>, projectName: string | undefined, viaExample: ViaExample | undefined): FlowStepUse {
  const takes: FlowStepTake[] = raw.explicitTakes.map((t) => ({
    name: t.name,
    ...(t.fromNode ? { from: producerName(t.fromNode, requests) } : {}),
  }));
  // Also surface placeholders that directly read a variable kept/set by an earlier step in this flow.
  const takenNames = new Set(takes.map((t) => t.name));
  const req = requests.get(raw.sourceId);
  if (req && raw.producers.size > 0) {
    for (const ph of requestPlaceholders(req)) {
      if (takenNames.has(ph)) continue;
      const producer = raw.producers.get(ph);
      if (producer) {
        takenNames.add(ph);
        takes.push({ name: ph, from: producerName(producer, requests) });
      }
    }
  }
  const stepLabel = raw.node.label?.trim() || req?.name || "Run request";
  return {
    kind: "flow-step",
    key: `flow:${raw.flowId}:${raw.node.id}`,
    flowId: raw.flowId,
    flowName: raw.flowName,
    projectId: raw.projectId,
    projectName,
    nodeId: raw.node.id,
    stepLabel,
    stepNumber: raw.stepNumber,
    takes,
    keeps: raw.keeps,
    sourceId: raw.sourceId,
    ...(viaExample ? { viaExample } : {}),
  };
}

function finalizeUses(cases: CaseUse[], flowSteps: FlowStepUse[], toolCalls: ToolCallUse[], csvRuns: CsvRunUse[]): RequestUses {
  const suites = new Set(cases.map((c) => c.suiteId)).size;
  const flows = new Set(flowSteps.map((f) => f.flowId)).size;
  const tools = new Set(toolCalls.map((t) => t.toolId)).size;
  return {
    items: [...cases, ...flowSteps, ...toolCalls, ...csvRuns],
    cases,
    flowSteps,
    toolCalls,
    csvRuns,
    counts: {
      suites,
      cases: cases.length,
      flows,
      steps: flowSteps.length,
      tools,
      calls: toolCalls.length,
      csvRuns: csvRuns.length,
    },
    hasLiveUses: suites > 0 || flows > 0 || tools > 0,
  };
}

const EMPTY_USES: RequestUses = finalizeUses([], [], [], []);

function collectForTargets(
  library: LibrarySlice,
  targets: readonly { id: string; viaExample?: ViaExample }[],
  csvRunsList: readonly RunSummary[] | undefined,
  maxCsvRuns: number,
): RequestUses {
  if (targets.length === 0) return EMPTY_USES;
  const cols = indexCollections(library.collections);
  const projects = indexProjects(library.projects);
  const suiteMap = indexSuites(library.suites);
  const flowMap = indexFlows(library.flows);
  const toolMap = indexTools(library.tools);
  const runMap = csvRunsList && csvRunsList.length > 0 ? indexCsvRuns(csvRunsList) : null;

  const cases: CaseUse[] = [];
  const flowSteps: FlowStepUse[] = [];
  const toolCalls: ToolCallUse[] = [];
  const rawCsv: { run: RunSummary; viaExample?: ViaExample }[] = [];

  for (const { id, viaExample } of targets) {
    for (const c of suiteMap.get(id) ?? []) {
      cases.push({
        ...c,
        key: `case:${c.suiteId}:${c.caseId}`,
        projectName: c.projectId ? projects.get(c.projectId) : undefined,
        ...(viaExample ? { viaExample } : {}),
      });
    }
    for (const f of flowMap.get(id) ?? []) {
      flowSteps.push(buildFlowStepUse(f, cols.requests, f.projectId ? projects.get(f.projectId) : undefined, viaExample));
    }
    for (const t of toolMap.get(id) ?? []) {
      toolCalls.push({
        ...t,
        key: `tool:${t.toolId}:${t.callId}`,
        projectName: t.projectId ? projects.get(t.projectId) : undefined,
        ...(viaExample ? { viaExample } : {}),
      });
    }
    if (runMap) {
      for (const run of runMap.get(id) ?? []) rawCsv.push({ run, viaExample });
    }
  }

  // A CSV identity describes its data. Files with the same rows can have different names.
  rawCsv.sort((a, b) => b.run.startedAt.localeCompare(a.run.startedAt));
  const seenCsv = new Set<string>();
  const csvRuns: CsvRunUse[] = [];
  for (const { run, viaExample } of rawCsv) {
    const csvKey = JSON.stringify([run.requestId, run.csvName, run.csvId]);
    if (seenCsv.has(csvKey)) continue;
    seenCsv.add(csvKey);
    csvRuns.push({
      kind: "csv-run",
      key: `csv:${run.id}`,
      runId: run.id,
      csvName: run.csvName || "CSV",
      totalRows: run.totalRows,
      passed: run.passed,
      failed: run.failed,
      completed: run.completed,
      end: run.end,
      error: run.error,
      broken: run.broken,
      startedAt: run.startedAt,
      environmentName: run.environmentName,
      sourceId: run.requestId ?? "",
      ...(viaExample ? { viaExample } : {}),
    });
    if (csvRuns.length >= maxCsvRuns) break;
  }

  return finalizeUses(cases, flowSteps, toolCalls, csvRuns);
}

/**
 * Every place in the library that uses a saved request or example: linked test cases with overrides,
 * flow steps with what they take and keep, tool calls, optionally uses of its examples, and its newest CSV runs.
 * Indexed per list with WeakMaps so typing in a request does not walk the library.
 */
export function usedBy(library: LibrarySlice, requestId: string, options: UsedByOptions = {}): RequestUses {
  if (!requestId) return EMPTY_USES;
  const targets: { id: string; viaExample?: ViaExample }[] = [{ id: requestId }];
  if (options.includeExamples) {
    const examples = indexCollections(library.collections).examplesOf.get(requestId);
    if (examples) {
      for (const ex of examples) targets.push({ id: ex.id, viaExample: ex });
    }
  }
  return collectForTargets(library, targets, options.csvRuns, options.maxCsvRuns ?? 5);
}

/** Combined uses across several request or example ids (for deleting a request with examples, a folder, or a collection). */
export function usedByAny(library: LibrarySlice, requestIds: Iterable<string>, options: Omit<UsedByOptions, "includeExamples"> = {}): RequestUses {
  const seen = new Set<string>();
  const targets: { id: string }[] = [];
  for (const id of requestIds) {
    if (id && !seen.has(id)) {
      seen.add(id);
      targets.push({ id });
    }
  }
  return collectForTargets(library, targets, options.csvRuns, options.maxCsvRuns ?? 5);
}

/** The ids of every request and example inside these tree nodes (a request, a folder, or a collection's items). */
export function requestIdsIn(nodes: readonly TreeNode[]): string[] {
  const out: string[] = [];
  const walk = (items: readonly TreeNode[]) => {
    for (const n of items) {
      if (n.kind === "folder") walk(n.items);
      else out.push(n.id, ...n.examples.map((e) => e.id));
    }
  };
  walk(nodes);
  return out;
}

/** The request and example ids removed when a collection, folder, request or example is deleted. */
export function idsRemovedBy(collections: readonly Collection[], id: string): string[] {
  const found = locate(collections as Collection[], id);
  if (!found) return [];
  switch (found.kind) {
    case "collection":
      return requestIdsIn(found.collection.items);
    case "folder":
      return requestIdsIn(found.folder.items);
    case "request":
      return [found.node.id, ...found.node.examples.map((e) => e.id)];
    case "example":
      return [found.example.id];
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Used by 2 suites, 1 flow" or "Used by 1 suite, 1 flow, 1 tool". Empty when nothing live uses it. */
export function formatUsedBySummary(counts: Pick<UsedByCounts, "suites" | "flows" | "tools">): string {
  const parts: string[] = [];
  if (counts.suites > 0) parts.push(plural(counts.suites, "suite"));
  if (counts.flows > 0) parts.push(plural(counts.flows, "flow"));
  if (counts.tools > 0) parts.push(plural(counts.tools, "tool"));
  return parts.length === 0 ? "" : `Used by ${parts.join(", ")}`;
}

/** Subtitle beside "Where this request is used", matching which kinds follow edits. */
export function formatFollowHint(counts: Pick<UsedByCounts, "suites" | "flows" | "tools" | "csvRuns">): string {
  const nouns: string[] = [];
  if (counts.suites > 0) nouns.push(counts.suites === 1 ? "suite" : "suites");
  if (counts.flows > 0) nouns.push(counts.flows === 1 ? "flow" : "flows");
  if (counts.tools > 0) nouns.push(counts.tools === 1 ? "tool" : "tools");
  if (nouns.length === 0) return counts.csvRuns > 0 ? "Newest CSV runs of this request." : "";
  const list = nouns.length === 1 ? nouns[0] : `${nouns.slice(0, -1).join(", ")} and ${nouns[nouns.length - 1]}`;
  const verb = nouns.length === 1 && counts.suites + counts.flows + counts.tools === 1 ? "follows" : "follow";
  return `Edit it here and the ${list} ${verb}.`;
}

/** Distinct suites, flows and tools in display order (for menus and delete warnings). */
export function distinctUsedItems(uses: RequestUses): UsedItemSummary[] {
  const out: UsedItemSummary[] = [];
  const seen = new Set<string>();
  for (const c of uses.cases) {
    const key = `suite:${c.suiteId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: "suite", id: c.suiteId, name: c.suiteName, projectName: c.projectName });
  }
  for (const f of uses.flowSteps) {
    const key = `flow:${f.flowId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: "flow", id: f.flowId, name: f.flowName, projectName: f.projectName });
  }
  for (const t of uses.toolCalls) {
    const key = `tool:${t.toolId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: "tool", id: t.toolId, name: t.toolName, projectName: t.projectName });
  }
  return out;
}

/** Plain-language summary of what a case overrides: "Overrides nothing." or "Overrides headers, body." */
export function formatCaseOverrides(overrides: readonly RequestPart[]): string {
  if (overrides.length === 0) return "Overrides nothing.";
  return `Overrides ${overrides.map((p) => PART_NAMES[p]).join(", ")}.`;
}

/** Delete confirmation copy using the same "Used by ..." words as the save bar. */
export function formatDeleteUsedWarning(uses: RequestUses): string {
  const summary = formatUsedBySummary(uses.counts);
  const sentences: string[] = [];
  if (summary) sentences.push(`${summary}.`);
  if (uses.counts.cases > 0) {
    sentences.push(
      uses.counts.cases === 1
        ? "Its test case keeps its own copy."
        : `${uses.counts.cases} test cases keep their own copy.`,
    );
  }
  const { steps, calls } = uses.counts;
  const missing: string[] = [];
  if (steps > 0) missing.push(steps === 1 ? "the flow step" : "the flow steps");
  if (calls > 0) missing.push(calls === 1 ? "the tool call" : "the tool calls");
  if (missing.length > 0) {
    sentences.push(`After deleting, ${missing.join(" and ")} will need another request.`);
  }
  return sentences.join(" ");
}
