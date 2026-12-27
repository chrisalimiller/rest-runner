import { describe, expect, it } from "vitest";
import { nextRuns } from "../flows/nextRuns";
import type { Flow, FlowNode } from "../flows/types";
import { isNewFailure } from "../runs/failedRuns";
import type { StoredRun } from "../runs/record";
import { flowResult, suiteResult } from "./lastResults";

const startedAt = "2026-12-24T08:00:00.000Z";

describe("the last result beside a name", () => {
  it.each([
    [{ failed: 3, end: "completed" }, "bad", "3 failed"],
    [{ failed: 0, end: "completed" }, "ok", ""],
    [{ failed: 0, end: "cancelled" }, "muted", "Stopped"],
    [{ failed: 0, end: "completed", broken: true }, "bad", "Cut off"],
  ])("suite %o", (run, tone, text) => expect(suiteResult({ startedAt, ...run } as never)).toEqual({ tone, text, at: startedAt }));
  it.each([
    [{ failedSteps: 2, end: "failed" }, "bad", "2 failed"],
    [{ failedSteps: 0, end: "failed" }, "bad", "Failed"],
    [{ failedSteps: 1, end: "passed" }, "ok", ""],
    [{ failedSteps: 0, end: "cancelled" }, "muted", "Stopped"],
  ])("flow %o", (run, tone, text) => expect(flowResult({ startedAt, ...run } as never)).toEqual({ tone, text, at: startedAt }));
});

describe("the number beside Runs", () => {
  const run = (failed: number, state: object) => ({ startedAt, summary: { subject: { kind: "suite" }, counts: { failed }, state } }) as unknown as StoredRun;
  const ended = { at: "ended", how: "completed", finishedAt: "2026-12-24T09:00:00.000Z" };
  it("counts a run that failed after the last visit, by when it ended", () => {
    expect(isNewFailure(run(1, ended), "2026-12-24T08:30:00.000Z")).toBe(true);
    expect(isNewFailure(run(1, ended), "2026-12-24T09:30:00.000Z")).toBe(false);
    expect(isNewFailure(run(0, ended), startedAt)).toBe(false);
    expect(isNewFailure(run(1, { ...ended, how: "stopped" }), startedAt)).toBe(false);
    expect(isNewFailure(run(1, { at: "running" }), "2026-12-24T07:00:00.000Z")).toBe(false);
  });
});

describe("the next run of a flow", () => {
  const now = new Date(2026, 11, 24, 10, 0);
  const at = (id: string, time: string, enabled = true): FlowNode => ({ id, type: "schedule", position: { x: 0, y: 0 }, schedule: { kind: "daily", time }, enabled });
  const flow = (id: string, ...nodes: FlowNode[]): Flow => ({ id, name: id, description: "", nodes, edges: [] });

  it("is the soonest of its schedules that are on", () => {
    const next = nextRuns([flow("a", at("1", "21:00"), at("2", "12:00"), at("3", "11:00", false)), flow("off", at("4", "12:00", false))], {}, [], null, now);
    expect([...next.keys()]).toEqual(["a"]);
    expect(next.get("a")!.next).toBe(nextRuns([flow("b", at("2", "12:00"))], {}, [], null, now).get("b")!.next);
  });

  it("names the latest run that was left out", () => {
    const skips = { 1: { skipped: { due: new Date(2026, 11, 24, 8).toISOString(), reason: "early" } }, 2: { skipped: { due: new Date(2026, 11, 24, 9).toISOString(), reason: "the app was closed" } } };
    expect(nextRuns([flow("a", at("1", "08:00"), at("2", "09:00"))], skips, [], null, now).get("a")!.skipped).toMatch(/^Skipped the .* run: the app was closed\.$/);
  });
});
