import { cutRun, type Run, type RunSummary } from "./run";
import { SECRET_MASK } from "./secrets";
import { csvRecord, listing, OWN_STEP, type RunHead, type RunItems, type RunSummary as AnyRunSummary, type StoredListing } from "./runs/record";
import { appendPieces, deleteRuns, listListings, readRun, type SavedRun } from "./runs/runStore";


export async function listRuns(): Promise<RunSummary[]> {
  return (await listListings("csv")).map((l) => l.row as RunSummary).filter((r) => !r.running);
}

export function csvRunFromSaved(saved: SavedRun | undefined): Run | undefined {
  if (saved?.head.kind !== "csv") return undefined;
  const entries = (saved.items as RunItems["csv"][]).map((entry) => (entry.withheld ? { ...entry, vars: { ...entry.vars, ...Object.fromEntries(entry.withheld.map((name) => [name, SECRET_MASK])) } } : entry));
  const run = { ...saved.head.run, entries };
  const { state } = saved.run.summary;
  entries.sort((a, b) => a.index - b.index);
  return state.at === "broken" && !run.error ? cutRun(run, state.finishedAt, state.error) : run;
}

export async function getRun(id: string): Promise<Run | undefined> {
  return csvRunFromSaved(await readRun(id));
}

export async function deleteRun(id: string): Promise<void> {
  await deleteRuns([id]);
}

export function csvListings(head: RunHead, _items: unknown, { counts, state }: AnyRunSummary): StoredListing[] {
  if (head.kind !== "csv") return [];
  const { request, columns: _c, log: _l, capture: _p, ...run } = head.run;
  const row: RunSummary = state.at === "running" ? { ...run, passed: counts.passed, failed: counts.failed, completed: counts.passed + counts.failed, running: true } : run;
  return [listing(run.id, OWN_STEP, "csv", run.requestId ?? request.id, run.startedAt, row)];
}

export async function saveRun(run: Run): Promise<void> {
  await appendPieces({ ...csvRecord(run), whole: true, listings: csvListings });
}
