/** Collapse levels the top bar steps through as space runs out: 1 the words of the badge, 2 search, 3 environment switch and page names. */
export const MAX_FIT_LEVEL = 3;
/** Spare width needed beyond what the next level down takes back, so the bar does not flicker between two levels. */
export const FIT_SLACK_PX = 24;

/**
 * The next collapse level for the top bar. `overflowPx` is how far the bar's content spills past its edge,
 * `spareWidthPx` the free room it has, and `nextLevelNeedsPx` the width the next level down (one less collapsed) takes back.
 */
export function nextFitLevel(level: number, overflowPx: number, spareWidthPx: number, nextLevelNeedsPx: number): number {
  if (overflowPx > 1) return Math.min(MAX_FIT_LEVEL, level + 1);
  if (level > 0 && spareWidthPx >= nextLevelNeedsPx + FIT_SLACK_PX) return level - 1;
  return level;
}
