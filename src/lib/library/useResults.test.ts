import { describe, expect, it } from "vitest";
import type { FlowStep } from "../flows/types";
import type { CaseResult } from "../testing/types";
import type { CallResult } from "../tools/types";
import { callOutcomes, caseOutcomes, stepOutcomes } from "./useResults";

const result = (caseId: string, passed: boolean, rowIndex: number | null = null) =>
  ({ caseId, caseName: caseId, rowIndex, passed, checks: passed ? [] : [{ name: "Status is 200", passed: false }] }) as unknown as CaseResult;
const step = (nodeId: string, status: FlowStep["status"], row?: number) => ({ nodeId, label: nodeId, status, row, notes: [] }) as unknown as FlowStep;
const call = (callId: string, more: Partial<CallResult>) => ({ callId, name: callId, state: "done", status: 200, ...more }) as CallResult;

describe("the outcome of one use in a run", () => {
  it("is the case's own, over every CSV row it ran", () => {
    const found = caseOutcomes([result("a", true, 0), result("b", true, 0), result("a", true, 1), result("b", false, 1)]);
    expect(found.get("a")).toEqual({ tone: "ok", text: "" });
    expect(found.get("b")).toEqual({ tone: "bad", text: "1 of 2 rows failed", cause: "b: Status is 200" });
    expect(found.get("c")).toBeUndefined();
    expect(caseOutcomes([result("a", false)]).get("a")?.text).toBe("Failed");
  });

  it("counts times, not rows, when each row ran more than once", () => {
    const twice = [0, 1, 2, 0, 1, 2];
    expect(caseOutcomes(twice.map((row, i) => result("a", i !== 1 && i !== 4, row))).get("a")?.text).toBe("2 of 6 times failed");
    expect(stepOutcomes(twice.map((row, i) => step("a", i === 1 ? "failed" : "passed", row))).get("a")?.text).toBe("1 of 6 times failed");
  });

  it("is the step's own, over every row of a loop", () => {
    const found = stepOutcomes([step("a", "passed", 0), step("b", "failed", 0), step("a", "passed", 1), step("b", "passed", 1), step("c", "cancelled")]);
    expect(found.get("a")?.tone).toBe("ok");
    expect(found.get("b")).toMatchObject({ tone: "bad", text: "1 of 2 rows failed" });
    expect(found.get("c")?.text).toBe("Stopped");
  });

  it("is the call's own, and a skipped call did not run", () => {
    const found = callOutcomes([call("a", {}), call("b", { status: 500 }), call("c", { state: "skipped", status: undefined })]);
    expect(found.get("a")?.tone).toBe("ok");
    expect(found.get("b")).toEqual({ tone: "bad", text: "Failed", cause: "b returned 500" });
    expect(found.has("c")).toBe(false);
  });
});
