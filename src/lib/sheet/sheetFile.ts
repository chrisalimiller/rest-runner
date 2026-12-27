import { cellDisplay, cleanCaptureRules, displayLabels, type CaptureColumn } from "../capture";
import { writeRecords } from "../csv";
import { currentMasker } from "../secrets";
import { isPlainObject } from "../storage";
import { cellOf, hasRows, MAX_ROWS, replaceRows, rowOf, rowsOf, setColumnSaved, sizeNote, textOf, WITHHELD, type RowId, type Sheet, type SheetHead, type SheetRow } from "./sheet";
import { cleanColumns, cleanOptions } from "./sheetDb";
import { isEdited, verdictOf, type RowResult } from "./results";
import { shownNames, withholder } from "./sheetSecrets";
import { openSheet } from "./sheetStore";

/** Rows in files: with their request in a workspace file, and as a CSV. What may not be stored is left out of both. */

/** The rows of one request in a workspace file. A cell is null when its value was left out. Rows have no ids there. */
export interface FileSheet extends Pick<SheetHead, "requestId" | "source" | "columns" | "captures" | "options"> {
  rows: (string | null)[][];
}

export function toFileSheet(sheet: Sheet, hide = withholder()): FileSheet {
  const { requestId, source, columns } = hide.head(sheet);
  const { captures, options } = sheet;
  const rows = hide.rows(rowsOf(sheet), sheet.columns).map((row) =>
    columns.map((_, i) => {
      const cell = cellOf(row, i);
      return typeof cell === "string" ? cell : null;
    }),
  );
  return { requestId, source, columns, captures, options, rows };
}

/** The rows of these requests, for `toWorkspaceFile`. Rejects when some could not be read, so that no file misses rows without a word. */
export async function sheetsForFile(requestIds: Iterable<string>): Promise<FileSheet[]> {
  const hide = withholder();
  const out: FileSheet[] = [];
  for (const id of requestIds) {
    const sheet = await openSheet(id);
    if (sheet && hasRows(sheet)) out.push(toFileSheet(sheet, hide));
  }
  return out;
}

const plural = (count: number, one: string) => `${count.toLocaleString("en-US")} ${one}${count === 1 ? "" : "s"}`;

/** What to say before an export, or null when it holds no rows. `nameOf` gives a request's name. */
export function rowsWarning(sheets: readonly FileSheet[], nameOf: (requestId: string) => string): string | null {
  const withRows = sheets.filter((s) => s.rows.length > 0);
  if (withRows.length === 0) return null;
  const total = withRows.reduce((n, s) => n + s.rows.length, 0);
  const left = withRows.flatMap((s) => {
    const names = s.columns.filter((_, i) => s.rows.some((row) => row[i] === null)).map((c) => c.name);
    return names.length ? [`${names.join(", ")} in "${nameOf(s.requestId)}"`] : [];
  });
  return `This file will hold ${plural(total, "row")} of data from ${plural(withRows.length, "request")}. Anyone you give it to can read them.${left.length ? ` Secret and unsaved values are left out: ${left.join("; ")}.` : ""}`;
}

/** Keeps only what is well formed. A file from before version 8 has none. */
export function cleanFileSheets(x: unknown): FileSheet[] {
  return (Array.isArray(x) ? x : []).flatMap((s: unknown) => {
    if (!isPlainObject(s) || typeof s.requestId !== "string" || !Array.isArray(s.rows)) return [];
    const { source } = s;
    const rows = s.rows.filter(Array.isArray).map((row: unknown[]) => row.map((c) => (typeof c === "string" ? c : c === null ? null : "")));
    if (rows.length > MAX_ROWS) throw new Error(`A request in this file has ${rows.length.toLocaleString("en-US")} rows. A sheet holds up to ${MAX_ROWS.toLocaleString("en-US")}.`);
    return [
      {
        requestId: s.requestId,
        source: isPlainObject(source) && typeof source.fileName === "string" && typeof source.csvId === "string" ? { fileName: source.fileName, csvId: source.csvId } : null,
        columns: cleanColumns(s.columns),
        captures: cleanCaptureRules(s.captures),
        options: cleanOptions(s.options),
        rows,
      },
    ];
  });
}

/** The file's rows in place of those of a request, for `landSheets`. They get ids that the request has not used. */
export function fromFileSheet(file: FileSheet): (now: Sheet) => Sheet {
  return (now) => {
    const rows = file.rows.map((row) => row.map((c) => c ?? WITHHELD));
    const landed = replaceRows({ ...now, captures: file.captures, options: file.options }, { columns: file.columns.map((c) => c.name), rows, source: file.source });
    return file.columns.reduce((sheet, c, i) => setColumnSaved(sheet, i, c.saved && landed.columns[i].saved), landed);
  };
}

/** One line for the summary of an import, and what its rows still need. */
export function describeLanded(files: Iterable<[name: string, sheet: FileSheet]>): { lines: string[]; warnings: string[] } {
  const lines: string[] = [];
  const warnings: string[] = [];
  for (const [name, { rows, columns }] of files) {
    lines.push(`Added ${plural(rows.length, "row")} to "${name}".`);
    const left = columns.filter((_, i) => rows.some((r) => r[i] === null)).map((c) => c.name);
    if (left.length) warnings.push(`The rows of "${name}" need ${left.join(", ")} again: the file does not hold those values.`);
    const note = sizeNote(rows.length);
    if (note) warnings.push(`"${name}": ${note}`);
  }
  return { lines, warnings };
}

/** The rows as a CSV, all or the given ones in that order. Values that may not be exported are empty. */
export function toCsv(sheet: Sheet, ids: readonly RowId[] = sheet.order, answers?: { results: ReadonlyMap<RowId, RowResult>; columns: readonly CaptureColumn[] }): { text: string; leftOut: string[] } {
  const hide = withholder();
  const kept = ids.map((id) => rowOf(sheet, id)).filter((r): r is SheetRow => !!r);
  const rows = hide.rows(kept, sheet.columns);
  const names = hide.head(sheet).columns.map((c) => c.name);
  const mask = currentMasker();
  const answered = (row: SheetRow): string[] => {
    const result = answers?.results.get(row.id);
    if (!answers) return [];
    if (!result) return ["", "", ...answers.columns.map(() => ""), "Not sent yet"];
    const verdict = isEdited(result, sheet, row) ? `${verdictOf(result)} · changed since it was sent` : verdictOf(result);
    return [result.status, String(result.ms), ...answers.columns.map((c) => (result.cells[c.ruleId] ? cellDisplay(result.cells[c.ruleId]).text : "")), verdict].map(mask);
  };
  const head = answers ? [...names, "status", "ms", ...shownNames(displayLabels(answers.columns), hide), "result"] : names;
  const text = writeRecords([head, ...rows.map((row, i) => [...names.map((_, c) => textOf(cellOf(row, c))), ...answered(kept[i])])], ",");
  return { text, leftOut: names.filter((_, i) => rows.some((row) => typeof cellOf(row, i) !== "string")) };
}
