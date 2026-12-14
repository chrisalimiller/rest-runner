import { groupRows, normalizeBlocks } from "./builder";
import type { ToolBlock } from "./types";

export interface DeleteUndo {
  kind: "delete-block";
  block: ToolBlock;
  row: number;
  index: number;
  ownRow: boolean;
}

export function captureDelete(blocks: readonly ToolBlock[], id: string): DeleteUndo | null {
  const rows = groupRows(normalizeBlocks(blocks));
  const row = rows.findIndex((r) => r.some((b) => b.id === id));
  if (row < 0) return null;
  const index = rows[row].findIndex((b) => b.id === id);
  return { kind: "delete-block", block: rows[row][index], row, index, ownRow: rows[row].length === 1 };
}

export function restoreDelete(blocks: readonly ToolBlock[], undo: DeleteUndo): ToolBlock[] {
  const start = normalizeBlocks(blocks);
  if (start.some((b) => b.id === undo.block.id)) return start;
  const rowCount = groupRows(start).length;
  if (undo.ownRow || undo.row >= rowCount) {
    const row = Math.min(undo.row, rowCount);
    return normalizeBlocks([...start.map((b) => (b.row >= row ? { ...b, row: b.row + 1 } : b)), { ...undo.block, row }]);
  }
  const inRow = start.filter((b) => b.row === undo.row);
  const before = inRow[undo.index] ?? null;
  const at = before ? start.indexOf(before) : start.indexOf(inRow[inRow.length - 1]) + 1;
  const next = [...start];
  next.splice(at, 0, { ...undo.block, row: undo.row });
  return normalizeBlocks(next);
}

export function isUndoShortcut(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "target">): boolean {
  if (e.key.toLowerCase() !== "z" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return false;
  const t = e.target as Partial<HTMLElement> | null;
  if (t?.isContentEditable) return false;
  return !/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? "");
}

export function isBlockDeleteKey(e: { key: string; target: unknown; currentTarget: unknown }): boolean {
  return e.target === e.currentTarget && (e.key === "Delete" || e.key === "Backspace");
}
