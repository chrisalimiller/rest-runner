import { hasFilters, type RowFilters } from "../rowSelection";
import type { RowResult } from "./results";
import { cellOf, rowOf, textOf, type RowId, type Sheet } from "./sheet";

/** Which rows are shown, and in what order. The stored order does not change. */

/** `column`: its place, or a fact of the last result. */
export interface RowSort {
  column: number | "status" | "ms";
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
  const keyOf = (id: RowId): string | number => (typeof column === "number" ? textOf(cellOf(rowOf(sheet, id)!, column)) : (results.get(id)?.[column] ?? ""));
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
