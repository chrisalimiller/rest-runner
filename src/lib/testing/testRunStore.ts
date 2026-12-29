import { cutRow, listing, OWN_STEP, suiteRecord, type RunHead, type RunItems, type RunSummary, type StoredListing } from "../runs/record";
import { appendPieces, deferDeleteListing, deferDeleteRuns, listListings, readRun, type SavedRun } from "../runs/runStore";
import { flowSuiteRun, parseFlowSuiteRunId } from "../flows/shareRuns";
import { getFlowRun } from "../flows/flowRunStore";
import { buildTestRun, sortResults, type TestRun, type TestRunSummary } from "./testRun";

/** Suite runs, as Testing shows them: those started there, and the ones inside flow runs, whose results stay in the flow run. */

/** The ended ones. A run that goes on is shown live. */
export async function listTestRuns(): Promise<TestRunSummary[]> {
  return (await listListings("suite")).map((l) => l.row as TestRunSummary).filter((r) => !r.running);
}

/** The newest ended run of one suite, whether started by hand or by a flow. Asks the store for `suite:<id>`, not the newest 500 of all suites. */
export async function lastTestRunOf(suiteId: string, skip?: ReadonlySet<string>): Promise<TestRun | undefined> {
  const listed = await listListings(`suite:${suiteId}`, 20);
  for (const item of listed) {
    const row = item.row as TestRunSummary | undefined;
    if (!row || row.running || skip?.has(row.id)) continue;
    const run = await getTestRun(row.id);
    if (run) return run;
  }
  return undefined;
}

export function testRunFromSaved(saved: SavedRun | undefined): TestRun | undefined {
  if (saved?.head.kind !== "suite") return undefined;
  const run = { ...saved.head.run, results: saved.items as RunItems["suite"][] };
  const { state } = saved.run.summary;
  // The head of a run that was cut off is from its start, so what it says about the results is made again from them.
  return state.at === "broken" ? buildTestRun({ ...run, finishedAt: state.finishedAt, broken: state.error }) : { ...run, results: sortResults(run.results) };
}

export async function getTestRun(id: string): Promise<TestRun | undefined> {
  const inFlow = parseFlowSuiteRunId(id);
  if (inFlow) {
    const run = await getFlowRun(inFlow.flowRunId);
    const step = run?.stepList.find((s) => s.index === inFlow.step);
    return run && step?.child && flowSuiteRun(run, step.index, step.child);
  }
  return testRunFromSaved(await readRun(id));
}

export async function deferDeleteTestRun(id: string) {
  const inFlow = parseFlowSuiteRunId(id);
  if (inFlow) return deferDeleteListing(inFlow.flowRunId, inFlow.step);
  const deletion = await deferDeleteRuns([id]);
  return deletion.count > 0 ? deletion : undefined;
}

export function suiteListings(head: RunHead, _items: unknown, summary: RunSummary): StoredListing[] {
  if (head.kind !== "suite") return [];
  const { suite: _s, columns: _c, log: _l, ...run } = head.run;
  const { passed, failed } = summary.counts;
  const row: TestRunSummary = { ...run, passed, failed, completed: passed + failed, ...cutRow(summary) };
  return [listing(run.id, OWN_STEP, "suite", run.suiteId, run.startedAt, row)];
}

export async function saveTestRun(run: TestRun): Promise<void> {
  // Already saved, with its flow run.
  if (run.source) return;
  await appendPieces({ ...suiteRecord(run), whole: true, listings: suiteListings });
}
