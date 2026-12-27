import type { Environment } from "../environments";
import { freeSpotRightOf, newEdge, newFlow, newNode, nodeLabel } from "../flows/flows";
import { tidyFlow, tidyLayout } from "../flows/layout";
import { readSteps, type StepList } from "../flows/steps";
import { type Flow, type FlowEdge, type FlowNode, type FlowOutput, type RunRequestNode } from "../flows/types";
import { newId } from "../ids";
import { newAssertion, newSuite } from "../testing/suites";
import type { SavedCase, SavedSuite, TestSuite } from "../testing/types";
import { addCall, removeCall, uniqueName } from "../tools/builder";
import { toolFromRequest } from "../tools/fromRequest";
import type { Tool, ToolCall } from "../tools/types";
import type { RequestDef } from "../types";

export interface FlowStepChoice {
  nodeId: string;
  stepNumber: number;
  label: string;
  output: FlowOutput;
}

/** Where a new step goes: after a step on its main output, before the End row that ends the flow, or first. */
export type FlowPlace = { after: string } | { before: string } | { first: true };

export type FlowStepPlan =
  | { readable: true; steps: FlowStepChoice[]; end: FlowPlace | null }
  | { readable: false };

const MAIN_OUTPUT: Partial<Record<FlowNode["type"], FlowOutput>> = {
  start: "next",
  schedule: "next",
  wait: "next",
  "set-var": "next",
  "run-request": "passed",
  "run-case": "passed",
  "run-suite": "passed",
  join: "passed",
  loop: "done",
};

function isTidy(flow: Flow): boolean {
  const steps = flow.nodes.filter((n) => n.type !== "note");
  if (steps.length <= 1) return true;
  const expected = tidyLayout(flow);
  return steps.every((n) => {
    const p = expected.get(n.id);
    return !!p && Math.abs(n.position.x - p.x) <= 2 && Math.abs(n.position.y - p.y) <= 2;
  });
}

/** Where the main path of the Steps view ends, when it ends in one place. */
function endOf(list: StepList, nodes: ReadonlyMap<string, FlowNode>): FlowPlace | null {
  const last = list.blocks[list.blocks.length - 1];
  if (!last || last.kind === "if") return null;
  if (last.kind === "loop") return { after: last.nodeId };
  if (last.kind === "parallel" && last.joinId === null) return null;
  // Where a failed side never comes back, the passed side is the main path.
  if (last.ifPassed && last.ifPassed.blocks.length > 0) return endOf(last.ifPassed, nodes);
  const id = last.kind === "parallel" ? last.joinId! : last.nodeId;
  return nodes.get(id)?.type === "end-row" ? { before: id } : { after: id };
}

/** The blocks of the Steps view in the order it numbers them, a Parallel's Join on its own. */
function blockIds(list: StepList): string[] {
  return list.blocks.flatMap((block) => {
    if (block.kind === "if") return [block.nodeId, ...blockIds(block.then), ...blockIds(block.otherwise)];
    if (block.kind === "loop") return [block.nodeId, ...blockIds(block.each)];
    const own = block.kind === "parallel" ? [block.nodeId, ...block.branches.flatMap(blockIds), ...(block.joinId ? [block.joinId] : [])] : [block.nodeId];
    return [...own, ...(block.ifPassed ? blockIds(block.ifPassed) : []), ...(block.ifFailed ? blockIds(block.ifFailed) : [])];
  });
}

/** The steps after which a new Run request step can be inserted cleanly, in a flow the Steps view can show as a list. */
export function readableFlowSteps(
  flow: Flow,
  suites: TestSuite[] = [],
  findRequest: (id: string) => RequestDef | null = () => null,
): FlowStepPlan {
  const read = readSteps(flow);
  if (!read.editable) return { readable: false };
  const nodes = new Map(flow.nodes.map((n) => [n.id, n]));
  const steps: FlowStepChoice[] = [];
  for (const id of blockIds(read.steps)) {
    const node = nodes.get(id)!;
    const output = MAIN_OUTPUT[node.type];
    if (output) steps.push({ nodeId: id, stepNumber: read.numbers.get(id)!, label: nodeLabel(node, suites, findRequest), output });
  }
  return { readable: true, steps, end: read.steps.blocks.length === 0 ? { first: true } : endOf(read.steps, nodes) };
}

