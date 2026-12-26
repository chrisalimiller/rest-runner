import { flowRecord, listing, OWN_STEP, type RunHead, type RunItem, type RunItems, type StoredListing } from "../runs/record";
import { appendPieces, deleteRuns, listListings, readRun } from "../runs/runStore";
import { testRunSummary } from "../testing/testRun";
import { flowSuiteRun } from "./shareRuns";
import type { FlowRun, FlowRunSummary } from "./types";

/** Flow runs, as Flows shows them. They are kept with every other run (runs/runStore.ts). */

/** The newest ones, newest first. */
export async function listFlowRuns(): Promise<FlowRunSummary[]> {
  return (await listListings("flow")).map((l) => l.row as FlowRunSummary);
}

export async function getFlowRun(id: string): Promise<FlowRun | undefined> {
  const saved = await readRun(id);
  return saved?.head.kind === "flow" ? { ...saved.head.run, stepList: saved.items as RunItems["flow"][] } : undefined;
}

export async function deleteFlowRun(id: string): Promise<void> {
  await deleteRuns([id]);
}

/** The flow run itself, and each suite it ran at the time that suite started. */
export function flowListings(head: RunHead, items: readonly RunItem[]): StoredListing[] {
  if (head.kind !== "flow") return [];
  const { flow: _f, vars: _v, log: _l, ...row } = head.run;
  const suites = (items as RunItems["flow"][]).flatMap((s) =>
    s.nodeType === "run-suite" && s.child ? [listing(row.id, s.index, "suite", s.child.suiteId, s.child.startedAt, testRunSummary(flowSuiteRun(row, s.index, s.child)))] : [],
  );
  return [listing(row.id, OWN_STEP, "flow", row.flowId, row.startedAt, row satisfies FlowRunSummary), ...suites];
}

export async function saveFlowRun(run: FlowRun): Promise<void> {
  await appendPieces({ ...flowRecord(run), whole: true, listings: flowListings });
}
