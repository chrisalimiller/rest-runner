// What the last run that had it says of one test case, flow step or tool call. The run's own result is for the sidebar
// (lastResults.ts): one case can pass in a suite that failed.
import { getFlowRun } from "../flows/flowRunStore";
import type { FlowStep } from "../flows/types";
import { callCause, callFailed, caseCause, stepCause } from "../runs/record";
import { getStoredRun, listListings, onRunsRemoved, readRun } from "../runs/runStore";
import { getTestRun } from "../testing/testRunStore";
import type { CaseResult } from "../testing/types";
import type { CallResult } from "../tools/types";

export interface UseOutcome {
  tone: "ok" | "bad" | "muted";
  /** "Failed", "2 of 40 rows failed", "Stopped", "Not run last time". Empty when it passed. */
  text: string;
  cause?: string;
  /** When the run started. */
  at: string;
}

/** The outcomes in one run, by case id, step node id or call id. */
export type RunOutcomes = ReadonlyMap<string, Omit<UseOutcome, "at">>;

const PASSED = { tone: "ok", text: "" } as const;
const STOPPED = { tone: "muted", text: "Stopped" } as const;
export const NOT_RUN = "Not run last time";

/** With repeats or a loop in a loop, a row runs more than once. Then the runs are counted, not the rows. */
const unitOf = (rows: readonly (number | null | undefined)[]) => (rows.every((r) => typeof r === "number") && new Set(rows).size === rows.length ? "rows" : "times");

/** The worst of several times it ran, with how many failed. */
function worst<T>(all: T[], failed: (x: T) => boolean, unit: string, causeOf: (x: T) => string): Omit<UseOutcome, "at"> {
  const bad = all.filter(failed);
  if (bad.length === 0) return PASSED;
  return { tone: "bad", text: all.length > 1 ? `${bad.length} of ${all.length} ${unit} failed` : "Failed", cause: causeOf(bad[0]) };
}

function group<T>(items: readonly T[], id: (x: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const list = map.get(id(item));
    if (list) list.push(item);
    else map.set(id(item), [item]);
  }
  return map;
}

export function caseOutcomes(results: readonly CaseResult[]): RunOutcomes {
  return new Map(
    [...group(results, (r) => r.caseId)].map(([id, all]) => [id, worst(all, (r) => !r.passed, unitOf(all.map((r) => r.rowIndex)), caseCause)]),
  );
}

export function stepOutcomes(steps: readonly FlowStep[]): RunOutcomes {
  return new Map(
    [...group(steps, (s) => s.nodeId)].map(([id, all]) => {
      const found = worst(all, (s) => s.status === "failed", unitOf(all.map((s) => s.row)), stepCause);
      return [id, found === PASSED && all.some((s) => s.status === "cancelled") ? STOPPED : found];
    }),
  );
}

/** A call that was skipped is left out: it did not run. */
export function callOutcomes(calls: readonly CallResult[]): RunOutcomes {
  const map = new Map<string, Omit<UseOutcome, "at">>();
  for (const call of calls) {
    const ran = (call.each ?? [call]).filter((a) => a.state === "done" || a.state === "network-error");
    if (ran.length > 0) map.set(call.callId, worst(ran, callFailed, "items", (a) => callCause(call.name, a)));
  }
  return map;
}

/** Runs looked back through for the last one that had a case, step or call. */
const LOOK_BACK = 10;
const cache = new Map<string, RunOutcomes>();
onRunsRemoved(() => cache.clear());

export type UseList = "suite" | "flow" | "tool";

async function read(list: UseList, runId: string, step: number): Promise<RunOutcomes | undefined> {
  if (list === "suite") {
    const run = await getTestRun(step < 0 ? runId : `${runId}:${step}`);
    return run && caseOutcomes(run.results);
  }
  if (list === "flow") {
    const run = await getFlowRun(runId);
    return run && stepOutcomes(run.stepList);
  }
  const run = await readRun(runId);
  return run && callOutcomes(run.items as CallResult[]);
}

/**
 * For each id of one suite, flow or tool: how it ended in the newest run that had it. An id that no recent run had is
 * "Not run last time", and with no run at all it is missing.
 */
export async function lastUseOutcomes(list: UseList, itemId: string, ids: readonly string[]): Promise<Map<string, UseOutcome>> {
  const found = new Map<string, UseOutcome>();
  let newestAt: string | undefined;
  for (const { runId, step } of await listListings(`${list}:${itemId}`, LOOK_BACK)) {
    if (found.size === ids.length) break;
    const stored = await getStoredRun(runId);
    if (!stored || stored.summary.state.at === "running") continue;
    const key = `${list}:${runId}:${step}:${stored.nextSeq}:${stored.maskedAt}`;
    let outcomes = cache.get(key);
    if (!outcomes) {
      outcomes = await read(list, runId, step);
      if (!outcomes) continue;
      cache.set(key, outcomes);
    }
    newestAt ??= stored.startedAt;
    for (const id of ids) {
      const outcome = found.has(id) ? undefined : outcomes.get(id);
      if (outcome) found.set(id, { ...outcome, at: stored.startedAt });
    }
  }
  if (newestAt) for (const id of ids) if (!found.has(id)) found.set(id, { tone: "muted", text: NOT_RUN, at: newestAt });
  return found;
}
