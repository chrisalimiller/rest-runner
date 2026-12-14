import { writeRecords } from "../csv";
import { NO_VALUE } from "./view";

/**
 * What a Table block remembers on screen: which column it is sorted by, how many rows it shows and what the filter
 * box says. Kept in memory per block; it is never saved with the tool.
 */
export interface TableUiState {
  /** Absent means response order. `column` counts the visible columns. */
  sort?: { column: number; dir: "asc" | "desc" };
  /** How many rows of the filtered and sorted list are drawn. */
  shown: number;
  query: string;
}

/** Rows drawn at first, and added by each "Show more". */
export const ROW_WINDOW = 100;

/** A table with more rows than this gets a filter box. */
export const FILTER_ROWS_ABOVE = 10;

export function initialTableState(): TableUiState {
  return { shown: ROW_WINDOW, query: "" };
}

/** What a cell sorts by: a number (a date is its time), text, or null for an empty cell. */
export type SortKey = number | string | null;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Numbers before text, numbers by value, text without regard to case and with "item 2" before "item 10". */
export function compareKeys(a: NonNullable<SortKey>, b: NonNullable<SortKey>): number {
  if (typeof a === "number") return typeof b === "number" ? a - b : -1;
  return typeof b === "number" ? 1 : collator.compare(a, b);
}

/** The click on a column heading: ascending, then descending, then back to response order. Another column starts at ascending. */
export function cycleSort(ui: TableUiState, column: number): TableUiState {
  const cur = ui.sort;
  const sort = !cur || cur.column !== column ? { column, dir: "asc" as const } : cur.dir === "asc" ? { column, dir: "desc" as const } : undefined;
  return { query: ui.query, shown: ROW_WINDOW, ...(sort ? { sort } : {}) };
}

export function setQuery(ui: TableUiState, query: string): TableUiState {
  return { ...ui, query, shown: ROW_WINDOW };
}

/** The `aria-sort` of a column heading. */
export function ariaSort(ui: TableUiState, column: number): "ascending" | "descending" | "none" {
  return ui.sort?.column !== column ? "none" : ui.sort.dir === "asc" ? "ascending" : "descending";
}

/** Whether a table of this many rows has a filter box. */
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

/** How many rows to show after one more press of the button. */
export function showMore(shown: number): number {
  return shown + ROW_WINDOW;
}

/** The button under a window: "Show 100 more (250 left)". */
export function moreLabel(left: number): string {
  return `Show ${Math.min(ROW_WINDOW, left)} more (${left} left)`;
}

/** What Copy as CSV and Copy as TSV put on the clipboard: the headings, then every filtered and sorted row (not only the window), cells as shown with a dash left empty. */
export function tableText(table: { columns: readonly string[]; rows: readonly string[][]; sortKeys: readonly SortKey[][] }, ui: TableUiState, delimiter: "," | "\t"): string {
  const body = orderRows(table.rows, table.sortKeys, ui).map((i) => table.rows[i].map((c) => (c === NO_VALUE ? "" : c)));
  return writeRecords([[...table.columns], ...body], delimiter);
}
