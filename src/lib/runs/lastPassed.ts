import { getTestRun } from "../testing/testRunStore";
import type { TestRunSummary } from "../testing/testRun";
import { suiteRecord, summarize, type RunSummary } from "./record";
import { findLastPassedRun, getStoredRun, listListings, readRun, type SavedRun } from "./runStore";
import { RUN_LIMITS } from "./trim";

/** A suite that a flow ran has no run of its own: its results are one step of the flow run. */
async function passedInFlow(suiteId: string, before: string, cutoff: string, after?: string): Promise<SavedRun | undefined> {
  const listed = await listListings(`suite:${suiteId}`);
  for (const { runId, step, row } of listed) {
    const suite = row as TestRunSummary | undefined;
    if (step < 0 || !suite || suite.startedAt >= before || suite.startedAt < cutoff || (after && suite.startedAt <= after)) continue;
    if (suite.running || suite.broken || suite.end !== "completed" || suite.failed > 0) continue;
    const [run, flow] = await Promise.all([getTestRun(suite.id), getStoredRun(runId)]);
    if (!run || !flow) continue;
    const { head, items } = suiteRecord(run);
    const results = items.map((i) => i.item);
    return { head, items: results, run: { ...flow, summary: { ...summarize(head, results), environment: flow.summary.environment } } };
  }
  return undefined;
}

/** What `summary` is compared with under "Since it last passed": the newest earlier pass of its item. */
export async function readLastPassed(summary: RunSummary, now = Date.now()): Promise<SavedRun | undefined> {
  const cutoff = new Date(now - RUN_LIMITS.ageMs).toISOString();
  if (summary.startedAt < cutoff) return undefined;
  const own = await findLastPassedRun(summary, now);
  const { subject } = summary;
  if (subject.kind === "suite" && summary.startedAt > cutoff) {
    const inFlow = await passedInFlow(subject.suiteId, summary.startedAt, cutoff, own?.startedAt);
    if (inFlow) return inFlow;
  }
  return own && readRun(own.id);
}
