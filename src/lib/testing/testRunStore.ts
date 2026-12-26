import { listing, OWN_STEP, suiteRecord, type RunHead, type RunItems, type RunSummary, type StoredListing } from "../runs/record";
import { appendPieces, deleteListing, deleteRuns, listListings, readRun } from "../runs/runStore";
import { flowSuiteRun, parseFlowSuiteRunId } from "../flows/shareRuns";
import { getFlowRun } from "../flows/flowRunStore";
import { buildTestRun, sortResults, type TestRun, type TestRunSummary } from "./testRun";

/** Suite runs, as Testing shows them: those started there, and the ones inside flow runs, whose results stay in the flow run. */

/** The ended ones. A run that goes on is shown live. */
export async function listTestRuns(): Promise<TestRunSummary[]> {
  return (await listListings("suite")).map((l) => l.row as TestRunSummary).filter((r) => !r.running);
}

export async function getTestRun(id: string): Promise<TestRun | undefined> {
  const inFlow = parseFlowSuiteRunId(id);
  if (inFlow) {
    const run = await getFlowRun(inFlow.flowRunId);
    const step = run?.stepList.find((s) => s.index === inFlow.step);
    return run && step?.child && flowSuiteRun(run, step.index, step.child);
  }
  const saved = await readRun(id);
  if (saved?.head.kind !== "suite") return undefined;
  const run = { ...saved.head.run, results: saved.items as RunItems["suite"][] };
  const { state } = saved.run.summary;
  // The head of a run that was cut off is from its start, so what it says about the results is made again from them.
  return state.at === "broken" ? buildTestRun({ ...run, finishedAt: state.finishedAt, broken: state.error }) : { ...run, results: sortResults(run.results) };
}

export async function deleteTestRun(id: string): Promise<void> {
  const inFlow = parseFlowSuiteRunId(id);
  await (inFlow ? deleteListing(inFlow.flowRunId, inFlow.step) : deleteRuns([id]));
}

export function suiteListings(head: RunHead, _items: unknown, { counts, state }: RunSummary): StoredListing[] {
  if (head.kind !== "suite") return [];
  const { suite: _s, columns: _c, log: _l, ...run } = head.run;
  const row: TestRunSummary = state.at === "running" ? { ...run, passed: counts.passed, failed: counts.failed, completed: counts.passed + counts.failed, running: true } : run;
  return [listing(run.id, OWN_STEP, "suite", run.suiteId, run.startedAt, row)];
}

export async function saveTestRun(run: TestRun): Promise<void> {
  // Already saved, with its flow run.
  if (run.source) return;
  await appendPieces({ ...suiteRecord(run), whole: true, listings: suiteListings });
}
