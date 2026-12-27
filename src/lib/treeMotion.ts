/** Subtrees taller than this many rows toggle instantly: animating a long list janks. */
export const MAX_ANIMATED_ROWS = 40;
/** A toggle this soon after the previous one (key repeat, double click) skips animation. */
export const RAPID_TOGGLE_MS = 250;

export interface AnimateInput {
  rows: number;
  reducedMotion: boolean;
  /** ms since the previous toggle of this subtree. */
  sinceLastToggleMs: number;
  /** True while a drag or reorder is in progress. */
  dragging?: boolean;
}

/** Whether an expand/collapse should animate. Pure so it can be unit tested. */
export function shouldAnimateToggle({ rows, reducedMotion, sinceLastToggleMs, dragging }: AnimateInput): boolean {
  if (reducedMotion || dragging) return false;
  if (rows <= 0 || rows > MAX_ANIMATED_ROWS) return false;
  if (sinceLastToggleMs < RAPID_TOGGLE_MS) return false;
  return true;
}

export interface VisibleTreeRow {
  id: string;
  parentId: string | null;
  expanded?: boolean;
}

export function treeKeyAction(rows: VisibleTreeRow[], id: string, key: string) {
  const index = rows.findIndex((row) => row.id === id);
  const row = rows[index];
  if (!row) return;
  switch (key) {
    case "ArrowDown": return { focus: rows[index + 1]?.id };
    case "ArrowUp": return { focus: rows[index - 1]?.id };
    case "Home": return { focus: rows[0]?.id };
    case "End": return { focus: rows.at(-1)?.id };
    case "ArrowLeft": return row.expanded ? { toggle: false } : { focus: row.parentId };
    case "ArrowRight": return row.expanded === false ? { toggle: true } : { focus: rows[index + 1]?.parentId === id ? rows[index + 1].id : undefined };
  }
}
