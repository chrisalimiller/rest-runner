import type { TestRun } from "../testing/testRun";
import type { FlowRun, FlowRunSummary } from "./types";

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

/**
 * The suite reports of a finished flow run. Testing finds them in the saved flow run, so saving them again does nothing.
 * Run case and Run request steps are not shared. A step that tried more than once keeps only its last try, which is the
 * one `child` holds. `_makeId` is what FlowsApp still passes; it goes with that call.
 */
export function testRunsFromFlowRun(run: FlowRun, _makeId?: () => string): TestRun[] {
  return run.stepList.flatMap((s) => (s.nodeType === "run-suite" && s.child ? [flowSuiteRun(run, s.index, s.child)] : []));
}
