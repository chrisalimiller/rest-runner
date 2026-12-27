import { NODE_OUTPUTS, type Flow, type FlowEdge, type FlowNode, type FlowOutput } from "../types";

export type StepEnd = "continue" | "end" | "loop-back";

export interface StepList {
  blocks: StepBlock[];
  then: StepEnd;
}

interface RunSides {
  ifPassed: StepList | null;
  ifFailed: StepList | null;
}

export type StepBlock =
  | ({ kind: "step"; nodeId: string } & RunSides)
  | { kind: "if"; nodeId: string; then: StepList; otherwise: StepList }
  | { kind: "loop"; nodeId: string; each: StepList }
  | ({ kind: "parallel"; nodeId: string; branches: StepList[]; joinId: string | null } & RunSides);

export interface Steps {
  steps: StepList;
  triggers: string[];
}

export type OutlineLine =
  | { kind: "step"; nodeId: string; number: number; depth: number; disconnected: boolean; via?: FlowOutput }
  | { kind: "reference"; nodeId: string; number: number; depth: number; text: string; via: FlowOutput };

export type StepsRule = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type ReadStepsResult =
  | (Steps & { editable: true; numbers: ReadonlyMap<string, number> })
  | { editable: false; rule: StepsRule; why: string; outline: OutlineLine[] };

export function mainOutput(type: FlowNode["type"]): FlowOutput | null {
  if (type === "loop") return "done";
  if (type === "if" || type === "parallel") return null;
  return NODE_OUTPUTS[type][0] ?? null;
}

export function indexGraph(flow: Flow) {
  const nodes = new Map(flow.nodes.filter((node) => node.type !== "note").map((node) => [node.id, node]));
  const outgoing = new Map<string, FlowEdge[]>();
  for (const edge of flow.edges) {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) continue;
    const wires = outgoing.get(edge.source) ?? [];
    wires.push(edge);
    outgoing.set(edge.source, wires);
  }
  const ordered = (id: string) => {
    const wires = outgoing.get(id) ?? [];
    return NODE_OUTPUTS[nodes.get(id)!.type].flatMap((handle) => wires.filter((wire) => wire.sourceHandle === handle));
  };
  const target = (id: string, handle: FlowOutput) => outgoing.get(id)?.find((wire) => wire.sourceHandle === handle)?.target ?? null;
  return { nodes, outgoing, ordered, target };
}
