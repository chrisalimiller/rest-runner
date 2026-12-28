import type { RowId } from "./sheet";

/** Where each row stands. Every row has one height, and an open one has a panel of a fixed height below it, so nothing is measured. */

/** The place of the answer below an open row. */
export const PANEL_HEIGHT = 240;

export interface Layout {
  ids: readonly RowId[];
  /** The places of the open rows, in order. */
  open: readonly number[];
  rowHeight: number;
}

export function makeLayout(ids: readonly RowId[], opened: ReadonlySet<RowId>, rowHeight: number): Layout {
  const open: number[] = [];
  if (opened.size) ids.forEach((id, i) => opened.has(id) && open.push(i));
  return { ids, open, rowHeight };
}

/** How many open rows are before place `i`. */
function openBefore(open: readonly number[], i: number): number {
  let lo = 0;
  let hi = open.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (open[mid] < i) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export const topOf = ({ open, rowHeight }: Layout, i: number): number => i * rowHeight + openBefore(open, i) * PANEL_HEIGHT;
export const heightOf = (layout: Layout): number => topOf(layout, layout.ids.length);

/** The place of the row, or its panel, at `y`. */
export function placeAt(layout: Layout, y: number): number {
  let lo = 0;
  let hi = Math.max(0, layout.ids.length - 1);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (topOf(layout, mid) <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const MORE = 12;
const STEP = 4;

/** The rows to draw, from the first to before the last: those between `top` and `bottom` and some around them. It moves in steps, so that not every scrolled pixel draws. */
export function drawn(layout: Layout, top: number, bottom: number): [first: number, end: number] {
  const down = (n: number) => Math.floor(n / STEP) * STEP;
  const first = Math.max(0, down(placeAt(layout, top) - MORE + STEP));
  return [first, Math.min(layout.ids.length, down(placeAt(layout, bottom) + MORE) + STEP)];
}

/**
 * How far to scroll so that a row stays where it is on screen when rows open, close, come or go. `keep` is the row to hold still, when it is
 * on screen; otherwise it is the one at the top.
 */
export function shiftOf(before: Layout, after: Layout, top: number, bottom: number, keep: RowId | null): number {
  const kept = keep === null ? -1 : before.ids.indexOf(keep);
  const inView = kept >= 0 && topOf(before, kept) < bottom && topOf(before, kept) + before.rowHeight > top;
  if (!inView && top <= 0) return 0;
  const from = inView ? kept : placeAt(before, Math.max(0, top));
  // The row may be gone. Then the next one that is still there.
  for (let i = from; i < before.ids.length; i++) {
    const to = after.ids[i] === before.ids[i] ? i : after.ids.indexOf(before.ids[i]);
    if (to >= 0) return topOf(after, to) - topOf(before, i);
  }
  return 0;
}
