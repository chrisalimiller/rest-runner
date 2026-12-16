import { normalizeBlocks, sectionRows } from "./layout";
import type { ToolBlock, ToolSection } from "./types";

export interface DeleteUndo {
  kind: "delete-block";
  block: ToolBlock;
  row: number;
  index: number;
  ownRow: boolean;
}

export function captureDelete(blocks: readonly ToolBlock[], id: string, sections?: readonly ToolSection[]): DeleteUndo | null {
  const start = normalizeBlocks(blocks, sections);
  const block = start.find((b) => b.id === id);
  if (!block) return null;
  const rows = sectionRows(start, block.sectionId);
  const row = rows.findIndex((r) => r.some((b) => b.id === id));
  if (row < 0) return null;
  const index = rows[row].findIndex((b) => b.id === id);
  return { kind: "delete-block", block: rows[row][index], row, index, ownRow: rows[row].length === 1 };
}

export function restoreDelete(blocks: readonly ToolBlock[], undo: DeleteUndo, sections?: readonly ToolSection[]): ToolBlock[] {
  const start = normalizeBlocks(blocks, sections);
  if (start.some((b) => b.id === undo.block.id)) return start;
  const sectionGone = undo.block.sectionId !== undefined && sections !== undefined && !sections.some((s) => s.id === undo.block.sectionId);
  const restored: ToolBlock = sectionGone
    ? (() => {
        const copy = { ...undo.block };
        delete copy.sectionId;
        return copy;
      })()
    : undo.block;
  const sec = restored.sectionId;
  const sameSection = start.filter((b) => b.sectionId === sec);
  const others = start.filter((b) => b.sectionId !== sec);
  const rowCount = sectionRows(sameSection, sec).length;
  if (sectionGone || undo.ownRow || undo.row >= rowCount) {
    const row = sectionGone ? rowCount : Math.min(undo.row, rowCount);
    const updated = [...sameSection.map((b) => (b.row >= row ? { ...b, row: b.row + 1 } : b)), { ...restored, row }];
    return normalizeBlocks([...others, ...updated], sections);
  }
  const inRow = sameSection.filter((b) => b.row === undo.row);
  const before = inRow[undo.index] ?? null;
  const at = before ? sameSection.indexOf(before) : sameSection.indexOf(inRow[inRow.length - 1]) + 1;
  const nextSection = [...sameSection];
  nextSection.splice(at, 0, { ...restored, row: undo.row });
  return normalizeBlocks([...others, ...nextSection], sections);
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
