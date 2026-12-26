import { whenLabel } from "../earlierSends";
import { formatDateTime } from "../format";
import type { Flow, FlowRunEnd, FlowRunSummary } from "./types";

export const END_MARK: Record<FlowRunEnd, string> = { passed: "✓", "passed-handled": "✓", failed: "✕", cancelled: "■" };

export type SwitcherTarget = { kind: "flow" | "run"; id: string };

export const switcherId = ({ kind, id }: SwitcherTarget): string => `${kind}:${id}`;

export function switcherTarget(value: string): SwitcherTarget {
  const at = value.indexOf(":");
  return { kind: value.slice(0, at) === "run" ? "run" : "flow", id: value.slice(at + 1) };
}

/** The top bar's list: every flow and, where there is no side list to hold them, the flow runs after them. */
export function switcherItems(flows: Flow[], runs: FlowRunSummary[]): { id: string; name: string; detail: string; mark?: string; title?: string }[] {
  return [
    ...flows.map((f) => ({
      id: switcherId({ kind: "flow", id: f.id }),
      name: f.name || "(unnamed)",
      detail: String(f.nodes.filter((n) => n.type !== "note" && n.type !== "start" && n.type !== "schedule").length),
    })),
    ...runs.map((r) => ({
      id: switcherId({ kind: "run", id: r.id }),
      name: `Run: ${r.flowName}`,
      mark: END_MARK[r.end],
      detail: whenLabel(r.startedAt),
      title: formatDateTime(r.startedAt),
    })),
  ];
}
