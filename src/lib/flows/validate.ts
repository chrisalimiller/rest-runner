import { loopRowIndices } from "./loopRows";
import { loopBodyIds, loopCaptureSourceIds } from "./progress";
import type { TestSuite } from "../testing/types";
import { nodeLabel, type RequestLookup } from "./flows";
import { parseCsv } from "../csv";
import { scheduleProblem } from "./schedule";
import { checkCaptureLabel, checkCapturePath } from "../capture";
import { checkKeepPath, checkValueName, MAX_FLOW_KEEPS, MAX_FLOW_TAKES, nodeCanRepeat, nodeReadVars } from "./values";
import { MULTI_WIRE_OUTPUTS, NODE_OUTPUTS, type Flow, type FlowNode } from "./types";

export interface FlowProblem {
  /** error: the flow cannot start. warning: it can, but something looks wrong. */
  level: "error" | "warning";
  /** The node the problem is on, when it is on one. */
  nodeId?: string;
  message: string;
}

export interface ValidateOptions {
  /** The node a run starts from. Missing means the Start node. */
  entryNodeId?: string;
  /** Ids of the environments that exist. When given, a Schedule step pinned to another id is an error. */
  environmentIds?: string[];
}

/** Sources whose `property` must be filled in. */
const NEEDS_PROPERTY = new Set(["header", "variable"]);
/** Sources of a Run request check whose `property` must be filled in. */
const NEEDS_ASSERTION_PROPERTY = new Set(["header", "json"]);

function itemProblems(node: FlowNode, suites: TestSuite[], findRequest: RequestLookup, environmentIds?: string[]): string[] {
  switch (node.type) {
    case "run-case": {
      if (!node.suiteId || !node.caseId) return ["Pick a test case to run."];
      const suite = suites.find((s) => s.id === node.suiteId);
      if (!suite) return ["The suite this step runs was deleted. Pick another case."];
      const tc = suite.cases.find((c) => c.id === node.caseId);
      if (!tc) return [`The case this step runs was deleted from "${suite.name}". Pick another case.`];
      return tc.blocked ? [`The request of the case "${tc.name}" is missing. Pick another case.`] : [];
    }
    case "run-suite": {
      if (!node.suiteId) return ["Pick a suite to run."];
      const suite = suites.find((s) => s.id === node.suiteId);
      if (!suite) return ["The suite this step runs was deleted. Pick another suite."];
      if (!suite.cases.some((c) => c.enabled)) return [`"${suite.name}" has no cases turned on, so there is nothing to run.`];
      return [];
    }
    case "run-request":
      if (!node.requestId) return ["Pick a saved request to run."];
      if (!findRequest(node.requestId)) return ["The saved request this step runs was deleted. Pick another request."];
      return [];
    case "if":
      if (NEEDS_PROPERTY.has(node.condition.source) && node.condition.property.trim() === "") {
        return [node.condition.source === "variable" ? "Enter the variable name to check." : "Enter the header name to check."];
      }
      return [];
    case "set-var":
      return node.name.trim() === "" ? ["Enter a variable name."] : [];
    case "schedule": {
      const problem = scheduleProblem(node.schedule);
      const out = problem ? [problem] : [];
      if (environmentIds && typeof node.environmentId === "string" && !environmentIds.includes(node.environmentId)) {
        out.push("Its environment was deleted. Pick another environment.");
      }
      return out;
    }
    case "loop": {
      if (!node.data) return ["Load a CSV file for the loop to go through."];
      const csv = parseCsv(node.data.text);
      if (csv.headers.length === 0) return [`${node.data.name} has no header row.`];
      if (loopRowIndices(node.data, csv.rows.length).length === 0 && csv.rows.length > 0) return ["No rows are selected for the loop. Pick at least one row."];
      return [];
    }
    default:
      return [];
  }
}

