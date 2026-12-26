import type { Run, RunSummary } from "./run";
import { SECRET_MASK } from "./secrets";
import { csvRecord, listing, OWN_STEP, type RunItems } from "./runs/record";
import { appendPieces, deleteRuns, listListings, readRun } from "./runs/runStore";

/** CSV runs, as Requests shows them. They are kept with every other run (runs/runStore.ts). */

/** The newest ones, newest first. */
export async function listRuns(): Promise<RunSummary[]> {
  return (await listListings("csv")).map((l) => l.row as RunSummary);
}

export async function getRun(id: string): Promise<Run | undefined> {
  const saved = await readRun(id);
  if (saved?.head.kind !== "csv") return undefined;
  const entries = (saved.items as RunItems["csv"][]).map(({ withheld, ...entry }) => (withheld ? { ...entry, vars: { ...entry.vars, ...Object.fromEntries(withheld.map((name) => [name, SECRET_MASK])) } } : entry));
  return { ...saved.head.run, entries };
}

export async function deleteRun(id: string): Promise<void> {
  await deleteRuns([id]);
}

export async function saveRun(run: Run): Promise<void> {
  await appendPieces({
    ...csvRecord(run),
    whole: true,
    listings: (head) => {
      if (head.kind !== "csv") return [];
      const { request: _r, columns: _c, log: _l, capture: _p, ...row } = head.run;
      return [listing(run.id, OWN_STEP, "csv", run.requestId ?? run.request.id, run.startedAt, row satisfies RunSummary)];
    },
  });
}
