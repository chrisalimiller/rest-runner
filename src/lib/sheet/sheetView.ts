import { requestPlaceholders } from "../request";
import { createItemState } from "../itemState";
import { NO_FILTERS, type RowFilters } from "../rowSelection";
import type { RequestDef } from "../types";
import type { RowResult } from "./results";
import type { RowId } from "./sheet";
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
  return all.filter((name) => name !== address);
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
