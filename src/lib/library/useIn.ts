import type { Environment } from "../environments";
import { freeSpotRightOf, newEdge, newFlow, newNode, nodeLabel } from "../flows/flows";
import { tidyFlow, tidyLayout } from "../flows/layout";
import { NODE_OUTPUTS, type Flow, type FlowEdge, type FlowNode, type FlowOutput, type RunRequestNode } from "../flows/types";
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

/**
 * Checks whether a flow can be read as nested steps (plan.md 5.1) and returns the ordered steps
 * after which a new Run request step can be inserted cleanly.
 */
export function readableFlowSteps(
  flow: Flow,
  suites: TestSuite[] = [],
  findRequest: (id: string) => RequestDef | null = () => null,
): FlowStepPlan {
  const nodes = flow.nodes.filter((n) => n.type !== "note");
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = flow.edges.filter((e) => byId.has(e.source) && byId.has(e.target));

  // Rule 3: at most one wire per non-branches output.
  const outBy = new Map<string, FlowEdge[]>();
  const singleOut = new Map<string, Map<FlowOutput, string>>();
  for (const e of edges) {
    const list = outBy.get(e.source);
    if (list) list.push(e);
    else outBy.set(e.source, [e]);
    if (e.sourceHandle !== "branches") {
      let handles = singleOut.get(e.source);
      if (!handles) {
        handles = new Map();
        singleOut.set(e.source, handles);
      }
      if (handles.has(e.sourceHandle)) return { readable: false };
      handles.set(e.sourceHandle, e.target);
    }
  }
  const target = (id: string, handle: FlowOutput): string | null => singleOut.get(id)?.get(handle) ?? null;
  const branchTargets = (id: string): string[] => (outBy.get(id) ?? []).filter((e) => e.sourceHandle === "branches").map((e) => e.target);

  // Rule 1: one way in (one Start, or Schedules without Start; all Schedules wired to the same first step).
  const starts = nodes.filter((n) => n.type === "start");
  const schedules = nodes.filter((n) => n.type === "schedule");
  if (starts.length > 1) return { readable: false };
  const triggers = [...starts, ...schedules];
  if (triggers.length === 0) return { readable: false };
  const primary = starts[0] ?? schedules[0];
  const firstStep = target(primary.id, "next");
  for (const tr of triggers) {
    if (target(tr.id, "next") !== firstStep) return { readable: false };
  }

  const visited = new Set<string>(triggers.map((t) => t.id));
  const ordered: { node: FlowNode; output?: FlowOutput }[] = [];

  const reachableOrder = (startId: string | null, stop: string | null, loop: string | null): string[] => {
    if (!startId) return [];
    const seen = new Set<string>();
    const order: string[] = [];
    const q: string[] = [startId];
    while (q.length > 0) {
      const cur = q.shift()!;
      if (cur === stop || cur === loop || seen.has(cur)) continue;
      seen.add(cur);
      order.push(cur);
      const node = byId.get(cur);
      if (!node) continue;
      const list = outBy.get(cur) ?? [];
      const handles = NODE_OUTPUTS[node.type];
      const sorted = [...list].sort((a, b) => handles.indexOf(a.sourceHandle) - handles.indexOf(b.sourceHandle));
      for (const e of sorted) q.push(e.target);
    }
    return order;
  };

  const meet = (targets: (string | null)[], stop: string | null, loop: string | null): string | null => {
    const lists = targets.map((t) => reachableOrder(t, stop, loop));
    const counts = new Map<string, number>();
    for (const list of lists) {
      for (const id of list) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    for (const list of lists) {
      for (const id of list) {
        if ((counts.get(id) ?? 0) >= 2) return id;
      }
    }
    return null;
  };

  /** Where the main path ends, when it ends in one place. */
  let end: FlowPlace | null = firstStep === null ? { first: true } : null;

  const walk = (startAt: string | null, stop: string | null, loop: string | null, topLevel: boolean): boolean => {
    let at = startAt;
    while (true) {
      if (at === null) return true;
      if (at === stop) return true;
      if (at === loop) return true;
      if (visited.has(at)) return false;
      const node = byId.get(at);
      if (!node || node.type === "join") return false;
      visited.add(at);

      switch (node.type) {
        case "wait":
        case "set-var": {
          ordered.push({ node, output: "next" });
          const next = target(at, "next");
          if (topLevel && next === null) end = { after: at };
          at = next;
          break;
        }
        case "end-row": {
          ordered.push({ node });
          if (topLevel) end = { before: at };
          at = null;
          break;
        }
        case "loop": {
          ordered.push({ node, output: "done" });
          if (!walk(target(at, "row"), null, at, false)) return false;
          const doneTarget = target(at, "done");
          if (topLevel && doneTarget === null) end = { after: at };
          at = doneTarget;
          break;
        }
        case "if": {
          ordered.push({ node });
          const tTrue = target(at, "true");
          const tFalse = target(at, "false");
          const m = meet([tTrue, tFalse], stop, loop);
          const innerStop = m ?? stop;
          if (!walk(tTrue, innerStop, loop, false)) return false;
          if (!walk(tFalse, innerStop, loop, false)) return false;
          at = m;
          break;
        }
        case "run-request":
        case "run-case":
        case "run-suite": {
          ordered.push({ node, output: "passed" });
          const tPassed = target(at, "passed");
          const tFailed = target(at, "failed");
          if (!tFailed) {
            if (topLevel && tPassed === null) end = { after: at };
            at = tPassed;
          } else {
            const m = meet([tPassed, tFailed], stop, loop);
            const innerStop = m ?? stop;
            // Where the sides never meet again, the passed side is the main path.
            if (topLevel && !m && tPassed === null) end = { after: at };
            if (!walk(tPassed, innerStop, loop, topLevel && !m)) return false;
            if (!walk(tFailed, innerStop, loop, false)) return false;
            at = m;
          }
          break;
        }
        case "parallel": {
          ordered.push({ node });
          const branches = branchTargets(at);
          let m: string | null = null;
          if (branches.length === 1) {
            m = reachableOrder(branches[0], stop, loop).find((id) => byId.get(id)?.type === "join") ?? null;
          } else if (branches.length > 1) {
            m = meet(branches, stop, loop);
          }
          if (m !== null && byId.get(m)?.type !== "join") return false;
          const innerStop = m ?? stop;
          for (const b of branches) {
            if (!walk(b, innerStop, loop, false)) return false;
          }
          if (m !== null) {
            if (visited.has(m)) return false;
            const joinNode = byId.get(m)!;
            visited.add(m);
            ordered.push({ node: joinNode, output: "passed" });
            const jPassed = target(m, "passed");
            const jFailed = target(m, "failed");
            if (!jFailed) {
              if (topLevel && jPassed === null) end = { after: m };
              at = jPassed;
            } else {
              const jm = meet([jPassed, jFailed], stop, loop);
              const jStop = jm ?? stop;
              if (topLevel && !jm && jPassed === null) end = { after: m };
              if (!walk(jPassed, jStop, loop, topLevel && !jm)) return false;
              if (!walk(jFailed, jStop, loop, false)) return false;
              at = jm;
            }
          } else {
            at = null;
          }
          break;
        }
        default:
          return false;
      }
    }
  };

  if (!walk(firstStep, null, null, true)) return { readable: false };
  // Rule 2: every non-note node must be reachable.
  if (visited.size !== nodes.length) return { readable: false };

  const steps: FlowStepChoice[] = [];
  ordered.forEach((entry, index) => {
    if (!entry.output) return;
    steps.push({
      nodeId: entry.node.id,
      stepNumber: index + 1,
      label: nodeLabel(entry.node, suites, findRequest),
      output: entry.output,
    });
  });

  return { readable: true, steps, end };
}

/** Step numbers in walk order from Start and the schedules, for a flow that cannot be read as steps. */
export function graphStepNumbers(flow: Flow): Map<string, number> {
  const numbers = new Map<string, number>();
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const outByNode = new Map<string, FlowEdge[]>();
  for (const e of flow.edges) {
    const list = outByNode.get(e.source);
    if (list) list.push(e);
    else outByNode.set(e.source, [e]);
  }
  const queue = [...flow.nodes.filter((n) => n.type === "start"), ...flow.nodes.filter((n) => n.type === "schedule")].map((n) => n.id);
  const visited = new Set(queue);
  let seq = 0;
  for (let i = 0; i < queue.length; i++) {
    const node = byId.get(queue[i]);
    if (!node || node.type === "note") continue;
    if (node.type !== "start" && node.type !== "schedule") numbers.set(node.id, ++seq);
    const order = NODE_OUTPUTS[node.type];
    const sorted = [...(outByNode.get(node.id) ?? [])].sort((a, b) => order.indexOf(a.sourceHandle) - order.indexOf(b.sourceHandle));
    for (const e of sorted) {
      if (visited.has(e.target) || !byId.has(e.target)) continue;
      visited.add(e.target);
      queue.push(e.target);
    }
  }
  return numbers;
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
  const numbers = graphStepNumbers(flow);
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
