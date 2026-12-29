import { classifyPlaceholders } from "../batchContext";
import { startIdentity } from "../csvIdentity";
import { put } from "../csv";
import { environmentVars, type Environment } from "../environments";
import { csvJob } from "../runs/jobs/csv";
import type { RunJob } from "../runs/registry";
import type { Vars } from "../template";
import type { RequestDef } from "../types";
import { sinkFor, type RowResult } from "./results";
import { cellOf, rowOf, rowsOf, textOf, type RowId, type Sheet, type SheetRow } from "./sheet";
import { matchesLiveSheet } from "./sheetStore";

/** Sends rows of a sheet through the CSV run. Rows are never changed in place, so a run sends them as they were at its start. */

/** A list of ids is one row, or the rows shown. They are sent in that order. */
export type Which = "all" | "failed" | readonly RowId[];

/** A row that is not sent, because these columns have a value that was not stored. */
export interface BlockedRow {
  id: RowId;
  /** As the sheet shows it, from 1. */
  number: number;
  columns: string[];
}

export interface RowsToSend {
  ids: RowId[];
  rows: Vars[];
  /** The place of each in the sheet, from 0. */
  indices: number[];
  blocked: BlockedRow[];
}

function varsOf(sheet: Sheet, row: SheetRow): Vars {
  const vars: Vars = {};
  sheet.columns.forEach((c, i) => put(vars, c.name, textOf(cellOf(row, i))));
  return vars;
}

export function rowsToSend(sheet: Sheet, which: Which, results: ReadonlyMap<RowId, Pick<RowResult, "failed">>): RowsToSend {
  const out: RowsToSend = { ids: [], rows: [], indices: [], blocked: [] };
  const places = new Map(sheet.order.map((id, i) => [id, i]));
  const wanted = which === "all" ? sheet.order : which === "failed" ? sheet.order.filter((id) => results.get(id)?.failed) : new Set(which);
  for (const id of wanted) {
    const index = places.get(id);
    const row = index === undefined ? undefined : rowOf(sheet, id);
    if (index === undefined || !row) continue;
    const columns = sheet.columns.filter((_, i) => typeof cellOf(row, i) !== "string").map((c) => c.name);
    if (columns.length) {
      out.blocked.push({ id, number: index + 1, columns });
      continue;
    }
    out.ids.push(id);
    out.rows.push(varsOf(sheet, row));
    out.indices.push(index);
  }
  return out;
}

/** "Row 3 needs apiKey again.", and how many more there are. Null when every row can be sent. */
export function blockedText(blocked: readonly BlockedRow[]): string | null {
  if (blocked.length === 0) return null;
  const more = blocked.length - 1;
  return `Row ${blocked[0].number} needs ${blocked[0].columns.join(", ")} again${more ? `, and ${more} more ${more === 1 ? "row needs" : "rows need"} a value` : ""}.`;
}

export interface SheetRun {
  /** Give it to `startRun`. Null when there is no row to send. */
  job: RunJob<"csv"> | null;
  rows: RowsToSend;
}

/** `def` is the request as it is in the editor. Results arrive in `resultsOf(def.id)`. */
export function sheetRun(sheet: Sheet, which: Which, results: ReadonlyMap<RowId, RowResult>, { def, env, scriptVars }: { def: RequestDef; env: Environment | null; scriptVars: Vars }): SheetRun {
  const rows = rowsToSend(sheet, which, results);
  if (rows.ids.length === 0) return { job: null, rows };
  const headers = sheet.columns.map((c) => c.name);
  // Of all rows, as for a file, so an unchanged sheet counts as the same data as the file it came from.
  const identity = startIdentity(headers);
  for (const row of rowsOf(sheet)) identity.add(headers.map((_, i) => textOf(cellOf(row, i))));
  const job = csvJob(
    {
      def,
      options: sheet.options,
      rules: [...sheet.captures],
      file: { name: sheet.source?.fileName ?? "rows", id: identity.end(), data: { headers, rows: [], delimiter: ",", warnings: [] } },
      rows: rows.rows,
      indices: rows.indices,
      rowIds: rows.ids,
      ...(sheet.sheetId ? { sheetId: sheet.sheetId } : {}),
      unsavedColumns: sheet.columns.filter((c) => !c.saved).map((c) => c.name),
      sink: sinkFor(def.id, () => matchesLiveSheet(def.id, sheet.sheetId)),
      missing: classifyPlaceholders(def, headers, environmentVars(env), scriptVars).missing,
    },
    env,
    scriptVars,
  );
  return { job, rows };
}
