import { describe, expect, it } from "vitest";
import { deleteBlock, groupRows } from "./builder";
import { captureDelete, isBlockDeleteKey, isUndoShortcut, restoreDelete } from "./blockUndo";
import type { ToolBlock } from "./types";

const blk = (id: string, row: number): ToolBlock => ({ id, type: "note", row, title: id, fields: [], callId: "c1", text: id }) as unknown as ToolBlock;
const layout = (blocks: ToolBlock[]) => groupRows(blocks).map((r) => r.map((b) => b.id));
const sample = () => [blk("a", 0), blk("b", 0), blk("c", 0), blk("d", 1), blk("e", 2), blk("f", 2)];

describe("delete undo", () => {
  it("puts a block back in the middle of its row, with all its settings", () => {
    const blocks = sample();
    const undo = captureDelete(blocks, "b")!;
    const after = deleteBlock(blocks, "b");
    expect(layout(after)).toEqual([["a", "c"], ["d"], ["e", "f"]]);
    const back = restoreDelete(after, undo);
    expect(layout(back)).toEqual(layout(blocks));
    expect(back.find((b) => b.id === "b")).toEqual(blocks[1]);
  });

  it("puts a block back at the end of its row", () => {
    const blocks = sample();
    const undo = captureDelete(blocks, "f")!;
    expect(layout(restoreDelete(deleteBlock(blocks, "f"), undo))).toEqual(layout(blocks));
  });

  it("brings back a row that the delete removed, in its place", () => {
    const blocks = sample();
    const undo = captureDelete(blocks, "d")!;
    const after = deleteBlock(blocks, "d");
    expect(layout(after)).toEqual([["a", "b", "c"], ["e", "f"]]);
    expect(layout(restoreDelete(after, undo))).toEqual([["a", "b", "c"], ["d"], ["e", "f"]]);
  });

  it("brings back the only block of the first and last row", () => {
    const blocks = [blk("a", 0), blk("b", 1)];
    for (const id of ["a", "b"]) {
      const undo = captureDelete(blocks, id)!;
      expect(layout(restoreDelete(deleteBlock(blocks, id), undo))).toEqual([["a"], ["b"]]);
    }
  });

  it("does not overfill a row that filled up meanwhile, and does not add a block twice", () => {
    const blocks = sample();
    const undo = captureDelete(blocks, "b")!;
    const after = [...deleteBlock(blocks, "b"), blk("x", 0)];
    expect(layout(restoreDelete(after, undo)).every((r) => r.length <= 3)).toBe(true);
    const once = restoreDelete(deleteBlock(blocks, "b"), undo);
    expect(restoreDelete(once, undo)).toEqual(once);
  });

  it("knows nothing of an unknown block", () => {
    expect(captureDelete(sample(), "zzz")).toBeNull();
  });
});

describe("keys", () => {
  const key = (k: string, extra: object = {}, target: unknown = { tagName: "DIV" }) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target, ...extra }) as never;
  it("Ctrl/Cmd+Z undoes unless focus is in a text field", () => {
    expect(isUndoShortcut(key("z", { ctrlKey: true }))).toBe(true);
    expect(isUndoShortcut(key("Z", { metaKey: true }))).toBe(true);
    expect(isUndoShortcut(key("z"))).toBe(false);
    expect(isUndoShortcut(key("z", { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isUndoShortcut(key("z", { ctrlKey: true }, { tagName: "INPUT" }))).toBe(false);
    expect(isUndoShortcut(key("z", { ctrlKey: true }, { tagName: "TEXTAREA" }))).toBe(false);
    expect(isUndoShortcut(key("z", { ctrlKey: true }, { tagName: "DIV", isContentEditable: true }))).toBe(false);
  });
  it("Backspace in a field inside a block never deletes the block", () => {
    const block = {};
    const input = {};
    expect(isBlockDeleteKey({ key: "Backspace", target: block, currentTarget: block })).toBe(true);
    expect(isBlockDeleteKey({ key: "Delete", target: block, currentTarget: block })).toBe(true);
    expect(isBlockDeleteKey({ key: "Backspace", target: input, currentTarget: block })).toBe(false);
    expect(isBlockDeleteKey({ key: "a", target: block, currentTarget: block })).toBe(false);
  });
});
