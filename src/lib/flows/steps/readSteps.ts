import { NODE_OUTPUTS, type Flow, type FlowOutput } from "../types";
import { indexGraph, mainOutput, type OutlineLine, type ReadStepsResult, type StepBlock, type StepEnd, type StepList, type StepsRule } from "./model";

class Unreadable extends Error {
  constructor(readonly rule: StepsRule, readonly at?: string, readonly from?: string, message?: string) {
    super(message);
  }
}

function outlineGraph(graph: ReturnType<typeof indexGraph>, roots: string[]) {
  const lines: OutlineLine[] = [];
  const numbers = new Map<string, number>();
  function visit(id: string, depth: number, disconnected: boolean, via?: FlowOutput) {
    const number = numbers.get(id);
    if (number !== undefined) {
      if (via) lines.push({ kind: "reference", nodeId: id, number, depth, text: `Continues at step ${number}`, via });
      return;
    }
    const trigger = roots.includes(id);
    if (!trigger) {
      const number = numbers.size + 1;
      numbers.set(id, number);
      lines.push({ kind: "step", nodeId: id, number, depth, disconnected, via });
    }
    const wires = graph.ordered(id);
    for (const wire of wires) {
      // Trigger rows are represented separately in editable Steps. In the outline,
      // nothing can point back to a trigger without forming an invalid entry.
      if (roots.includes(wire.target)) continue;
      visit(wire.target, depth + (wires.length > 1 ? 1 : 0), disconnected, wire.sourceHandle);
    }
  }
  for (const id of roots) visit(id, 0, false);
  for (const id of graph.nodes.keys()) if (!numbers.has(id) && !roots.includes(id)) visit(id, 0, true);
  return { lines, numbers };
}

