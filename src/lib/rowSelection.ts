import type { Vars } from "./template";

/** What the most recent saved run did with a CSV row. A row with no entry has not been run. */
export type RowStatus = "passed" | "failed";
export type LastRunFilter = "" | RowStatus | "none";

export interface RowFilters {
  /** Per column: what to match. Empty means no filter on that column. */
  columns: Record<string, string>;
  last: LastRunFilter;
}

export const NO_FILTERS: RowFilters = { columns: {}, last: "" };

export function hasFilters(f: RowFilters): boolean {
  return f.last !== "" || Object.values(f.columns).some((v) => v !== "");
}

/**
 * 0-based indices of the rows that pass the filters. Columns in `exact` (the ones filtered from a dropdown)
 * must match whole; the others match when they contain the text, ignoring case.
 */
export function filterRows(
  rows: Vars[],
  filters: RowFilters,
  exact: ReadonlySet<string>,
  statuses: ReadonlyMap<number, RowStatus>,
): number[] {
  const active = Object.entries(filters.columns).filter(([, v]) => v !== "");
  const out: number[] = [];
  rows.forEach((row, i) => {
    for (const [col, want] of active) {
      const have = String(row[col] ?? "");
      if (exact.has(col) ? have !== want : !have.toLowerCase().includes(want.toLowerCase())) return;
    }
    if (filters.last !== "") {
      const s = statuses.get(i) ?? "none";
      if (s !== filters.last) return;
    }
    out.push(i);
  });
  return out;
}

/** Columns with a handful of distinct values get a dropdown instead of a text box. */
export function dropdownOptions(rows: Vars[], column: string, max = 8): string[] | null {
  const seen = new Set<string>();
  for (const r of rows) {
    seen.add(String(r[column] ?? ""));
    if (seen.size > max) return null;
  }
  return seen.size >= 2 ? [...seen].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : null;
}

/** Turns "from" and "to" row numbers (1-based, as typed) into 0-based indices, swapped if backwards and clamped to the file. */
export function rangeIndices(from: string, to: string, count: number): number[] {
  let a = Math.round(Number(from));
  let b = Math.round(Number(to));
  if (!Number.isFinite(a) || !Number.isFinite(b) || from.trim() === "" || to.trim() === "" || count === 0) return [];
  if (a > b) [a, b] = [b, a];
  a = Math.max(1, a);
  b = Math.min(count, b);
  const out: number[] = [];
  for (let n = a; n <= b; n++) out.push(n - 1);
  return out;
}

/** The first and last selected rows as 1-based numbers, or null for an empty selection. */
export function selectionSpan(selected: ReadonlySet<number>): { lo: number; hi: number } | null {
  if (selected.size === 0) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const i of selected) {
    if (i < lo) lo = i;
    if (i > hi) hi = i;
  }
  return { lo: lo + 1, hi: hi + 1 };
}

/** True when the selected rows form one unbroken run, so the range slider describes them exactly. */
export function isContiguous(selected: ReadonlySet<number>): boolean {
  const span = selectionSpan(selected);
  return span === null || span.hi - span.lo + 1 === selected.size;
}

export function latestOnly(): () => () => boolean {
  let newest = 0;
  return () => {
    const mine = ++newest;
    return () => mine === newest;
  };
}

const picks = new Map<string, ReturnType<typeof latestOnly>>();
/** A choice for `owner` is under way, such as a file that is being read. Returns whether it is still the last one, also after its dialog closed. */
export function takePick(owner: string): () => boolean {
  if (!picks.has(owner)) picks.set(owner, latestOnly());
  return picks.get(owner)!();
}

export function toRanges(indices: Iterable<number>): [number, number][] {
  const sorted = [...indices].sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i === last[1] + 1) last[1] = i;
    else if (!last || i > last[1]) out.push([i, i]);
  }
  return out;
}

export function fromRanges(ranges: [number, number][], count: number): Set<number> {
  const out = new Set<number>();
  for (const [a, b] of ranges) for (let i = Math.max(0, a); i <= Math.min(count - 1, b); i++) out.add(i);
  return out;
}
