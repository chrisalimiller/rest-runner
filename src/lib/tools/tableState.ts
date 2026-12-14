import { writeRecords } from "../csv";
import { guardFormula } from "../reportCsv";
import { NO_VALUE } from "./view";

export interface TableUiState {
  /** Absent means response order. `column` counts the visible columns. */
  sort?: { column: number; dir: "asc" | "desc" };
  shown: number;
  query: string;
}

export const ROW_WINDOW = 100;

export const FILTER_ROWS_ABOVE = 10;

export function initialTableState(): TableUiState {
  return { shown: ROW_WINDOW, query: "" };
}

export type SortKey = number | string | null;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function compareKeys(a: NonNullable<SortKey>, b: NonNullable<SortKey>): number {
  if (typeof a === "number") return typeof b === "number" ? a - b : -1;
  return typeof b === "number" ? 1 : collator.compare(a, b);
}

export function cycleSort(ui: TableUiState, column: number): TableUiState {
  const cur = ui.sort;
  const sort = !cur || cur.column !== column ? { column, dir: "asc" as const } : cur.dir === "asc" ? { column, dir: "desc" as const } : undefined;
  return { query: ui.query, shown: ROW_WINDOW, ...(sort ? { sort } : {}) };
}

export function setQuery(ui: TableUiState, query: string): TableUiState {
  return { ...ui, query, shown: ROW_WINDOW };
}

export function ariaSort(ui: TableUiState, column: number): "ascending" | "descending" | "none" {
  return ui.sort?.column !== column ? "none" : ui.sort.dir === "asc" ? "ascending" : "descending";
}

export function hasFilter(total: number): boolean {
  return total > FILTER_ROWS_ABOVE;
}

/**
 * The rows to draw, in order, as indexes into the table's rows (so picking a row of a filtered or sorted table picks
 * the right one): the filter and then the sort apply to every row, the window comes after. Empty cells go last either way.
 */
export function orderRows(rows: readonly string[][], keys: readonly SortKey[][], ui: Pick<TableUiState, "sort" | "query">): number[] {
  const q = hasFilter(rows.length) ? ui.query.trim().toLowerCase() : "";
  const ids = rows.map((_, i) => i).filter((i) => q === "" || rows[i].some((cell) => cell.toLowerCase().includes(q)));
  const sort = ui.sort;
  if (!sort) return ids;
  const sign = sort.dir === "asc" ? 1 : -1;
  return ids.sort((a, b) => {
    const ka = keys[a]?.[sort.column] ?? null;
    const kb = keys[b]?.[sort.column] ?? null;
    if (ka === null || kb === null) return ka === kb ? a - b : ka === null ? 1 : -1;
    return compareKeys(ka, kb) * sign || a - b;
  });
}

/** The first `shown` of `order`, and how many are left. The window grows to include `keep` (the picked row), so a pick is never hidden. */
export function windowRows(order: readonly number[], shown: number, keep?: number | null): { ids: number[]; left: number } {
  const at = keep === undefined || keep === null ? -1 : order.indexOf(keep);
  const n = Math.max(shown, at + 1);
  return { ids: order.slice(0, n), left: Math.max(0, order.length - n) };
}

export function showMore(shown: number): number {
  return shown + ROW_WINDOW;
}

export function moreLabel(left: number): string {
  return `Show ${Math.min(ROW_WINDOW, left)} more (${left} left)`;
}

const PLAIN_NUMBER = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/;

/** Every filtered and sorted row as CSV or TSV. A cell a spreadsheet would run as a formula gets the leading ' that saved reports use. */
export function tableText(table: { columns: readonly string[]; rows: readonly string[][]; sortKeys: readonly SortKey[][] }, ui: TableUiState, delimiter: "," | "\t"): string {
  const body = orderRows(table.rows, table.sortKeys, ui).map((i) => table.rows[i].map((c) => (c === NO_VALUE ? "" : c)));
  return writeRecords([[...table.columns], ...body].map((cells) => cells.map((c) => (PLAIN_NUMBER.test(c) ? c : guardFormula(c)))), delimiter);
}
