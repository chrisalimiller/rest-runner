import { newNode } from "../flows";
import type { FlowItems } from "../items";
import type { Flow, FlowNode, FlowOutput, IfNode, LoopNode, RunRequestNode } from "../types";
import { validateFlow } from "../validate";
import type { StepEdit, StepPlace } from "./editSteps";
import type { StepBlock, StepList } from "./model";
import type { StepSuggestion } from "./suggestSteps";

export interface StepOrderEntry {
  nodeId: string;
  depth: number;
  inLoop: boolean;
  /** The list containing this block, and its index within that list. */
  siblings: readonly StepBlock[];
  index: number;
  /** The place representing the start of this list (for moving index 1 to index 0). */
  listStart: StepPlace;
  /** True when this entry is the Join row of a Parallel block (not independently movable/deletable). */
  isJoin?: boolean;
}

/** Flattens a StepList into display order for keyboard navigation and Move Up/Down calculation. */
export function flattenStepOrder(
  list: StepList,
  listStart: StepPlace = { kind: "first" },
  depth = 0,
  inLoop = false,
): StepOrderEntry[] {
  const out: StepOrderEntry[] = [];
  list.blocks.forEach((block, index) => {
    out.push({ nodeId: block.nodeId, depth, inLoop, siblings: list.blocks, index, listStart });
    if (block.kind === "if") {
      out.push(...flattenStepOrder(block.then, { kind: "side", nodeId: block.nodeId, output: "true" }, depth + 1, inLoop));
      out.push(...flattenStepOrder(block.otherwise, { kind: "side", nodeId: block.nodeId, output: "false" }, depth + 1, inLoop));
    } else if (block.kind === "loop") {
      out.push(...flattenStepOrder(block.each, { kind: "side", nodeId: block.nodeId, output: "row" }, depth + 1, true));
    } else if (block.kind === "parallel") {
      for (const branch of block.branches) {
        out.push(...flattenStepOrder(branch, { kind: "side", nodeId: block.nodeId, output: "branches" }, depth + 1, inLoop));
      }
      if (block.joinId) {
        out.push({ nodeId: block.joinId, depth, inLoop, siblings: list.blocks, index, listStart, isJoin: true });
        if (block.ifPassed) out.push(...flattenStepOrder(block.ifPassed, { kind: "side", nodeId: block.joinId, output: "passed" }, depth + 1, inLoop));
        if (block.ifFailed) out.push(...flattenStepOrder(block.ifFailed, { kind: "side", nodeId: block.joinId, output: "failed" }, depth + 1, inLoop));
      }
    } else {
      if (block.ifPassed) out.push(...flattenStepOrder(block.ifPassed, { kind: "side", nodeId: block.nodeId, output: "passed" }, depth + 1, inLoop));
      if (block.ifFailed) out.push(...flattenStepOrder(block.ifFailed, { kind: "side", nodeId: block.nodeId, output: "failed" }, depth + 1, inLoop));
    }
  });
  return out;
}

/** Computes the target StepPlace for moving a step one slot up or down within its own list, or null if not possible. */
export function adjacentMovePlace(entry: StepOrderEntry, direction: "up" | "down"): StepPlace | null {
  if (entry.isJoin) return null;
  if (entry.listStart.kind === "side" && entry.listStart.output === "branches") {
    // Inside a parallel branch, index 0 cannot move before the branch wire itself via side:branches.
    if (direction === "up" && entry.index <= 1) return null;
  }
  if (direction === "up") {
    if (entry.index === 0) return null;
    if (entry.index === 1) return entry.listStart;
    return { kind: "after", nodeId: entry.siblings[entry.index - 2].nodeId };
  }
  if (entry.index >= entry.siblings.length - 1) return null;
  return { kind: "after", nodeId: entry.siblings[entry.index + 1].nodeId };
}

/** Parses a human duration like "5 s", "500 ms", "2 m" or "2 min". Null if invalid, or without a unit: "30" is as likely 30 s as 30 ms. */
export function parseDurationMs(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|sec|secs|second|seconds|m|min|mins|minute|minutes)?$/i.exec(trimmed);
  if (!match) return null;
  const raw = Number(match[1]);
  if (!Number.isFinite(raw) || raw < 0 || (raw > 0 && !match[2])) return null;
  const unit = match[2]?.toLowerCase() ?? "ms";
  const mult = unit === "ms" ? 1 : unit.startsWith("m") ? 60_000 : 1000;
  const ms = Math.round(raw * mult);
  return Number.isSafeInteger(ms) && ms <= 86_400_000 ? ms : null;
}

export type SuggestionResolution =
  | { kind: "edit"; edit: StepEdit }
  | { kind: "outcome"; nodeId: string; output: "failed" | "passed" }
  | { kind: "prompt"; type: "set-var" | "loop" | "run-case" };

/**
 * Turns a picked StepSuggestion into either an immediate StepEdit, a side-focus outcome,
 * or a lightweight inline prompt when required data (variable name, CSV, test case) is not yet known.
 */
