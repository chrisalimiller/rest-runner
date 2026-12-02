import { describe, expect, it } from "vitest";
import { filterRows, loopForStep, loopSteps, rowTiles, stepsForRow } from "./rowsView";
import type { FlowStep, RowOutcome } from "./types";

function step(over: Partial<FlowStep> & { index: number }): FlowStep {
  return { nodeId: `n${over.index}`, nodeType: "run-request", label: `s${over.index}`, status: "passed", startedAt: "", durationMs: 10, varsBefore: {}, varsAfter: {}, notes: [], ...over };
}
const out = (row: number, result: RowOutcome["result"], range?: [number, number], durationMs = 100): RowOutcome => ({ row, result, durationMs, ...(range ? { stepRange: range } : {}) });

// Outer loop (0) over rows 0..1, each running an inner loop over rows 0..1.
const inner0 = step({ index: 1, nodeId: "inner", nodeType: "loop", row: 0, durationMs: 400, rowOutcomes: [out(0, "passed", [2, 3]), out(1, "failed", [3, 4])] });
const inner1 = step({ index: 5, nodeId: "inner", nodeType: "loop", row: 1, rowOutcomes: [out(0, "passed", [6, 7])] });
const steps: FlowStep[] = [
  step({ index: 0, nodeId: "outer", nodeType: "loop", durationMs: 1000, rowOutcomes: [out(0, "failed", [1, 5], 600), out(1, "passed", [5, 8], 400), out(2, "skipped", [8, 8], 0)] }),
  inner0,
  step({ index: 2, row: 0 }),
  step({ index: 3, row: 1, status: "failed" }),
  step({ index: 4, row: 0, nodeId: "after" }),
  inner1,
  step({ index: 6, row: 0 }),
  step({ index: 7, row: 1, nodeId: "after" }),
];

describe("rows view helpers", () => {
  it("lists loops that recorded rows", () => {
    expect(loopSteps(steps).map((s) => s.index)).toEqual([0, 1, 5]);
  });
  it("finds the innermost loop of a step", () => {
    expect(loopForStep(steps, 2)?.index).toBe(1);
    expect(loopForStep(steps, 6)?.index).toBe(5);
    expect(loopForStep(steps, 4)?.index).toBe(0);
    expect(loopForStep(steps, 0)?.index).toBe(0);
    expect(loopForStep(steps, 1)?.index).toBe(1);
  });
  it("computes tiles", () => {
    expect(rowTiles(steps[0])).toEqual({ rows: 3, passed: 1, skipped: 1, failed: 1, elapsedMs: 1000, averageMs: 333 });
  });
  it("filters rows", () => {
    const o = steps[0].rowOutcomes!;
    expect(filterRows(o, "all")).toHaveLength(3);
    expect(filterRows(o, "not-passed").map((x) => x.result)).toEqual(["failed", "skipped"]);
    expect(filterRows(o, "failed").map((x) => x.row)).toEqual([0]);
  });
  it("returns a row's steps from its range, and from row numbers for older runs", () => {
    expect(stepsForRow(steps, steps[1], steps[1].rowOutcomes![1]).map((s) => s.index)).toEqual([3]);
    expect(stepsForRow(steps, steps[0], steps[0].rowOutcomes![0]).map((s) => s.index)).toEqual([1, 2, 3, 4]);
    const old = steps.map((s) => ({ ...s, rowOutcomes: s.rowOutcomes?.map(({ stepRange: _r, ...rest }) => rest) }));
    expect(stepsForRow(old, old[5], old[5].rowOutcomes![0]).map((s) => s.index)).toEqual([]);
  });
});
