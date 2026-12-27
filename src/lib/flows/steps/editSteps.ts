import { freeSpotRightOf } from "../flows";
import type { FlowItems } from "../items";
import { nodeSize, tidyLayout } from "../layout";
import { loopCaptureSourceIds } from "../progress";
import { NODE_OUTPUTS, type Flow, type FlowNode, type FlowOutput, type IfNode, type LoopNode, type RunRequestNode, type RunNode, type ScheduleNode } from "../types";
import { validateFlow } from "../validate";
import { indexGraph, mainOutput, type StepBlock, type StepList } from "./model";
import { readSteps } from "./readSteps";
import { compileSteps, type StepLocation } from "./writeSteps";

export type StepPlace =
  | { kind: "first" }
  | { kind: "after"; nodeId: string }
  | { kind: "side"; nodeId: string; output: FlowOutput };

export type StepEdit =
  | { kind: "add"; place: StepPlace; node: FlowNode }
  | { kind: "add-if"; place: StepPlace; node: IfNode; first: FlowNode }
  | { kind: "add-loop"; place: StepPlace; node: LoopNode; first: FlowNode }
  | { kind: "add-parallel"; place: StepPlace; node: Extract<FlowNode, { type: "parallel" }>; branches: FlowNode[] }
  | { kind: "branch"; nodeId: string; node: FlowNode }
  | { kind: "schedule"; node: ScheduleNode }
  | { kind: "delete"; nodeId: string }
  | { kind: "move"; nodeId: string; place: StepPlace }
  | { kind: "wrap"; nodeIds: readonly string[]; node: IfNode | LoopNode }
  | { kind: "change-side"; nodeId: string; output: FlowOutput; target: string | null }
  | { kind: "swap-sides"; nodeId: string }
  | { kind: "retry"; nodeId: string; retry: RunNode["retry"] }
  | { kind: "values"; nodeId: string; settings: Pick<RunRequestNode, "keeps" | "takes"> }
  | { kind: "checks"; nodeId: string; assertions: RunRequestNode["assertions"] };

export type StepEditResult =
  | { ok: true; flow: Flow; dropped: string[]; focus: string | null }
  | { ok: false; flow: Flow; why: string };

type Port = { source: string; output: FlowOutput };
type EditItems = Pick<FlowItems, "suites" | "findRequest">;

class Refused extends Error {}

function children(block: StepBlock): StepList[] {
  switch (block.kind) {
    case "if": return [block.then, block.otherwise];
    case "loop": return [block.each];
    case "step": return [block.ifPassed, block.ifFailed].filter((list) => list !== null);
    case "parallel": return [...block.branches, ...[block.ifPassed, block.ifFailed].filter((list) => list !== null)];
  }
}

function owned(block: StepBlock): Set<string> {
  const ids = new Set([block.nodeId]);
  if (block.kind === "parallel" && block.joinId) ids.add(block.joinId);
  for (const list of children(block)) for (const child of list.blocks) for (const id of owned(child)) ids.add(id);
  return ids;
}