export function resolveSuggestion(
  suggestion: StepSuggestion,
  place: StepPlace,
  hasFollowingStep: boolean,
  environmentId?: string | null,
): SuggestionResolution {
  if (suggestion.kind === "outcome") {
    return { kind: "outcome", nodeId: suggestion.nodeId, output: suggestion.output };
  }
  if (suggestion.kind === "request") {
    const node: RunRequestNode = {
      ...(newNode("run-request") as RunRequestNode),
      requestId: suggestion.requestId,
      ...(suggestion.takes.length > 0 ? { takes: suggestion.takes } : {}),
    };
    return { kind: "edit", edit: { kind: "add", place, node } };
  }
  if (suggestion.kind === "suite") {
    return {
      kind: "edit",
      edit: { kind: "add", place, node: { ...(newNode("run-suite") as Extract<FlowNode, { type: "run-suite" }>), suiteId: suggestion.suiteId } },
    };
  }
  switch (suggestion.type) {
    case "wait":
      return {
        kind: "edit",
        edit: { kind: "add", place, node: { ...(newNode("wait") as Extract<FlowNode, { type: "wait" }>), ms: suggestion.ms ?? 1000 } },
      };
    case "if": {
      const node = newNode("if") as IfNode;
      if (hasFollowingStep) {
        return { kind: "edit", edit: { kind: "add-if", place, node, first: { ...(newNode("wait") as Extract<FlowNode, { type: "wait" }>), ms: 1000 } } };
      }
      return { kind: "edit", edit: { kind: "add", place, node } };
    }
    case "parallel": {
      const node = newNode("parallel") as Extract<FlowNode, { type: "parallel" }>;
      const branches = [
        { ...(newNode("wait") as Extract<FlowNode, { type: "wait" }>), ms: 1000 },
        { ...(newNode("wait") as Extract<FlowNode, { type: "wait" }>), ms: 1000 },
      ];
      return { kind: "edit", edit: { kind: "add-parallel", place, node, branches } };
    }
    case "end-row":
      return { kind: "edit", edit: { kind: "add", place, node: newNode("end-row") } };
    case "schedule":
      return { kind: "edit", edit: { kind: "schedule", node: newNode("schedule", { x: 0, y: 0 }, environmentId) as Extract<FlowNode, { type: "schedule" }> } };
    case "set-var":
    case "loop":
    case "run-case":
      return { kind: "prompt", type: suggestion.type };
  }
}

/** Validates an updated node against `validateFlow` so half-finished edits do not corrupt the flow. */
export function validateNodeUpdate(
  flow: Flow,
  updated: FlowNode,
  items: Pick<FlowItems, "suites" | "findRequest">,
  environmentIds?: string[],
): { ok: true; flow: Flow } | { ok: false; why: string } {
  const next: Flow = { ...flow, nodes: flow.nodes.map((n) => (n.id === updated.id ? updated : n)) };
  const errKey = (p: { nodeId?: string; message: string }) => JSON.stringify([p.nodeId, p.message]);
  const before = new Set(
    validateFlow(flow, items.suites, items.findRequest, { environmentIds })
      .filter((p) => p.level === "error")
      .map(errKey),
  );
  const problem = validateFlow(next, items.suites, items.findRequest, { environmentIds })
    .filter((p) => p.level === "error")
    .find((p) => !before.has(errKey(p)));
  if (problem) return { ok: false, why: problem.message };
  return { ok: true, flow: next };
}

/** Finds the nodeId of the last block in a StepList, for placing the bottom composer "after" it. */
export function tailPlace(list: StepList, fallback: StepPlace = { kind: "first" }): { place: StepPlace; afterNodeId: string | null } {
  const last = list.blocks.at(-1);
  if (!last) return { place: fallback, afterNodeId: fallback.kind === "first" ? null : fallback.nodeId };
  return { place: { kind: "after", nodeId: last.nodeId }, afterNodeId: last.kind === "parallel" && last.joinId ? last.joinId : last.nodeId };
}

/** Returns true if a StepPlace has a step following it (e.g. inserting between two steps). */
export function placeHasFollowing(flow: Flow, place: StepPlace): boolean {
  if (place.kind === "first") {
    const trigger = flow.nodes.find((n) => n.type === "start") ?? flow.nodes.find((n) => n.type === "schedule");
    return !!trigger && flow.edges.some((e) => e.source === trigger.id && e.sourceHandle === "next");
  }
  if (place.kind === "side") {
    return flow.edges.some((e) => e.source === place.nodeId && e.sourceHandle === place.output);
  }
  const node = flow.nodes.find((n) => n.id === place.nodeId);
  if (!node) return false;
  const handle: FlowOutput | null = node.type === "loop" ? "done" : node.type === "run-request" || node.type === "run-suite" || node.type === "run-case" || node.type === "join" ? "passed" : node.type === "wait" || node.type === "set-var" ? "next" : null;
  if (!handle) return false;
  return flow.edges.some((e) => e.source === place.nodeId && e.sourceHandle === handle);
}

/** Builds a valid LoopNode with inline CSV data for adding or wrapping. */
export function makeLoopNode(name: string, text: string): LoopNode {
  return { ...(newNode("loop") as LoopNode), data: { name: name.trim() || "data.csv", text } };
}
