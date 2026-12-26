import { listing, OWN_STEP, suiteRecord, type RunItems } from "../runs/record";
import { appendPieces, deleteListing, deleteRuns, listListings, readRun } from "../runs/runStore";
import { flowSuiteRun, parseFlowSuiteRunId } from "../flows/shareRuns";
import type { TestRun, TestRunSummary } from "./testRun";

/** Suite runs, as Testing shows them: those started there, and the ones inside flow runs, whose results stay in the flow run. */

/** The newest ones, newest first. */
export async function listTestRuns(): Promise<TestRunSummary[]> {
  return (await listListings("suite")).map((l) => l.row as TestRunSummary);
}

export async function getTestRun(id: string): Promise<TestRun | undefined> {
  const inFlow = parseFlowSuiteRunId(id);
  const saved = await readRun(inFlow?.flowRunId ?? id);
  if (inFlow && saved?.head.kind === "flow") {
    const step = (saved.items as RunItems["flow"][]).find((s) => s.index === inFlow.step);
    return step?.child && flowSuiteRun({ ...saved.head.run, id: inFlow.flowRunId }, step.index, step.child);
  }
  return saved?.head.kind === "suite" ? { ...saved.head.run, results: saved.items as RunItems["suite"][] } : undefined;
}

export async function deleteTestRun(id: string): Promise<void> {
  const inFlow = parseFlowSuiteRunId(id);
  await (inFlow ? deleteListing(inFlow.flowRunId, inFlow.step) : deleteRuns([id]));
}

export async function saveTestRun(run: TestRun): Promise<void> {
  // Already saved, with its flow run.
  if (run.source) return;
  await appendPieces({
    ...suiteRecord(run),
    whole: true,
    listings: (head) => {
      if (head.kind !== "suite") return [];
      const { suite: _s, columns: _c, log: _l, ...row } = head.run;
      return [listing(run.id, OWN_STEP, "suite", run.suiteId, run.startedAt, row satisfies TestRunSummary)];
    },
  });
}