/** The numbers the Steps view gives the steps of a flow. A step that nothing leads to has none. */
export function stepNumbers(flow: Flow): ReadonlyMap<string, number> {
  const read = readSteps(flow);
  if (read.editable) return read.numbers;
  return new Map(read.outline.flatMap((line) => (line.kind === "step" && !line.disconnected ? [[line.nodeId, line.number] as const] : [])));
}

export interface FlowPlaces {
  /** Null when the flow does not end in one place. */
  end: FlowPlace | null;
  /** The steps a new step can follow, each with a way from a trigger. */
  steps: FlowStepChoice[];
}

/** Every place where a new step would be run. */
export function flowPlaces(flow: Flow, suites: TestSuite[] = [], findRequest: (id: string) => RequestDef | null = () => null): FlowPlaces {
  const plan = readableFlowSteps(flow, suites, findRequest);
  if (plan.readable) return { end: plan.end, steps: plan.steps };
  const numbers = stepNumbers(flow);
  const steps: FlowStepChoice[] = [];
  for (const node of flow.nodes) {
    const stepNumber = numbers.get(node.id);
    const output = MAIN_OUTPUT[node.type];
    if (stepNumber === undefined || !output || flow.edges.filter((e) => e.source === node.id && e.sourceHandle === output).length > 1) continue;
    steps.push({ nodeId: node.id, stepNumber, label: nodeLabel(node, suites, findRequest), output });
  }
  return { end: null, steps: steps.sort((a, b) => a.stepNumber - b.stepNumber) };
}

/**
 * Adds a Run request step where `place` says, or at the end of the flow. Null when that is no place where the step would
 * be run: nothing is added without a way to it.
 */
export function addRequestToFlow(flow: Flow, requestId: string, place?: FlowPlace): { flow: Flow; node: RunRequestNode } | null {
  const where = place ?? flowPlaces(flow).end;
  if (!where) return null;
  const tidyBefore = isTidy(flow);
  const step = (near: FlowNode): RunRequestNode => ({ ...(newNode("run-request", freeSpotRightOf(flow, near.position)) as RunRequestNode), requestId });
  const done = (node: RunRequestNode, edges: FlowEdge[]) => {
    const next: Flow = { ...flow, nodes: [...flow.nodes, node], edges };
    return { flow: tidyBefore ? tidyFlow(next) : next, node };
  };

  if ("after" in where) {
    const after = flow.nodes.find((n) => n.id === where.after);
    const handle = after ? MAIN_OUTPUT[after.type] : undefined;
    if (!after || !handle) return null;
    const node = step(after);
    const existing = flow.edges.find((e) => e.source === after.id && e.sourceHandle === handle);
    return done(node, [...flow.edges.filter((e) => e !== existing), newEdge(after.id, handle, node.id), ...(existing ? [newEdge(node.id, "passed", existing.target)] : [])]);
  }
  if ("before" in where) {
    const last = flow.nodes.find((n) => n.id === where.before);
    const incoming = flow.edges.filter((e) => e.target === where.before);
    if (!last || incoming.length === 0) return null;
    const node = step(flow.nodes.find((n) => n.id === incoming[0].source) ?? last);
    return done(node, [...flow.edges.map((e) => (e.target === last.id ? newEdge(e.source, e.sourceHandle, node.id) : e)), newEdge(node.id, "passed", last.id)]);
  }
  const triggers = flow.nodes.filter((n) => n.type === "start" || n.type === "schedule");
  if (triggers.length === 0 || flow.edges.some((e) => triggers.some((t) => t.id === e.source))) return null;
  const node = step(triggers[0]);
  return done(node, [...flow.edges, ...triggers.map((t) => newEdge(t.id, "next", node.id))]);
}

