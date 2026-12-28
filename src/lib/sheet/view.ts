import { hasFilters, type RowFilters } from "../rowSelection";
import type { RowResult } from "./results";
import { cellOf, rowOf, textOf, type RowId, type Sheet } from "./sheet";

/** Which rows are shown, and in what order. The stored order does not change. */

/** A picked value, by the id of its rule. */
export type PickedColumn = `pick:${string}`;

/** `column`: its place, or a fact of the last result. */
export interface RowSort {
  column: number | "status" | "ms" | PickedColumn;
  down: boolean;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The rows that pass the filters, by the rules of `filterRows`: filters go by column name, and `exact` ones match whole. */
export function filterIds(sheet: Sheet, filters: RowFilters, exact: ReadonlySet<string>, results: ReadonlyMap<RowId, RowResult>): readonly RowId[] {
  if (!hasFilters(filters)) return sheet.order;
  const wanted = Object.entries(filters.columns).flatMap(([name, want]) => {
    const column = sheet.columns.findIndex((c) => c.name === name);
    return want === "" || column < 0 ? [] : [{ column, want: exact.has(name) ? want : want.toLowerCase(), whole: exact.has(name) }];
  });
  return sheet.order.filter((id) => {
    const row = rowOf(sheet, id)!;
    for (const { column, want, whole } of wanted) {
      const have = textOf(cellOf(row, column));
      if (whole ? have !== want : !have.toLowerCase().includes(want)) return false;
    }
    if (filters.last === "") return true;
    const result = results.get(id);
    return filters.last === (result ? (result.failed ? "failed" : "passed") : "none");
  });
}

/** Numbers in text count as numbers, equal rows keep their order, and empty ones go last either way. */
export function sortIds(sheet: Sheet, ids: readonly RowId[], sort: RowSort | null, results: ReadonlyMap<RowId, RowResult>): readonly RowId[] {
  if (!sort) return ids;
  const { column, down } = sort;
  const keyOf = (id: RowId): string | number => {
    if (typeof column === "number") return textOf(cellOf(rowOf(sheet, id)!, column));
    const result = results.get(id);
    if (column === "status" || column === "ms") return result?.[column] ?? "";
    const cell = result?.cells[column.slice("pick:".length)];
    return cell?.status === "ok" ? String(cell.value ?? "") : "";
  };
  // Plain numbers are compared as such, which is much faster than as text.
  const keys = ids.map((id) => {
    const text = keyOf(id);
    const number = text === "" || (typeof text === "string" && text.trim() === "") ? NaN : Number(text);
    return { id, text: String(text), number };
  });
  const sign = down ? -1 : 1;
  return keys
    .sort((a, b) => {
      if (a.text === "" || b.text === "") return Number(a.text === "") - Number(b.text === "");
      const both = !Number.isNaN(a.number) && !Number.isNaN(b.number);
      const byNumber = Number(Number.isNaN(a.number)) - Number(Number.isNaN(b.number));
      return sign * (both ? a.number - b.number || 0 : byNumber || collator.compare(a.text, b.text));
    })
    .map((k) => k.id);
}

export interface Shown {
  ids: readonly RowId[];
  order: readonly RowId[];
  /** What the rows were chosen by. Empty: all rows, in their own order. */
  by: string;
}

/**
 * The rows on screen. They are chosen when the filter or the sort changes, and not again for every edit or result, so that no row
 * goes away or moves while a person types in it. Rows that are added in between are shown at the end.
 */
export function nextShown(before: Shown | null, sheet: Sheet, by: string, choose: () => readonly RowId[]): Shown {
  const { order } = sheet;
  if (by === "") return before?.ids === order ? before : { ids: order, order, by };
  if (before?.by !== by) return { ids: choose(), order, by };
  if (before.order === order) return before;
  const here = new Set(order);
  const known = new Set(before.order);
  return { ids: [...before.ids.filter((id) => here.has(id)), ...order.filter((id) => !known.has(id))], order, by };
}

/** The values to choose from in a column with only a few, or null. */
export function fewValues(sheet: Sheet, column: number, most = 8): string[] | null {
  const seen = new Set<string>();
  for (const id of sheet.order) {
    seen.add(textOf(cellOf(rowOf(sheet, id)!, column)));
    if (seen.size > most) return null;
  }
  return [...seen].sort(collator.compare);
}
