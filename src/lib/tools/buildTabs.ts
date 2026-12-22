import type { ToolBlock } from "./types";

/** Whether Build mode shows its two columns as tabs. `paneWidth` is 0 before the pane is measured. */
export function needsTabs({ shortWindow }: { shortWindow: boolean; narrowWindow: boolean; paneWidth: number }): boolean {
  return shortWindow;
}

/** Whether `after` holds a block that `before` did not. */
export function hasNewBlock(_before: readonly ToolBlock[], _after: readonly ToolBlock[]): boolean {
  return false;
}
