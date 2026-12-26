import type { TestRun } from "../testing/testRun";
import type { FlowRunSummary } from "./types";

/** The id under which Testing shows the suite a flow run ran in one of its steps. */
export function parseFlowSuiteRunId(id: string): { flowRunId: string; step: number } | null {
  const [flowRunId, step, more] = id.split(":");
  return step === undefined || more !== undefined ? null : { flowRunId, step: Number(step) };
}

/** The report of a flow run's Run suite step as a test run, tagged with where it came from. */
export function flowSuiteRun(run: FlowRunSummary, step: number, child: TestRun): TestRun {
  return {
    ...child,
    id: `${run.id}:${step}`,
    source: {
      kind: "flow",
      flowId: run.flowId,
      flowName: run.flowName,
      flowRunId: run.id,
      trigger: run.trigger,
      ...(run.triggerLabel ? { triggerLabel: run.triggerLabel } : {}),
    },
  };
}
