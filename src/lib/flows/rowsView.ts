import type { FlowStep, RowOutcome, RowResult } from "./types";

export type RowFilter = "all" | "not-passed" | "failed";

/** Loop over CSV steps that recorded row outcomes, in run order. */
export function loopSteps(steps: FlowStep[]): FlowStep[] {
  return steps.filter((s) => s.nodeType === "loop" && s.rowOutcomes && s.rowOutcomes.length > 0);
}

/** The loop a step belongs to: the step itself when it is a loop, else the innermost loop whose rows ran it. Undefined outside any loop. */
export function loopForStep(steps: FlowStep[], stepIndex: number): FlowStep | undefined {
  const step = steps.find((s) => s.index === stepIndex);
  if (!step) return undefined;
  if (step.nodeType === "loop" && step.rowOutcomes?.length) return step;
  let best: FlowStep | undefined;
  for (const l of loopSteps(steps)) {
    if (l.index >= stepIndex) continue;
    const inside = l.rowOutcomes!.some((o) => (o.stepRange ? stepIndex >= o.stepRange[0] && stepIndex < o.stepRange[1] : step.row === o.row && step.rowResult !== undefined));
    if (inside && (!best || l.index > best.index)) best = l;
  }
  return best;
}

export interface RowTiles {
  rows: number;
  passed: number;
  skipped: number;
  failed: number;
  elapsedMs: number;
  averageMs: number;
}

export function rowTiles(loop: FlowStep): RowTiles {
  const o = loop.rowOutcomes ?? [];
  const count = (r: RowResult) => o.filter((x) => x.result === r).length;
  const total = o.reduce((n, x) => n + x.durationMs, 0);
  return { rows: o.length, passed: count("passed"), skipped: count("skipped"), failed: count("failed"), elapsedMs: loop.durationMs, averageMs: o.length ? Math.round(total / o.length) : 0 };
}

export function filterRows(outcomes: RowOutcome[], filter: RowFilter): RowOutcome[] {
  if (filter === "failed") return outcomes.filter((o) => o.result === "failed");
  if (filter === "not-passed") return outcomes.filter((o) => o.result !== "passed");
  return outcomes;
}

/** The steps one row of a loop ran, in run order. Falls back to row numbers for runs saved without step ranges. */
export function stepsForRow(steps: FlowStep[], loop: FlowStep, outcome: RowOutcome): FlowStep[] {
  const prefix = loop.branch ?? "";
  const inBranch = (s: FlowStep) => (s.branch ?? "").startsWith(prefix);
  if (outcome.stepRange) {
    const [from, to] = outcome.stepRange;
    return steps.filter((s) => s.index >= from && s.index < to && s.index !== loop.index && inBranch(s));
  }
  const sameLoopAgain = steps.find((s) => s.index > loop.index && s.nodeId === loop.nodeId)?.index ?? Infinity;
  return steps.filter((s) => s.index > loop.index && s.index < sameLoopAgain && s.row === outcome.row && s.rowResult !== undefined && inBranch(s));
}
