import { cutRow, flowRecord, listing, OWN_STEP, type RunHead, type RunItem, type RunItems, type RunSummary, type StoredListing } from "../runs/record";
import { appendPieces, deleteRuns, listListings, readRun, type SavedRun } from "../runs/runStore";
import { buildTestRun, sortResults, testRunSummary } from "../testing/testRun";
import { finishedLine } from "./engine";
import { flowSuiteRun } from "./shareRuns";
import type { FlowPart, FlowRun, FlowRunSummary, FlowStep, SavedCase, SavedRow, SavedStep } from "./types";

/** The ended ones. A run that goes on is shown live. */
export async function listFlowRuns(): Promise<FlowRunSummary[]> {
  return (await listListings("flow")).map((l) => l.row as FlowRunSummary).filter((r) => !r.running);
}

/** Puts the steps of a saved run together again. `cut`: when and why the app closed in the middle. */
export function joinSteps(parts: readonly FlowPart[], cut?: { finishedAt: string; error: string }): FlowStep[] {
  const cases = parts.filter((p): p is SavedCase => "part" in p && p.part === "case");
  const rows = parts.filter((p): p is SavedRow => "part" in p && p.part === "row");
  const steps = parts
    .filter((p): p is SavedStep => !("part" in p))
    .sort((a, b) => a.index - b.index)
    .map(({ unfinished, casesOfTry, ...saved }): FlowStep => {
      const step: FlowStep = unfinished ? { ...saved, status: "cancelled", notes: ["The app closed before this step finished."] } : { ...saved };
      if (casesOfTry !== undefined && step.child) {
        const results = sortResults(cases.filter((c) => c.step === step.index && c.attempt === casesOfTry).sort((a, b) => a.n - b.n).map((c) => c.result));
        step.child = unfinished ? buildTestRun({ ...step.child, ...(cut ? { finishedAt: cut.finishedAt, broken: cut.error } : {}), results }) : { ...step.child, results };
      }
      // A finished loop holds its rows itself.
      if (unfinished && step.nodeType === "loop") step.rowOutcomes = rows.filter((r) => r.step === step.index).map((r) => r.outcome);
      return step;
    });
  const byIndex = new Map(steps.map((s) => [s.index, s]));
  for (const { outcome, tagged } of rows)
    for (const index of tagged) Object.assign(byIndex.get(index) ?? {}, { rowResult: outcome.result, ...(outcome.reason !== undefined ? { rowReason: outcome.reason } : {}) });
  return steps;
}

export function flowRunFromSaved(saved: SavedRun | undefined): FlowRun | undefined {
  if (saved?.head.kind !== "flow") return undefined;
  const { run } = saved.head;
  const { state } = saved.run.summary;
  const parts = saved.items as RunItems["flow"][];
  if (state.at !== "broken") return { ...run, stepList: joinSteps(parts) };
  // The head of a run that was cut off is from its start, so what it says about the steps is made again from them.
  const stepList = joinSteps(parts, state);
  const runSteps = stepList.filter((s) => s.attempts);
  const counts = { steps: stepList.length, passedSteps: runSteps.filter((s) => s.status === "passed").length, failedSteps: runSteps.filter((s) => s.status === "failed").length };
  return {
    ...run,
    ...counts,
    stepList,
    finishedAt: state.finishedAt,
    broken: state.error,
    endReason: state.error,
    vars: stepList.filter((s) => s.status !== "cancelled").at(-1)?.varsAfter ?? {},
    log: [...run.log, { at: state.finishedAt, message: state.error }, { at: state.finishedAt, message: finishedLine("early", counts) }],
  };
}

export async function getFlowRun(id: string): Promise<FlowRun | undefined> {
  return flowRunFromSaved(await readRun(id));
}

export async function deleteFlowRun(id: string): Promise<void> {
  await deleteRuns([id]);
}

/** The flow run itself, and each suite it ran at the time that suite started, once its step is over. */
export function flowListings(head: RunHead, items: readonly RunItem[], summary: RunSummary): StoredListing[] {
  if (head.kind !== "flow") return [];
  const { flow: _f, vars: _v, log: _l, ...run } = head.run;
  const suites = (items as FlowPart[]).flatMap((s) =>
    !("part" in s) && s.nodeType === "run-suite" && s.child && !s.unfinished ? [listing(run.id, s.index, "suite", s.child.suiteId, s.child.startedAt, testRunSummary(flowSuiteRun(run, s.index, s.child)))] : [],
  );
  const row: FlowRunSummary = { ...run, passedSteps: summary.counts.passed, failedSteps: summary.counts.failed, ...cutRow(summary) };
  if (row.broken) row.endReason = row.broken;
  return [listing(run.id, OWN_STEP, "flow", run.flowId, run.startedAt, row), ...suites];
}

export async function saveFlowRun(run: FlowRun): Promise<void> {
  await appendPieces({ ...flowRecord(run), whole: true, listings: flowListings });
}