export function editSteps(flow: Flow, edit: StepEdit, items: EditItems): StepEditResult {
  const model = readSteps(flow);
  if (!model.editable) return { ok: false, flow, why: model.why };
  const { triggers } = model;
  const { locations } = compileSteps(flow, model);
  const original = indexGraph(flow);
  const draft = { ...flow, nodes: [...flow.nodes], edges: [...flow.edges] };
  const dropped: string[] = [];
  let focus: string | null = null;
  const added = new Map<string, string | null>();
  const usedIds = new Set([...flow.nodes, ...flow.edges].map((item) => item.id));
  let nextId = 1;
  const allocate = () => {
    while (usedIds.has(`steps-${nextId}`)) nextId++;
    const id = `steps-${nextId++}`;
    usedIds.add(id);
    return id;
  };
  const refuse = (why: string): never => { throw new Refused(why); };
  const nodeAt = (id: string) => draft.nodes.find((node) => node.id === id) ?? refuse("That step is no longer in the flow.");
  const locationAt = (id: string) => locations.get(id) ?? refuse("Choose a step in the list.");
  const put = (node: FlowNode, anchor: string | null) => {
    if (draft.nodes.some((other) => other.id === node.id)) refuse("That step is already in the flow.");
    if (node.type === "start" || node.type === "note") refuse("Choose a step that can run in the list.");
    added.set(node.id, anchor);
    usedIds.add(node.id);
    draft.nodes.push(node);
  };
  const port = (source: string, output: FlowOutput): Port => ({ source, output });
  const setWire = ({ source, output }: Port, target: string | null) => {
    const at = output === "branches" ? -1 : draft.edges.findIndex((wire) => wire.source === source && wire.sourceHandle === output);
    if (at >= 0) {
      if (target === null) draft.edges.splice(at, 1);
      else draft.edges[at] = { ...draft.edges[at], target };
    } else if (target !== null) {
      draft.edges.push({ id: allocate(), source, sourceHandle: output, target });
    }
  };
  const outputAt = (id: string, output: FlowOutput) => {
    if (!NODE_OUTPUTS[nodeAt(id).type].includes(output)) refuse("That step has no such output.");
    return port(id, output);
  };
  const currentTarget = (id: string, handle: FlowOutput) =>
    draft.edges.find((wire) => wire.source === id && wire.sourceHandle === handle)?.target ?? null;

  // Open branch ends follow ordinary completion. An unwired failure and End row still end their path.
  function openEnds(id: string, boundary: string | null, seen = new Set<string>(), within?: ReadonlySet<string>): Port[] {
    if (seen.has(id) || id === boundary || (within && !within.has(id))) return [];
    seen.add(id);
    const node = nodeAt(id);
    const follow = (output: FlowOutput, open: boolean): Port[] => {
      const target = currentTarget(id, output);
      if (target === boundary && (target !== null || open)) return [port(id, output)];
      if (target === null || target === locations.get(id)?.loop) return [];
      return openEnds(target, boundary, seen, within);
    };
    if (node.type === "if") return [...follow("true", true), ...follow("false", true)];
    if (node.type === "parallel") {
      const parallel = locations.get(id)?.block;
      if (parallel?.kind === "parallel" && parallel.joinId) return openEnds(parallel.joinId, boundary, seen, within);
      if (within) return [];
      return [port(makeJoin(id), "passed")];
    }
    const main = mainOutput(node.type);
    if (!main) return [];
    return [...follow(main, true), ...(main === "passed" ? follow("failed", false) : [])];
  }

  function makeJoin(id: string): string {
    const join: FlowNode = { id: allocate(), type: "join", position: { x: 0, y: 0 } };
    put(join, id);
    const branches = draft.edges.filter((wire) => wire.source === id && wire.sourceHandle === "branches");
    // A Parallel needs an incoming branch to own a new Join.
    if (!branches.length) setWire(port(id, "branches"), join.id);
    for (const wire of branches) for (const end of openEnds(wire.target, null)) setWire(end, join.id);
    return join.id;
  }

  function splice(place: StepPlace, id: string): { next: string | null; anchor: string | null } {
    if (place.kind === "first") {
      const next = currentTarget(triggers[0], "next");
      for (const trigger of triggers) setWire(port(trigger, "next"), id);
      return { next, anchor: triggers[0] };
    }
    const anchor = place.nodeId;
    const node = nodeAt(anchor);
    if (place.kind === "side") {
      if (place.output === "branches") return refuse("Use Add branch to add a parallel branch.");
      const next = currentTarget(anchor, place.output);
      setWire(outputAt(anchor, place.output), id);
      return { next, anchor };
    }
    const block = locations.get(anchor)?.block;
    if (node.type === "if") {
      const next = locationAt(anchor).next;
      const ports = openEnds(anchor, next);
      if (!ports.length) return refuse("Every path already ends here.");
      for (const end of ports) setWire(end, id);
      return { next, anchor };
    }
    const source = node.type === "parallel" ? (block?.kind === "parallel" ? block.joinId : null) ?? makeJoin(anchor) : anchor;
    const output = mainOutput(nodeAt(source).type) ?? refuse("This step ends the path.");
    const next = currentTarget(source, output);
    setWire(port(source, output), id);
    return { next, anchor: source };
  }

  function add(place: StepPlace, node: FlowNode, connect = true) {
    const { next, anchor } = splice(place, node.id);
    put(node, anchor);
    const main = mainOutput(node.type);
    if (connect && next !== null && !main) refuse("This step cannot continue to the next step.");
    if (connect && main) setWire(port(node.id, main), next);
    return next;
  }

  function finishChain(node: FlowNode, next: string | null) {
    const output = mainOutput(node.type);
    if (output) setWire(port(node.id, output), next);
    else if (next !== null) refuse("The new branch step cannot continue to the next step.");
  }

  function redirectIncoming(id: string, to: string | null) {
    draft.edges = draft.edges.flatMap((wire) =>
      wire.target !== id ? [wire] : to === null || wire.source === to ? [] : [{ ...wire, target: to }],
    );
  }

  function continuation(location: StepLocation) {
    const { block, next, loop } = location;
    if (block.kind === "if" || block.kind === "loop") return next;
    if (block.kind === "parallel" && !block.joinId) return null;
    if (block.ifPassed?.then === "end") return null;
    if (block.ifPassed?.then === "loop-back") return loop;
    return next;
  }

  try {
    switch (edit.kind) {
      case "add":
        add(edit.place, edit.node);
        focus = edit.node.id;
        break;
      case "add-if": {
        const next = add(edit.place, edit.node, false);
        put(edit.first, edit.node.id);
        setWire(port(edit.node.id, "true"), edit.first.id);
        setWire(port(edit.node.id, "false"), next);
        finishChain(edit.first, next);
        focus = edit.node.id;
        break;
      }
      case "add-loop":
        add(edit.place, edit.node);
        put(edit.first, edit.node.id);
        setWire(port(edit.node.id, "row"), edit.first.id);
        focus = edit.node.id;
        break;
      case "add-parallel": {
        const next = add(edit.place, edit.node, false);
        for (const branch of edit.branches) {
          put(branch, edit.node.id);
          setWire(port(edit.node.id, "branches"), branch.id);
        }
        if (next !== null) setWire(port(makeJoin(edit.node.id), "passed"), next);
        focus = edit.node.id;
        break;
      }
      case "branch": {
        const block = locationAt(edit.nodeId).block;
        if (block.kind !== "parallel" || block.nodeId !== edit.nodeId) return refuse("Choose the Parallel step to add a branch.");
        put(edit.node, edit.nodeId);
        setWire(port(edit.nodeId, "branches"), edit.node.id);
        if (block.joinId) finishChain(edit.node, block.joinId);
        else makeJoin(edit.nodeId);
        focus = edit.node.id;
        break;
      }
      case "schedule":
        put({ ...edit.node, enabled: false }, triggers.at(-1) ?? null);
        setWire(port(edit.node.id, "next"), original.target(triggers[0], "next"));
        focus = edit.node.id;
        break;
      case "delete":
      case "move": {
        const location = locationAt(edit.nodeId);
        const { block } = location;
        const ids = owned(block);
        const next = continuation(location);
        if (edit.kind === "delete") {
          if (block.nodeId !== edit.nodeId) return refuse("Delete the Parallel step to remove its Join.");
          redirectIncoming(block.nodeId, next);
          const removed = draft.nodes.filter((node) => ids.has(node.id));
          draft.nodes = draft.nodes.filter((node) => !ids.has(node.id));
          draft.edges = draft.edges.filter((wire) => !ids.has(wire.source) && !ids.has(wire.target));
          if (ids.size > 1) dropped.push(`Removed ${ids.size - 1} nested ${ids.size === 2 ? "step" : "steps"}.`);
          for (const node of removed) if (node.type === "loop") {
            for (const capture of node.captures ?? []) dropped.push(`Removed loop capture "${capture.label}".`);
          }
          focus = next ?? location.previous;
        } else {
          if (block.nodeId !== edit.nodeId || (edit.place.kind !== "first" && ids.has(edit.place.nodeId))) {
            return refuse("A step cannot move into itself or one of its own paths.");
          }
          // Find continuation wires before detaching. Keep early ends and failure routes within the block.
          const exits = next === null ? openEnds(block.nodeId, null, new Set(), ids) :
            draft.edges.filter((wire) => ids.has(wire.source) && wire.target === next).map((wire) => port(wire.source, wire.sourceHandle));
          const leaving = draft.edges.filter((wire) => ids.has(wire.source) && !ids.has(wire.target));
          redirectIncoming(block.nodeId, next);
          draft.edges = draft.edges.filter((wire) => !(ids.has(wire.source) && !ids.has(wire.target)));
          const destination = splice(edit.place, block.nodeId);
          if (!exits.length && destination.next !== null && block.kind === "parallel" && !block.joinId) {
            exits.push(port(makeJoin(block.nodeId), "passed"));
          }
          if (!exits.length && destination.next !== null) return refuse("This step cannot continue at the new place.");
          for (const exit of exits) setWire(exit, destination.next);
          for (const wire of leaving) {
            if (exits.some((exit) => exit.source === wire.source && exit.output === wire.sourceHandle)) continue;
            if (wire.target === location.loop && edit.place.kind !== "first") {
              const newLoop = edit.place.kind === "side" && edit.place.output === "row" ? edit.place.nodeId : locations.get(edit.place.nodeId)?.loop;
              if (newLoop) { setWire(port(wire.source, wire.sourceHandle), newLoop); continue; }
            }
            return refuse("Move this step within its current path to keep its outgoing wires.");
          }
          focus = block.nodeId;
        }
        break;
      }
      case "wrap": {
        const [first, ...rest] = edit.nodeIds;
        if (!first) return refuse("Choose the steps to wrap.");
        const selected: StepLocation[] = [locationAt(first)];
        for (const id of rest) {
          const previous = selected.at(-1)!;
          const location = locationAt(id);
          if (previous.next !== id || location.previous !== previous.block.nodeId) return refuse("Choose consecutive steps in one path.");
          selected.push(location);
        }
        const last = selected.at(-1)!;
        const next = continuation(last);
        const ids = new Set(selected.flatMap(({ block }) => [...owned(block)]));
        if (ids.has(next ?? "")) return refuse("The selected path cannot continue into itself.");
        const exits = draft.edges.filter((wire) => ids.has(wire.source) && wire.target === next);
        redirectIncoming(first, edit.node.id);
        put(edit.node, selected[0].previous);
        if (edit.node.type === "loop") {
          if (draft.edges.some((wire) => ids.has(wire.source) && wire.target !== next && !ids.has(wire.target))) {
            return refuse("A path inside the new loop would leave it early.");
          }
          for (const wire of exits) setWire(port(wire.source, wire.sourceHandle), edit.node.id);
          setWire(port(edit.node.id, "row"), first);
          setWire(port(edit.node.id, "done"), next);
        } else {
          setWire(port(edit.node.id, "true"), first);
          setWire(port(edit.node.id, "false"), next);
        }
        focus = edit.node.id;
        break;
      }
      case "change-side":
        if (edit.output === "branches") return refuse("Choose a single output to change.");
        if (edit.target !== null) nodeAt(edit.target);
        setWire(outputAt(edit.nodeId, edit.output), edit.target);
        focus = edit.nodeId;
        break;
      case "swap-sides": {
        const node = nodeAt(edit.nodeId);
        const outputs = node.type === "if" ? ["true", "false"] as const :
          "retry" in node || node.type === "join" ? ["passed", "failed"] as const : null;
        if (!outputs) return refuse("Choose an If, Run, or Join step to swap its sides.");
        const [left, right] = outputs;
        const leftTarget = currentTarget(node.id, left);
        const rightTarget = currentTarget(node.id, right);
        setWire(port(node.id, left), rightTarget);
        setWire(port(node.id, right), leftTarget);
        focus = node.id;
        break;
      }
      case "retry":
      case "values":
      case "checks": {
        const node = nodeAt(edit.nodeId);
        let changed: FlowNode = node;
        if (edit.kind === "retry" && "retry" in node) changed = { ...node, retry: edit.retry };
        if (edit.kind === "values" && node.type === "run-request") changed = { ...node, ...edit.settings };
        if (edit.kind === "checks" && node.type === "run-request") changed = { ...node, assertions: edit.assertions };
        if (changed === node) return refuse("Choose a Run step that supports this setting.");
        draft.nodes = draft.nodes.map((candidate) => candidate.id === node.id ? changed : candidate);
        focus = node.id;
        break;
      }
    }

    const result = readSteps(draft);
    if (!result.editable) return refuse(result.why);
    if (edit.kind === "delete" || edit.kind === "move" || edit.kind === "wrap" || edit.kind === "change-side") {
      const present = new Set(draft.nodes.map((node) => node.id));
      draft.nodes = draft.nodes.map((node) => {
        if (node.type !== "loop" || !node.captures?.length) return node;
        const before = new Set(loopCaptureSourceIds(flow, node.id));
        const after = new Set(loopCaptureSourceIds(draft, node.id));
        const captures = node.captures.filter((capture) => {
          const source = capture.sourceNodeId;
          if (!source || (present.has(source) && (!before.has(source) || after.has(source)))) return true;
          dropped.push(`Removed loop capture "${capture.label}".`);
          return false;
        });
        return captures.length === node.captures.length ? node : { ...node, captures };
      });
    }
    const errors = (value: Flow) => validateFlow(value, items.suites, items.findRequest).filter((problem) => problem.level === "error");
    const before = new Set(errors(flow).map((problem) => JSON.stringify([problem.nodeId, problem.message])));
    const problem = errors(draft).find((problem) => !before.has(JSON.stringify([problem.nodeId, problem.message])));
    if (problem) return refuse(problem.message);

    if (added.size) {
      const oldLayout = tidyLayout(flow);
      const wasTidy = flow.nodes.every((node) => {
        const position = oldLayout.get(node.id);
        return !position || (position.x === node.position.x && position.y === node.position.y);
      });
      const layout = wasTidy ? tidyLayout(draft) : null;
      const placed = draft.nodes.filter((node) => !added.has(node.id));
      for (const [id, anchor] of added) {
        const node = nodeAt(id);
        const from = placed.find((candidate) => candidate.id === anchor)?.position ?? node.position;
        const preferred = layout?.get(id);
        const size = nodeSize(node);
        const overlaps = preferred && placed.some((other) => {
          if (other.type === "note") return false;
          const bounds = nodeSize(other);
          return preferred.x < other.position.x + bounds.width && preferred.x + size.width > other.position.x &&
            preferred.y < other.position.y + bounds.height && preferred.y + size.height > other.position.y;
        });
        const position = preferred && !overlaps ? preferred : freeSpotRightOf({ ...draft, nodes: placed }, from);
        placed.push({ ...node, position });
      }
      const placedById = new Map(placed.map((node) => [node.id, node]));
      draft.nodes = draft.nodes.map((node) => placedById.get(node.id)!);
    }
    return { ok: true, flow: draft, dropped, focus };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { ok: false, flow, why: error.message };
  }
}
