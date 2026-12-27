import { isString, load, save } from "../storage";
import { verdictOf, type StoredRun } from "./record";
import { onRunSaved } from "./registry";
import { listRunPage, onRunsRemoved } from "./runStore";

/** How many runs failed since Runs was last open: the number beside its name. */

const SEEN_KEY = "rest-runner.runs-seen";
const PAGE = 200;
/** A run that started longer ago than this before the last visit, and ended after it, is not looked for. */
const LONGEST_MS = 24 * 3_600_000;

let count = 0;
let open = false;
let seen: string | null = null;
const listeners = new Set<() => void>();
export const failedRuns = () => count;
export function subscribeFailedRuns(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
function set(next: number): void {
  if (next === count) return;
  count = next;
  for (const l of [...listeners]) l();
}

const endOf = (run: StoredRun) => ("finishedAt" in run.summary.state ? run.summary.state.finishedAt : run.startedAt);
export const isNewFailure = (run: StoredRun, since: string) => verdictOf(run.summary) === "failed" && endOf(run) > since;

function markSeen(): void {
  seen = new Date().toISOString();
  save(SEEN_KEY, seen);
}
/** The first start has nothing to catch up on. */
function lastSeen(): string {
  if (seen === null) seen = load<string | null>(SEEN_KEY, null, isString);
  if (seen === null) markSeen();
  return seen!;
}

let asked = 0;
async function refresh(): Promise<void> {
  if (open) return set(0);
  const mine = ++asked;
  const since = lastSeen();
  const oldest = new Date(Date.parse(since) - LONGEST_MS).toISOString();
  let found = 0;
  let after: StoredRun | undefined;
  for (;;) {
    const page = await listRunPage(after, PAGE);
    if (mine !== asked) return;
    found += page.filter((run) => isNewFailure(run, since)).length;
    after = page.at(-1);
    if (!after || page.length < PAGE || after.startedAt < oldest) break;
  }
  set(found);
}

/** The person has Runs on screen, or left it. What fails while it is open is seen. */
export function showRuns(on: boolean): void {
  if (on || open) markSeen();
  open = on;
  asked += 1;
  if (on) set(0);
}

export function watchFailedRuns(): () => void {
  const again = () => void refresh().catch(() => {});
  again();
  const offs = [onRunSaved(again), onRunsRemoved(again)];
  return () => offs.forEach((off) => off());
}
