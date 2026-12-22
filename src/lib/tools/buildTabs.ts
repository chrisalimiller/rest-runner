import type { ToolBlock } from "./types";

/** The pane width at which toolBuild.css stacks the columns. */
const STACKED_PANE = 719;

/**
 * Whether Build mode shows its two columns as tabs: only in a short window where they would stack.
 * `paneWidth` is 0 before the pane is measured.
 */
export function needsTabs({ shortWindow, narrowWindow, paneWidth }: { shortWindow: boolean; narrowWindow: boolean; paneWidth: number }): boolean {
  return shortWindow && (narrowWindow || (paneWidth > 0 && paneWidth <= STACKED_PANE));
}

/** Whether `after` holds a block that `before` did not. */
export function hasNewBlock(before: readonly ToolBlock[], after: readonly ToolBlock[]): boolean {
  const had = new Set(before.map((b) => b.id));
  return after.some((b) => !had.has(b.id));
}
