import { requestPlaceholders } from "../request";
import type { CaptureRule } from "../capture";
import { createItemState } from "../itemState";
import { listRuns } from "../runStore";
import { readRun } from "../runs/runStore";
import { NO_FILTERS, type RowFilters } from "../rowSelection";
import type { Vars } from "../template";
import type { RequestDef } from "../types";
import { resultsOf, showSavedRun, type RowResult } from "./results";
import type { RowId } from "./sheet";
import { hasMatchingSheet } from "./sheetStore";
import type { RowSort } from "./view";

/** What a sheet shows that is not in its rows. It is kept by request while the app is open, so another tab in between changes nothing. */
export interface SheetView {
  filters: RowFilters;
  /** The columns that have a filter field, also an empty one. */
  filtered: readonly string[];
  sort: RowSort | null;
  /** Rows opened by hand, and those that opened because they failed. */
  opened: ReadonlySet<RowId>;
  failedOpen: ReadonlySet<RowId>;
  /** The run whose failed rows were opened already. */
  seenRun: string | null;
  /** Values typed in your own row. Those that are not typed come from the environment and the scripts. */
  own: Readonly<Record<string, string>>;
  ownOpen: boolean;
  /** Columns taken off the sheet. One that is picked again gets the values it had. */
  removed: readonly CaptureRule[];
  /** Counts up to filter and sort once more. */
  again: number;
  /** How long the last run took. */
  tookMs: number | null;
  scroll: { top: number; left: number };
}

export const sheetViews = createItemState<SheetView>({
  filters: NO_FILTERS,
  filtered: [],
  sort: null,
  opened: new Set(),
  failedOpen: new Set(),
  seenRun: null,
  own: {},
  ownOpen: false,
  removed: [],
  again: 0,
  tookMs: null,
  scroll: { top: 0, left: 0 },
});

/** More of them would hide the sheet. */
export const OPEN_FAILED = 10;

/** The failed rows to open after a run: the first ten, counting those that are still open from before. One that was closed by hand stays closed until it fails again. */
export function failedToOpen(shown: readonly RowId[], results: ReadonlyMap<RowId, RowResult>, before: ReadonlySet<RowId>, runId: string): ReadonlySet<RowId> {
  const out = new Set<RowId>();
  for (const id of shown) {
    if (out.size === OPEN_FAILED) break;
    const result = results.get(id);
    if (result?.failed && (before.has(id) || result.runId === runId)) out.add(id);
  }
  return out;
}

/** The columns to offer for the first rows: what the request asks for and nothing gives a value, or else what is not its address. */
export function firstColumns(def: RequestDef, given: Readonly<Record<string, string>>): string[] {
  const all = requestPlaceholders(def);
  const missing = all.filter((name) => !Object.hasOwn(given, name));
  if (missing.length) return missing;
  const address = /^\s*\{\{\s*([^{}]+?)\s*\}\}/.exec(def.url)?.[1];
  const names = all.filter((name) => name !== address);
  return names.length ? names : ["column1"];
}

/** Only overrides that still have a cell in Your own row can be sent. */
export function ownOverrides(values: Readonly<Vars>, columns: readonly string[]): Vars {
  return Object.fromEntries(columns.filter((name) => Object.hasOwn(values, name)).map((name) => [name, values[name]]));
}

/** The run options as one sentence. */
export function optionsText({ concurrency, delayMs, stopOnFailure, httpErrorsFail }: { concurrency: number; delayMs: number; stopOnFailure: boolean; httpErrorsFail: boolean }): string {
  return [
    `${concurrency} at a time`,
    delayMs ? `${delayMs.toLocaleString("en-US")} ms between requests` : "no delay",
    stopOnFailure ? "stop at the first failure" : "keep going after a failure",
    ...(httpErrorsFail ? [] : ["4xx and 5xx count as passed"]),
  ].join(" · ");
}

interface LastRun {
  runId: string;
  tookMs: number;
}

const LOOK_BACK = 5;
type Lookup = { newest: LastRun | null; complete: boolean; error?: boolean };
const looked = new Map<string, Promise<Lookup>>();
const lookKey = (requestId: string, sheetId: string | undefined) => `${requestId}\0${sheetId === undefined ? "legacy:" : `id:${sheetId}`}`;

/**
 * After a restart: the last results of the rows, from the newest saved runs until every row has one. It is done once for each sheet instance.
 * Resolves with the newest run that has rows of this sheet.
 */
export function loadLastResults(requestId: string, rows: number, sheetId?: string, onError?: () => void): Promise<LastRun | null> {
  const key = lookKey(requestId, sheetId);
  const known = looked.get(key);
  if (known) return known.then(({ newest, complete }) =>
    !complete && hasMatchingSheet(requestId, sheetId) ? loadLastResults(requestId, rows, sheetId, onError) : newest);
  const pending = readLastResults(requestId, rows, sheetId).then((result) => {
    if (!result.complete && looked.get(key) === pending) looked.delete(key);
    return result;
  });
  looked.set(key, pending);
  return pending.then(({ newest, error }) => { if (error) onError?.(); return newest; });
}

async function readLastResults(requestId: string, rows: number, sheetId?: string): Promise<Lookup> {
  let newest: LastRun | null = null;
  try {
    const mine = (await listRuns()).filter((r) => r.requestId === requestId).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    for (const { id, startedAt, finishedAt } of mine.slice(0, LOOK_BACK)) {
      if (!hasMatchingSheet(requestId, sheetId)) return { newest, complete: false };
      if (resultsOf(requestId).size >= rows) break;
      const saved = await readRun(id);
      if (!hasMatchingSheet(requestId, sheetId)) return { newest, complete: false };
      if (!saved || saved.head.kind !== "csv" || saved.head.run.sheetId !== sheetId || !saved.items.some((i) => "rowId" in i)) continue;
      if (showSavedRun(requestId, saved, { sheetId })) {
        newest ??= { runId: id, tookMs: Date.parse(finishedAt) - Date.parse(startedAt) };
      }
    }
  } catch {
    return { newest, complete: false, error: true };
  }
  return { newest, complete: hasMatchingSheet(requestId, sheetId) };
}

export function resetLastResultsForTests(): void {
  looked.clear();
}