/**
 * Undoes `addRequestToFlow`: removes the inserted step and reconnects its incoming wires
 * to its `passed` target, preserving any other edits made to the flow in the meantime.
 */
export function removeAddedFlowStep(flow: Flow, nodeId: string): Flow {
  if (!flow.nodes.some((n) => n.id === nodeId)) return flow;
  const incoming = flow.edges.filter((e) => e.target === nodeId);
  const outgoing = flow.edges.find((e) => e.source === nodeId && e.sourceHandle === "passed");
  const remainingEdges = flow.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
  const rewired: FlowEdge[] = outgoing
    ? incoming
        .filter((e) => e.source !== outgoing.target)
        .map((e) => newEdge(e.source, e.sourceHandle, outgoing.target))
    : [];
  return {
    ...flow,
    nodes: flow.nodes.filter((n) => n.id !== nodeId),
    edges: [...remainingEdges, ...rewired],
  };
}

/** Creates a new flow with Start -> Run request (linked to `requestId`). */
export function createFlowWithRequest(
  request: RequestDef,
  requestId: string,
  existingNames: readonly string[],
  projectId?: string,
): { flow: Flow; node: RunRequestNode } {
  const name = uniqueName(request.name.trim() || "New flow", existingNames);
  const base: Flow = { ...newFlow(name), ...(projectId ? { projectId } : {}) };
  // A new flow is only its Start.
  return addRequestToFlow(base, requestId, { first: true })!;
}

/** Creates a linked test case pointing to `requestId` with no overrides. */
export function newLinkedCase(request: RequestDef, requestId: string): SavedCase {
  return {
    id: newId(),
    name: request.name.trim() || "Untitled request",
    enabled: true,
    request: { kind: "linked", requestId, overrides: {} },
    preScript: "",
    postScript: "",
    assertions: [newAssertion()],
  };
}

/** Appends a linked case for `requestId` to an existing suite. */
export function addRequestToSuite(suite: SavedSuite, request: RequestDef, requestId: string): { suite: SavedSuite; testCase: SavedCase } {
  const testCase = newLinkedCase(request, requestId);
  return { suite: { ...suite, cases: [...suite.cases, testCase] }, testCase };
}

/** Undoes `addRequestToSuite`, keeping any other edits made to the suite since. */
export function removeAddedCase(suite: SavedSuite, caseId: string): SavedSuite {
  return { ...suite, cases: suite.cases.filter((c) => c.id !== caseId) };
}

/** Creates a new suite containing one linked case for `requestId`. */
export function createSuiteWithRequest(
  request: RequestDef,
  requestId: string,
  existingNames: readonly string[],
  projectId?: string,
): { suite: SavedSuite; testCase: SavedCase } {
  const name = uniqueName(request.name.trim() || "New test suite", existingNames);
  const base: SavedSuite = { ...newSuite(name), ...(projectId ? { projectId } : {}) };
  return addRequestToSuite(base, request, requestId);
}

/** Adds a call for `requestId` to an existing tool. */
export function addRequestToTool(tool: Tool, request: RequestDef, requestId: string): { tool: Tool; call: ToolCall } {
  return addCall(tool, { id: requestId, name: request.name || "Request", method: request.method });
}

/** Undoes `addRequestToTool`, keeping any other edits made to the tool since. */
export function removeAddedCall(tool: Tool, callId: string): Tool {
  return removeCall(tool, callId);
}

/** Creates a new saved tool with a call to `requestId`. */
export function createToolWithRequest(
  request: RequestDef,
  requestId: string,
  environment: Environment | null,
  existingNames: readonly string[],
  projectId?: string,
): { tool: Tool; callId: string } {
  const made = toolFromRequest(request, environment, requestId);
  const name = uniqueName(made.tool.name, existingNames);
  const tool: Tool = { ...made.tool, name, ...(projectId ? { projectId } : {}) };
  return { tool, callId: made.callId };
}
