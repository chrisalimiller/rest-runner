import { environmentVars, type Environment } from "../../environments";
import { FlowNotRunnableError, runFlow } from "../../flows/engine";
import { flowListings } from "../../flows/flowRunStore";
import { shownSteps } from "../../flows/flows";
import { readFlowItems } from "../../flows/items";
import type { Flow, FlowRun, FlowRunEnd, FlowStep, SavedStep } from "../../flows/types";
import { sendRequest } from "../../http";
import { usableSecrets } from "../../redactStorage";
import { captureRunEnvironment, captureRunValues, type RunEnvironment } from "../../runEnvironment";
import { storedSecrets } from "../../secrets";
import { setSectionStatus } from "../../sectionStatus";
import { savedResult } from "../../testing/testRun";
import { flowRecord, itemKey, type KeyedItem, type RunCounts, type RunHead } from "../record";
import { runSaved, type RunJob } from "../registry";
import { RunWriter } from "../runStore";

export interface FlowView extends RunEnvironment {
  flowId: string;
  running: boolean;
  steps: FlowStep[];
  /** Steps running now (several at once inside Parallel). */
  runningNodeIds: string[];
  startedAt: number;
  finishedAt?: number;
  end?: FlowRunEnd;
  endReason?: string;
  /** Set for a saved run that the app cut off. */
  broken?: string;
  passedSteps?: number;
  failedSteps?: number;
  /** Set once the run is saved. */
  runId?: string;
  saveError?: string;
  /** Shown instead of progress when the flow could not start. */
  error?: string;
}

export const flowItem = (flowId: string) => `flow:${flowId}`;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface FlowRunOptions {
  /** The node to start from. Missing means the Start node. */
  entryNodeId?: string;
  onlyRows?: { loopNodeId: string; rows: number[] };
}

/** A run of `flow` with the suites and requests as they are now, on `env`. */
export function flowJob(flow: Flow, env: Environment | null, { entryNodeId, onlyRows }: FlowRunOptions = {}): RunJob<"flow"> {
  const { suites, findRequest } = readFlowItems();
  const environment = captureRunEnvironment(env);
  const view: FlowView = { ...environment, flowId: flow.id, running: true, steps: [], runningNodeIds: [], startedAt: Date.now() };
  return {
    kind: "flow",
    item: flowItem(flow.id),
    name: flow.name,
    view,
    run: async ({ id, startedAt, signal, scripts, show, end }) => {
      const live: FlowView = { ...view, startedAt: startedAt.getTime() };
      const now = () => ({ ...live, steps: [...live.steps], runningNodeIds: [...live.runningNodeIds] });
      const secrets = usableSecrets(storedSecrets());
      const counts: RunCounts = { unit: "steps", passed: 0, failed: 0, planned: 0 };
      let writer: RunWriter | null = null;
      let head = {} as FlowRun;
      const save = (item: KeyedItem, snapshot?: RunHead) => writer?.add(item, { ...counts, planned: counts.passed + counts.failed }, snapshot);
      /** For each Run suite step that runs now: the step as it started, and how many cases of its try are done. */
      const suiteSteps = new Map<number, { attempt: number; cases: number }>();
      const started = new Map<number, FlowStep>();
      const saveStep = (step: SavedStep, snapshot?: RunHead) => save({ key: itemKey.step(step.index), item: step }, snapshot);
      try {
        const run = await runFlow(flow, {
          id,
          suites,
          findRequest,
          envVars: environmentVars(env),
          ...environment,
          // Also the ones changed since: an answer may hold either.
          get captureSecrets() {
            return usableSecrets([...secrets, ...storedSecrets()]);
          },
          send: sendRequest,
          scripts,
          signal,
          entryNodeId,
          onlyRows,
          trigger: entryNodeId ?? "manual",
          onStart: (run) => {
            head = run;
            writer = new RunWriter(flowRecord(run).head, { ...counts }, { listings: flowListings, environment: captureRunValues(env) });
          },
          onStepStart: (nodeId, index, step) => {
            started.set(index, step);
            head = { ...head, steps: index + 1 };
            saveStep({ ...step, unfinished: true }, flowRecord(head).head);
            live.runningNodeIds.push(nodeId);
            show(now);
          },
          onSuiteStart: (index, attempt, child) => {
            suiteSteps.set(index, { attempt, cases: 0 });
            saveStep({ ...started.get(index)!, unfinished: true, casesOfTry: attempt, child });
          },
          onSuiteCase: (index, attempt, result) => {
            save({ key: itemKey.stepCase(index, result), item: { part: "case", step: index, attempt, n: suiteSteps.get(index)!.cases++, result: savedResult(result) } });
          },
          onLoopRow: (index, outcome, tagged) => save({ key: itemKey.loopRow(index, outcome.row), item: { part: "row", step: index, outcome, tagged } }),
          onStep: (step) => {
            if (step.attempts && step.status === "passed") counts.passed++;
            if (step.attempts && step.status === "failed") counts.failed++;
            const suite = suiteSteps.get(step.index);
            // The cases of a suite are saved already.
            saveStep(suite && step.child ? { ...step, casesOfTry: suite.attempt, child: { ...step.child, results: [] } } : { ...step });
            started.delete(step.index);
            suiteSteps.delete(step.index);
            const i = live.runningNodeIds.indexOf(step.nodeId);
            if (i !== -1) live.runningNodeIds.splice(i, 1);
            live.steps.push(...shownSteps([step], flow.nodes));
            show(now);
          },
        });
        const { end: how, endReason, passedSteps, failedSteps } = run;
        Object.assign(live, { running: false, runningNodeIds: [], finishedAt: Date.parse(run.finishedAt), end: how, endReason, passedSteps, failedSteps } satisfies Partial<FlowView>);
        end(now());
        setSectionStatus("flows", { failed: how === "failed" ? Math.max(1, failedSteps) : 0, unseen: true });
        try {
          await writer!.finish(flowRecord(run).head);
          live.runId = id;
          runSaved("flow");
        } catch (e) {
          live.saveError = messageOf(e);
        }
        show(now);
      } catch (e) {
        const error = e instanceof FlowNotRunnableError ? `The flow can't start: ${e.message}` : `The flow stopped with an error: ${messageOf(e)}`;
        Object.assign(live, { running: false, runningNodeIds: [], error } satisfies Partial<FlowView>);
        end(now());
        setSectionStatus("flows", { failed: 1, unseen: true });
        const cut = writer as RunWriter | null;
        await cut?.finish(flowRecord(head).head, { at: "broken", finishedAt: new Date().toISOString(), error }).then(() => runSaved("flow"), () => {});
      }
    },
  };
}
