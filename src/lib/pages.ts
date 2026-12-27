/** The two places of the window. */
export type Page = "library" | "runs";

export const PAGE_LABELS: Record<Page, string> = { library: "Library", runs: "Runs" };

/** In the order of the top bar; Ctrl/Cmd + 1 and 2 pick them. */
export const PAGES: readonly Page[] = ["library", "runs"];

/** The page a Ctrl/Cmd + 1 or 2 key press switches to. Uses the physical key so it works on any layout. */
export function pageForShortcut(e: { code: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): Page | null {
  if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return null;
  const digit = /^Digit([12])$/.exec(e.code);
  return digit ? PAGES[Number(digit[1]) - 1] : null;
}