export function readSteps(flow: Flow): ReadStepsResult {
  const graph = indexGraph(flow);
  const { nodes, outgoing, ordered, target } = graph;
  const starts = [...nodes.values()].filter((node) => node.type === "start");
  const schedules = [...nodes.values()].filter((node) => node.type === "schedule");
  const triggers = [...starts, ...schedules].map((node) => node.id);
  const visited = new Set(triggers);
  const numbers = new Map<string, number>();
  const active = new Set<string>();
  const owningLoop = new Map<string, string | null>();

  function reach(start: string | null, stop: string | null, loop: string | null, exposed = false) {
    const reached = new Set<string>();
    const pending = start === null ? [] : [start];
    while (pending.length) {
      const id = pending.pop()!;
      if (id === stop || id === loop || reached.has(id)) continue;
      reached.add(id);
      const node = nodes.get(id)!;
      if (exposed && node.type === "parallel") {
        const nested = parallelMeet(id, stop, loop);
        // The nested Join belongs to its Parallel. Only its outputs are exposed.
        if (nested) for (const wire of ordered(nested).reverse()) pending.push(wire.target);
        continue;
      }
      for (const wire of ordered(id).reverse()) {
        if (node.type !== "loop" || wire.sourceHandle === "done") pending.push(wire.target);
      }
    }
    return reached;
  }

  function meet(entries: (string | null)[], stop: string | null, loop: string | null) {
    const reached = new Set<string>();
    const shared = new Set<string>();
    const paths = entries.map((entry) => reach(entry, stop, loop));
    for (const path of paths) for (const id of path) {
      if (reached.has(id)) shared.add(id);
      reached.add(id);
    }
    const later = new Set<string>();
    for (const id of shared) for (const wire of ordered(id)) {
      if (shared.has(wire.target) && (nodes.get(id)?.type !== "loop" || wire.sourceHandle === "done")) later.add(wire.target);
    }
    for (const id of shared) if (!later.has(id)) return id;
    return null;
  }

  const findingJoin = new Set<string>();
  function parallelMeet(id: string, stop: string | null, loop: string | null): string | null {
    if (findingJoin.has(id)) throw new Unreadable(4, id, id);
    const entries = ordered(id).map((wire) => wire.target);
    if (entries.length !== 1) return meet(entries, stop, loop);
    findingJoin.add(id);
    try {
      return [...reach(entries[0], stop, loop, true)].find((candidate) => nodes.get(candidate)?.type === "join") ?? null;
    } finally {
      findingJoin.delete(id);
    }
  }

  const splitEnd = (lists: StepList[]): StepEnd =>
    lists.some((list) => list.then === "continue") ? "continue" :
      lists.some((list) => list.then === "loop-back") ? "loop-back" : "end";

  function mark(id: string, loop: string | null) {
    visited.add(id);
    active.add(id);
    owningLoop.set(id, loop);
  }

  function readList(start: string | null, stop: string | null, loop: string | null, from?: string): StepList {
    const blocks: StepBlock[] = [];
    const entered: string[] = [];
    let at = start;
    try {
      while (at !== null && at !== stop && at !== loop) {
        const node = nodes.get(at)!;
        if (active.has(at)) throw new Unreadable(node.type === "loop" && loop !== null ? 7 : 4, at, from);
        if (visited.has(at)) throw new Unreadable(owningLoop.get(at) !== loop ? 7 : node.type === "join" ? 6 : 5, at, from);
        if (node.type === "join") throw new Unreadable(6, at, from);
        mark(at, loop);
        entered.push(at);
        from = at;
        if (node.type === "loop") {
          blocks.push({ kind: "loop", nodeId: at, each: readList(target(at, "row"), null, at, at) });
          at = target(at, "done");
        } else if (node.type === "if") {
          const yes = target(at, "true");
          const no = target(at, "false");
          const next = meet([yes, no], stop, loop);
          const then = readList(yes, next ?? stop, loop, at);
          const otherwise = readList(no, next ?? stop, loop, at);
          blocks.push({ kind: "if", nodeId: at, then, otherwise });
          if (next === null) return { blocks, then: splitEnd([then, otherwise]) };
          at = next;
        } else {
          let runId: string = at;
          let makeBlock = (ifPassed: StepList | null, ifFailed: StepList | null): StepBlock =>
            ({ kind: "step", nodeId: node.id, ifPassed, ifFailed });
          if (node.type === "parallel") {
            const joinId = parallelMeet(at, stop, loop);
            if (joinId !== null && nodes.get(joinId)?.type !== "join") throw new Unreadable(6, at);
            const branches = ordered(at).map((wire) => readList(wire.target, joinId ?? stop, loop, at!));
            makeBlock = (ifPassed, ifFailed) => ({ kind: "parallel", nodeId: node.id, branches, joinId, ifPassed, ifFailed });
            if (joinId === null) {
              if (branches.some((branch) => branch.then === "continue")) throw new Unreadable(6, at);
              blocks.push(makeBlock(null, null));
              return { blocks, then: splitEnd(branches) };
            }
            if (visited.has(joinId)) throw new Unreadable(6, at);
            mark(joinId, loop);
            entered.push(joinId);
            runId = joinId;
          }
          const failed = target(runId, "failed");
          const main = mainOutput(nodes.get(runId)!.type);
          const passed = main ? target(runId, main) : null;
          if (failed !== null) {
            const next = meet([passed, failed], stop, loop);
            const boundary = next ?? stop;
            const ifFailed = readList(failed, boundary, loop, runId);
            if ((passed !== boundary && (next !== null || ifFailed.then !== "end" || passed === null)) ||
                (passed === null && ifFailed.then === "loop-back")) {
              const ifPassed = readList(passed, boundary, loop, runId);
              blocks.push(makeBlock(ifPassed, ifFailed));
              if (next === null) return { blocks, then: splitEnd([ifPassed, ifFailed]) };
              at = next;
            } else {
              blocks.push(makeBlock(null, ifFailed));
              at = passed;
            }
          } else {
            blocks.push(makeBlock(null, null));
            at = passed;
          }
          from = runId;
        }
      }
      return { blocks, then: at === null ? "end" : at === stop ? "continue" : "loop-back" };
    } finally {
      for (const id of entered) active.delete(id);
    }
  }

  try {
    const entry = triggers[0];
    if (!entry || starts.length > 1 || (!starts.length && schedules.length !== 1)) throw new Unreadable(1);
    const first = target(entry, "next");
    if (triggers.some((id) => target(id, "next") !== first) ||
        [...outgoing.values()].some((wires) => wires.some((wire) => triggers.includes(wire.target)))) throw new Unreadable(1);
    const notes = new Set(flow.nodes.filter((node) => node.type === "note").map((node) => node.id));
    for (const wire of flow.edges) {
      if (notes.has(wire.source) || notes.has(wire.target)) continue;
      const source = nodes.get(wire.source);
      if (!source || !nodes.has(wire.target) || !NODE_OUTPUTS[source.type].includes(wire.sourceHandle)) {
        throw new Unreadable(7, undefined, undefined, "A wire points to a missing step or leaves an unavailable output.");
      }
    }
    for (const [id, wires] of outgoing) {
      const handles = new Set<FlowOutput>();
      for (const wire of wires) {
        if (wire.sourceHandle !== "branches" && handles.has(wire.sourceHandle)) throw new Unreadable(3, id);
        handles.add(wire.sourceHandle);
      }
    }
    const steps = readList(first, null, null, entry);
    if (visited.size !== nodes.size) throw new Unreadable(2);
    // Number the displayed blocks in sentence order, including the Join before its outcomes.
    function number(list: StepList) {
      for (const block of list.blocks) {
        numbers.set(block.nodeId, numbers.size + 1);
        if (block.kind === "if") { number(block.then); number(block.otherwise); }
        if (block.kind === "loop") number(block.each);
        if (block.kind === "parallel") {
          for (const branch of block.branches) number(branch);
          if (block.joinId) numbers.set(block.joinId, numbers.size + 1);
        }
        if (block.kind === "step" || block.kind === "parallel") {
          if (block.ifPassed) number(block.ifPassed);
          if (block.ifFailed) number(block.ifFailed);
        }
      }
    }
    number(steps);
    return { editable: true, steps, triggers, numbers };
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    const { lines, numbers } = outlineGraph(graph, triggers);
    const at = error.at ? numbers.get(error.at) : undefined;
    const from = error.from ? numbers.get(error.from) : undefined;
    const why = {
      1: !triggers.length ? "This flow has no Start or Schedule." : "This flow starts in more than one place.",
      2: "Some steps are not connected.",
      3: "One output has two wires.",
      4: from && at ? `Step ${from} goes back to step ${at}.` : "A step goes back to an earlier step.",
      5: `Two paths cross${at ? ` at step ${at}` : ""}.`,
      6: `The branches${at ? ` of step ${at}` : ""} meet in different places or have an unmatched Join.`,
      7: `A path leaves its loop${at ? ` at step ${at}` : ""}.`,
    }[error.rule];
    return { editable: false, rule: error.rule, why: error.message || why, outline: lines };
  }
}
