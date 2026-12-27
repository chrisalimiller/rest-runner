import { newId } from "../../ids";
import type { Flow, FlowEdge, FlowOutput } from "../types";
import { mainOutput, type StepBlock, type StepList, type Steps } from "./model";

export interface StepLocation {
  block: StepBlock;
  next: string | null;
  loop: string | null;
  previous: string | null;
}

/** Compile the displayed structure into wires. Terminators only emit a wire when explicitly connected. */
export function compileSteps(flow: Flow, model: Steps) {
  const nodes = new Map(flow.nodes.map((node) => [node.id, node]));
  const locations = new Map<string, StepLocation>();
  const wires: Omit<FlowEdge, "id">[] = [];
  const wire = (source: string, sourceHandle: FlowOutput, target: string | null) => {
    if (target !== null) wires.push({ source, sourceHandle, target });
  };

  function listHead(list: StepList, boundary: string | null, loop: string | null): string | null {
    return list.blocks[0]?.nodeId ?? listExit(list, boundary, loop);
  }

  function listExit(list: StepList, boundary: string | null, loop: string | null): string | null {
    if (list.then === "continue") return boundary;
    if (list.then === "loop-back") return loop;
    return null;
  }

  function writeList(list: StepList, boundary: string | null, loop: string | null, owner: string | null) {
    list.blocks.forEach((block, index) => {
      const following = list.blocks[index + 1]?.nodeId;
      const next = following ?? listExit(list, boundary, loop);
      const splitBoundary: string | null = following ?? boundary;
      const id = block.nodeId;
      const location = { block, next, loop, previous: list.blocks[index - 1]?.nodeId ?? owner };
      locations.set(id, location);
      const emit = (source: string, handle: FlowOutput, child: StepList, stop: string | null = splitBoundary, row = loop) => {
        wire(source, handle, listHead(child, stop, row));
        writeList(child, stop, row, source);
      };
      if (block.kind === "if") {
        emit(id, "true", block.then);
        emit(id, "false", block.otherwise);
      } else if (block.kind === "loop") {
        emit(id, "row", block.each, null, id);
        wire(id, "done", next);
      } else {
        let runId = id;
        if (block.kind === "parallel") {
          for (const branch of block.branches) emit(id, "branches", branch, block.joinId);
          if (!block.joinId) return;
          runId = block.joinId;
          locations.set(runId, location);
        }
        const main = mainOutput(nodes.get(runId)!.type);
        if (block.ifPassed) emit(runId, "passed", block.ifPassed);
        else if (main) wire(runId, main, next);
        if (block.ifFailed) emit(runId, "failed", block.ifFailed);
      }
    });
  }

  const first = listHead(model.steps, null, null);
  for (const id of model.triggers) wire(id, "next", first);
  writeList(model.steps, null, null, model.triggers[0] ?? null);
  return { wires, locations };
}

const wireGroup = (edge: Pick<FlowEdge, "source" | "sourceHandle">) => JSON.stringify([edge.source, edge.sourceHandle]);

/** Read/write keeps the original wire IDs and order. The order of a Parallel's wires is execution order. */
export function writeSteps(flow: Flow, model: Steps): Flow {
  const { wires } = compileSteps(flow, model);
  const groups = new Map<string, FlowEdge[]>();
  const existing = new Map<string, Map<string, FlowEdge[]>>();
  const ids = new Set([...flow.nodes, ...flow.edges].map((item) => item.id));
  const newWireId = () => {
    let id = newId();
    while (ids.has(id)) id = newId();
    ids.add(id);
    return id;
  };
  for (const edge of flow.edges) {
    const key = wireGroup(edge);
    const targets = existing.get(key) ?? new Map<string, FlowEdge[]>();
    const matches = targets.get(edge.target) ?? [];
    matches.push(edge);
    targets.set(edge.target, matches);
    existing.set(key, targets);
  }
  for (const edge of wires) {
    const key = wireGroup(edge);
    const group = groups.get(key) ?? [];
    group.push(existing.get(key)?.get(edge.target)?.shift() ?? { ...edge, id: newWireId() });
    groups.set(key, group);
  }
  const notes = new Set(flow.nodes.filter((node) => node.type === "note").map((node) => node.id));
  const edges = flow.edges.flatMap((edge) => {
    if (notes.has(edge.source) || notes.has(edge.target)) return [edge];
    const next = groups.get(wireGroup(edge))?.shift();
    return next ? [next] : [];
  });
  for (const group of groups.values()) for (const edge of group) edges.push(edge);
  return { ...flow, edges };
}