/** Everything that stops a flow from starting (errors), plus things that look wrong but don't (warnings). */
export function validateFlow(flow: Flow, suites: TestSuite[], findRequest: RequestLookup, options: ValidateOptions = {}): FlowProblem[] {
  const problems: FlowProblem[] = [];
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const starts = flow.nodes.filter((n) => n.type === "start");
  const schedules = flow.nodes.filter((n) => n.type === "schedule");

  let entry: FlowNode | undefined;
  if (options.entryNodeId) {
    entry = byId.get(options.entryNodeId);
    if (!entry) problems.push({ level: "error", message: "The step this run starts from is no longer in the flow." });
  } else if (starts.length === 0 && schedules.length === 1) {
    // With no Start, Run starts from the only Schedule.
    entry = schedules[0];
  } else if (starts.length === 0) {
    problems.push({
      level: "error",
      message: schedules.length ? "Add a Start node to run this flow with the Run button. Schedules start it on their own." : "Add a Start node: a run begins there.",
    });
  } else if (starts.length > 1) {
    for (const s of starts.slice(1)) problems.push({ level: "error", nodeId: s.id, message: "A flow has one Start node. Remove this one." });
    entry = starts[0];
  } else {
    entry = starts[0];
  }

  const items = { suites, requests: [], findRequest };
  const readsByNode = flow.nodes.some((n) => n.type === "run-request" && (n.keeps?.length ?? 0) > 0)
    ? new Map(flow.nodes.map((n) => [n.id, nodeReadVars(n, items)]))
    : null;

  for (const node of flow.nodes) {
    for (const message of itemProblems(node, suites, findRequest, options.environmentIds)) problems.push({ level: "error", nodeId: node.id, message });
    if (node.type === "run-request") {
      for (const a of node.assertions ?? []) {
        if (!a.enabled || !NEEDS_ASSERTION_PROPERTY.has(a.source) || a.property.trim() !== "") continue;
        problems.push({ level: "warning", nodeId: node.id, message: a.source === "json" ? "A check has no JSON path, so it will fail. Enter one or turn the check off." : "A check has no header name, so it will fail. Enter one or turn the check off." });
      }
      if ((node.keeps?.length ?? 0) > MAX_FLOW_KEEPS) {
        problems.push({ level: "error", nodeId: node.id, message: `A step can keep at most ${MAX_FLOW_KEEPS} values.` });
      }
      if ((node.takes?.length ?? 0) > MAX_FLOW_TAKES) {
        problems.push({ level: "error", nodeId: node.id, message: `A step can set at most ${MAX_FLOW_TAKES} values.` });
      }
      const seenKeeps = new Set<string>();
      const dupKeeps = new Set<string>();
      // Asked only when nothing else reads a name: it walks the wires.
      let repeats: boolean | undefined;
      const repeatSelf = () => (repeats ??= nodeCanRepeat(flow, node.id));
      for (const k of node.keeps ?? []) {
        const name = k.name.trim();
        const nameProblem = checkValueName(k.name);
        const pathProblem = checkKeepPath(k.path);
        if (nameProblem) problems.push({ level: "error", nodeId: node.id, message: `Kept value: ${nameProblem}` });
        if (pathProblem) problems.push({ level: "error", nodeId: node.id, message: `Kept value${name ? ` "${name}"` : ""}: ${pathProblem}` });
        if (name) {
          if (seenKeeps.has(name)) {
            if (!dupKeeps.has(name)) {
              dupKeeps.add(name);
              problems.push({ level: "error", nodeId: node.id, message: `Variable "${name}" is kept more than once on this step.` });
            }
          } else {
            seenKeeps.add(name);
            if (readsByNode) {
              let used = false;
              for (const [otherId, reads] of readsByNode) {
                if ((reads.dynamic || reads.names.has(name)) && (otherId !== node.id || repeatSelf())) {
                  used = true;
                  break;
                }
              }
              if (!used) {
                problems.push({ level: "warning", nodeId: node.id, message: `Kept variable "${name}" is not used by any step in this flow.` });
              }
            }
          }
        }
      }
      const seenTakes = new Set<string>();
      const dupTakes = new Set<string>();
      for (const t of node.takes ?? []) {
        const name = t.name.trim();
        const nameProblem = checkValueName(t.name);
        if (nameProblem) problems.push({ level: "error", nodeId: node.id, message: `Set for this step: ${nameProblem}` });
        else if (seenTakes.has(name)) {
          if (!dupTakes.has(name)) {
            dupTakes.add(name);
            problems.push({ level: "error", nodeId: node.id, message: `Variable "${name}" is set more than once for this step.` });
          }
        } else {
          seenTakes.add(name);
        }
      }
    }
    if (node.type === "run-case") {
      const tc = suites.find((s) => s.id === node.suiteId)?.cases.find((c) => c.id === node.caseId);
      if (tc && !tc.enabled) problems.push({ level: "warning", nodeId: node.id, message: `"${tc.name}" is turned off in its suite. The flow runs it anyway.` });
    }
  }

  for (const edge of flow.edges) {
    const source = byId.get(edge.source);
    if (!source || !byId.has(edge.target) || !NODE_OUTPUTS[source.type].includes(edge.sourceHandle)) {
      problems.push({ level: "error", nodeId: source?.id, message: "A wire points at a step that no longer exists. Remove it." });
    }
    if (byId.get(edge.target)?.type === "start" || byId.get(edge.target)?.type === "schedule") {
      problems.push({ level: "error", nodeId: edge.target, message: `Nothing can be wired into ${byId.get(edge.target)!.type === "start" ? "Start" : "a Schedule"}.` });
    }
    if (byId.get(edge.target)?.type === "note") {
      problems.push({ level: "error", nodeId: edge.target, message: "Sticky notes are never run, so nothing can be wired into one." });
    }
  }

  for (const node of flow.nodes) {
    for (const output of NODE_OUTPUTS[node.type]) {
      if (MULTI_WIRE_OUTPUTS.includes(output)) continue;
      const count = flow.edges.filter((e) => e.source === node.id && e.sourceHandle === output).length;
      if (count > 1) {
        problems.push({
          level: "error",
          nodeId: node.id,
          message: `The "${output}" output of "${nodeLabel(node, suites, findRequest)}" has ${count} wires. Wire it to one step.`,
        });
      }
    }
  }

  for (const node of flow.nodes) {
    const label = () => nodeLabel(node, suites, findRequest);
    const out = flow.edges.filter((e) => e.source === node.id);
    const into = flow.edges.filter((e) => e.target === node.id);
    if (node.type === "parallel" && out.length < 2) {
      problems.push({ level: "warning", nodeId: node.id, message: `"${label()}" has ${out.length === 0 ? "no branches" : "one branch"}. Wire two or more steps from it to run them at the same time.` });
    }
    if (node.type === "join" && into.length < 2) {
      problems.push({ level: "warning", nodeId: node.id, message: `"${label()}" has ${into.length === 0 ? "nothing" : "one wire"} coming in. Wire the end of each parallel branch into it.` });
    }
    if (node.type === "loop" && !out.some((e) => e.sourceHandle === "row")) {
      problems.push({ level: "warning", nodeId: node.id, message: `Nothing is wired to the "each row" output of "${label()}", so it does nothing per row.` });
    }
  }

  for (const node of flow.nodes) {
    if (node.type !== "loop" || !node.captures?.length) continue;
    const body = loopBodyIds(flow, node.id);
    const sources = new Set(loopCaptureSourceIds(flow, node.id));
    for (const rule of node.captures) {
      if (rule.label.trim() === "" && rule.path.trim() === "") continue; // a column added and not filled in yet is left out
      const name = rule.label.trim() || "a captured column";
      const source = rule.sourceNodeId ? byId.get(rule.sourceNodeId) : undefined;
      const problem =
        checkCaptureLabel(rule.label) ??
        checkCapturePath(rule.path) ??
        (!source || source.type !== "run-request"
          ? "Pick the Run request step this value comes from."
          : !body.has(source.id)
            ? `"${nodeLabel(source, suites, findRequest)}" is not inside this loop.`
            : !sources.has(source.id)
              ? `"${nodeLabel(source, suites, findRequest)}" is inside a loop nested in this one. Capture it on that loop instead.`
              : null);
      if (problem) problems.push({ level: "error", nodeId: node.id, message: `Captured column "${name}": ${problem}` });
    }
  }

  const inLoops = new Set<string>();
  for (const n of flow.nodes) if (n.type === "loop") for (const id of loopBodyIds(flow, n.id)) inLoops.add(id);
  for (const node of flow.nodes) {
    if (node.type === "end-row" && !inLoops.has(node.id)) {
      problems.push({ level: "warning", nodeId: node.id, message: `"${nodeLabel(node, suites, findRequest)}" is not inside a Loop over CSV. Outside a loop it ends the whole flow as ${node.result}.` });
    }
  }

  if (entry || schedules.length) {
    const roots = [...new Set([...(entry ? [entry.id] : []), ...starts.map((n) => n.id), ...schedules.map((n) => n.id)])];
    const reached = new Set<string>(roots);
    const queue = [...roots];
    while (queue.length) {
      const id = queue.shift()!;
      for (const e of flow.edges) {
        if (e.source === id && !reached.has(e.target)) {
          reached.add(e.target);
          queue.push(e.target);
        }
      }
    }
    for (const node of flow.nodes) {
      if (!reached.has(node.id) && node.type !== "start" && node.type !== "schedule" && node.type !== "note") {
        problems.push({ level: "warning", nodeId: node.id, message: `"${nodeLabel(node, suites, findRequest)}" is not wired from the start, so it never runs.` });
      }
    }
  }

  return problems;
}

export function hasErrors(problems: FlowProblem[]): boolean {
  return problems.some((p) => p.level === "error");
}
