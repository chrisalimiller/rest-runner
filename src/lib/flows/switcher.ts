import { whenLabel } from "../earlierSends";
import type { Flow, FlowRunEnd, FlowRunSummary } from "./types";

/** How a finished run is marked in lists. */
export const END_MARK: Record<FlowRunEnd, string> = { passed: "✓", "passed-handled": "✓", failed: "✕", cancelled: "■" };

export type SwitcherTarget = { kind: "flow" | "run"; id: string };

export const switcherId = ({ kind, id }: SwitcherTarget): string => `${kind}:${id}`;

export function switcherTarget(value: string): SwitcherTarget {
  const at = value.indexOf(":");
  return { kind: value.slice(0, at) === "run" ? "run" : "flow", id: value.slice(at + 1) };
}

/** The top bar's list: every flow and, where there is no side list to hold them, the flow runs after them. */
export function switcherItems(flows: Flow[], runs: FlowRunSummary[]): { id: string; name: string; detail: string }[] {
  return [
    ...flows.map((f) => ({
      id: switcherId({ kind: "flow", id: f.id }),
      name: f.name || "(unnamed)",
      detail: String(f.nodes.filter((n) => n.type !== "note" && n.type !== "start" && n.type !== "schedule").length),
    })),
    ...runs.map((r) => ({
      id: switcherId({ kind: "run", id: r.id }),
      name: `Run: ${r.flowName}`,
      detail: `${END_MARK[r.end]} ${whenLabel(r.startedAt)}`,
    })),
  ];
}
