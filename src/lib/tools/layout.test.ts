import { describe, expect, it } from "vitest";
import { captureDelete, restoreDelete } from "./blockUndo";
import { connectSuggestion, tidyTool } from "./builder";
import {
  addBlock,
  addSection,
  canResizeBlock,
  canStepBlock,
  deleteSection,
  duplicateBlock,
  effectiveBlockSpan,
  layoutPage,
  moveBlock,
  moveBlockToSection,
  moveSection,
  normalizeBlocks,
  normalizeToolLayout,
  renameSection,
  resizeBlock,
  resolveBoardMode,
  resolveRowSpans,
  rowFits,
  rowHasRoom,
  setSectionsAsTabs,
  spanForWidth,
  STACK_BELOW_PX,
  stepBlock,
  stepBlockSpan,
  usesLayoutV6,
} from "./layout";
import { sampleFindRequest, sampleTool } from "./sample";
import { cleanTools, newBlock, newTool, validateTool } from "./tools";
import { importToolsFile, toolsVersionNeeded, toToolsFile } from "./toolsFile";
import { BLOCK_SPANS, GRID_COLUMNS, type BlockSpan, type Tool, type ToolBlock, type ToolSection } from "./types";

const find = sampleFindRequest();

function blk(id: string, row: number, extra: Partial<ToolBlock> = {}): ToolBlock {
  return newBlock("note", row, { id, title: id, ...extra });
}

function summarize(tool: Pick<Tool, "blocks" | "layout">, includeEmpty = false): string {
  return layoutPage(tool, { includeEmpty })
    .map((g) => {
      const head = g.section ? `[${g.section.id}]` : "[top]";
      const rows = g.rows.map((r) => r.cells.map((c) => `${c.block.id}:${c.span}`).join(",")).join(" | ");
      return `${head} ${rows || "(empty)"}`;
    })
    .join(" / ");
}

describe("legacy migration and byte-for-byte preservation", () => {
  it("resolves legacy rows of 1, 2, or 3 unsized blocks to exact 12-column shares without mutating them", () => {
    expect(resolveRowSpans([blk("a", 0)])).toEqual([12]);
    expect(resolveRowSpans([blk("a", 0), blk("b", 0)])).toEqual([6, 6]);
    expect(resolveRowSpans([blk("a", 0), blk("b", 0), blk("c", 0)])).toEqual([4, 4, 4]);
    const raw = [blk("a", 0), blk("b", 0)];
    resolveRowSpans(raw);
    expect("span" in raw[0]).toBe(false);
    expect("span" in raw[1]).toBe(false);
  });

  it("keeps existing tools byte-for-byte unchanged through cleanTools and tidyTool", () => {
    const saved = sampleTool();
    expect(JSON.stringify(tidyTool(saved, find))).toBe(JSON.stringify(saved));
    const canonical = cleanTools([JSON.parse(JSON.stringify(saved))])[0];
    const before = JSON.stringify(canonical);
    const cleaned = cleanTools([JSON.parse(before)])[0];
    expect(JSON.stringify(cleaned)).toBe(before);
    const tidied = tidyTool(cleaned, find);
    expect(JSON.stringify(tidied)).toBe(before);
    expect("layout" in tidied).toBe(false);
    expect(tidied.blocks.every((b) => !("span" in b) && !("sectionId" in b))).toBe(true);
  });

  it("gates tools file version 6 strictly on layout feature usage", () => {
    const plain = newTool("Plain");
    plain.blocks = [blk("a", 0), blk("b", 0), blk("c", 0)];
    expect(usesLayoutV6(plain)).toBe(false);
    expect(toolsVersionNeeded([plain])).toBe(1);

    const withSpan: Tool = { ...plain, blocks: resizeBlock(plain.blocks, "a", 6) };
    expect(usesLayoutV6(withSpan)).toBe(true);
    expect(toolsVersionNeeded([withSpan])).toBe(6);

    // Resetting span back to auto drops the version requirement back to 1.
    const resetSpan: Tool = { ...withSpan, blocks: resizeBlock(withSpan.blocks, "a", null) };
    expect(usesLayoutV6(resetSpan)).toBe(false);
    expect(toolsVersionNeeded([resetSpan])).toBe(1);

    // Adding a section needs version 6; deleting the last section returns to version 1.
    const { tool: withSec, section } = addSection(plain, "Summary");
    expect(usesLayoutV6(withSec)).toBe(true);
    expect(toolsVersionNeeded([withSec])).toBe(6);
    expect(toolsVersionNeeded([setSectionsAsTabs(withSec, true)])).toBe(6);

    const noSec = deleteSection(withSec, section.id);
    expect(usesLayoutV6(noSec)).toBe(false);
    expect(toolsVersionNeeded([noSec])).toBe(1);
  });

  it("round-trips layout (spans, sections, tabs) through export and import", () => {
    const base = newTool("Dash");
    const { tool: t1, section: s1 } = addSection(base, "KPIs", "s1");
    const { tool: t2, section: s2 } = addSection(t1, "Details", "s2");
    const withTabs = setSectionsAsTabs(
      { ...t2, blocks: [blk("a", 0, { span: 9, sectionId: s1.id }), blk("b", 0, { span: 3, sectionId: s1.id }), blk("c", 0, { sectionId: s2.id })] },
      true,
    );
    const json = toToolsFile([withTabs], []);
    expect(JSON.parse(json).version).toBe(6);
    const imported = importToolsFile(json, { tools: [], collections: [] }).tools[0];
    expect(imported.layout).toEqual({ sections: [{ id: "s1", title: "KPIs" }, { id: "s2", title: "Details" }], tabs: true });
    expect(imported.blocks.map((b) => [b.id, b.span, b.sectionId])).toEqual([
      ["a", 9, "s1"],
      ["b", 3, "s1"],
      ["c", undefined, "s2"],
    ]);
  });
});

describe("cleanTools drops invalid layout data without crashing", () => {
  it("drops invalid spans, orphan sectionIds, duplicate/empty sections, and tabs without sections", () => {
    const raw = [
      {
        id: "t1",
        layout: {
          sections: [null, 42, { id: "", title: "empty" }, { id: "s1", title: "Good" }, { id: "s1", title: "Dup" }, { id: "s2", title: 999 }],
          tabs: true,
        },
        blocks: [
          { id: "b1", type: "note", row: 0, span: 9, sectionId: "s1" },
          { id: "b2", type: "note", row: 0, span: 5, sectionId: "missing" },
          { id: "b3", type: "note", row: 1, span: 0, sectionId: "" },
          { id: "b4", type: "note", row: 1, span: "6", sectionId: "s2" },
          { id: "b5", type: "note", row: 2, span: 15, sectionId: 123 },
        ],
      },
      {
        id: "t2",
        layout: { sections: [], tabs: true },
        blocks: [{ id: "x", type: "note", row: 0, sectionId: "s1", span: 3 }],
      },
      {
        id: "t3",
        layout: "corrupt",
        blocks: [{ id: "y", type: "note", row: 0, span: Number.NaN }],
      },
    ];
    const [t1, t2, t3] = cleanTools(raw);
    expect(t1.layout).toEqual({ sections: [{ id: "s1", title: "Good" }, { id: "s2", title: "" }], tabs: true });
    expect(t1.blocks.map((b) => [b.id, b.span, b.sectionId])).toEqual([
      ["b1", 9, "s1"],
      ["b2", undefined, undefined],
      ["b3", undefined, undefined],
      ["b4", undefined, "s2"],
      ["b5", undefined, undefined],
    ]);
    expect("span" in t1.blocks[1]).toBe(false);
    expect("sectionId" in t1.blocks[1]).toBe(false);
    expect("layout" in t2).toBe(false);
    expect("sectionId" in t2.blocks[0]).toBe(false);
    expect(t2.blocks[0].span).toBe(3);
    expect("layout" in t3).toBe(false);
    expect("span" in t3.blocks[0]).toBe(false);
  });

  it("keeps every valid BlockSpan and drops every invalid integer in 0..13", () => {
    for (let n = -2; n <= 14; n++) {
      const [t] = cleanTools([{ id: "t", blocks: [{ id: "b", type: "note", row: 0, span: n }] }]);
      if ((BLOCK_SPANS as readonly number[]).includes(n)) expect(t.blocks[0].span).toBe(n);
      else expect("span" in t.blocks[0]).toBe(false);
    }
  });
});

describe("12-column row capacity, wrapping, and resizing", () => {
  it("supports 4 quarter blocks, 3/4 + 1/4, 2/3 + 1/3, and 1/2 + 1/4 + 1/4 in one row", () => {
    expect(rowFits([{ span: 3 }, { span: 3 }, { span: 3 }, { span: 3 }])).toBe(true);
    expect(rowFits([{ span: 3 }, { span: 3 }, { span: 3 }, { span: 3 }, { span: 3 }])).toBe(false);
    expect(rowFits([{ span: 9 }, { span: 3 }])).toBe(true);
    expect(rowFits([{ span: 9 }, { span: 4 }])).toBe(false);
    expect(rowFits([{ span: 8 }, { span: 4 }])).toBe(true);
    expect(rowFits([{ span: 6 }, { span: 3 }, { span: 3 }])).toBe(true);
    expect(rowFits([{ span: 9 }, {}])).toBe(true);
    expect(rowFits([{ span: 12 }, {}])).toBe(false);
    expect(rowFits([{}, {}, {}])).toBe(true);
    expect(rowFits([{}, {}, {}, {}])).toBe(false);
  });

  it("lets an unsized sibling shrink beside a 3/4 block, and wraps when the row overflows", () => {
    const pair = [blk("chart", 0), blk("num", 0)];
    const wide = resizeBlock(pair, "chart", 9);
    expect(summarize({ blocks: wide })).toBe("[top] chart:9,num:3");

    const full = resizeBlock(wide, "chart", 12);
    expect(summarize({ blocks: full })).toBe("[top] chart:12 | num:12");

    // Two explicit halves: widening the first to 3/4 wraps the second onto its own row.
    const halves = [blk("a", 0, { span: 6 }), blk("b", 0, { span: 6 })];
    expect(summarize({ blocks: resizeBlock(halves, "a", 9) })).toBe("[top] a:9 | b:6");
  });

  it("steps through BLOCK_SPANS cleanly from any starting effective span and stops at the ends", () => {
    const row = [blk("a", 0), blk("b", 0), blk("c", 0)]; // each 4
    expect(effectiveBlockSpan(row, "a")).toBe(4);
    expect(canResizeBlock(row, "a")).toEqual({ narrower: true, wider: true });

    const narrowed = stepBlockSpan(row, "a", "narrower");
    expect(narrowed.find((b) => b.id === "a")?.span).toBe(3);
    expect(canResizeBlock(narrowed, "a")).toEqual({ narrower: false, wider: true });
    expect(stepBlockSpan(narrowed, "a", "narrower")).toBe(narrowed);

    let cur = narrowed;
    const sequence: BlockSpan[] = [3];
    for (let i = 0; i < 10; i++) {
      const next = stepBlockSpan(cur, "a", "wider");
      if (next === cur) break;
      cur = next;
      sequence.push(cur.find((b) => b.id === "a")!.span!);
    }
    expect(sequence).toEqual([...BLOCK_SPANS]);
    expect(canResizeBlock(cur, "a")).toEqual({ narrower: true, wider: false });
  });

  it("maps pointer drag width to exact snap stops with gap compensation", () => {
    const rowW = 1000;
    const gap = 12;
    const widthOf = (span: number) => ((rowW + gap) * span) / GRID_COLUMNS - gap;
    for (const span of BLOCK_SPANS) {
      expect(spanForWidth(widthOf(span), rowW, gap)).toBe(span);
    }
    expect(spanForWidth(10, rowW, gap)).toBe(3);
    expect(spanForWidth(-50, rowW, gap)).toBe(3);
    expect(spanForWidth(5000, rowW, gap)).toBe(12);
    expect(spanForWidth(400, 0, gap)).toBe(12);
  });

  it("rowHasRoom and duplicateBlock honor explicit spans (4 quarters fit; 9+6 does not)", () => {
    const quarters = [blk("a", 0, { span: 3 }), blk("b", 0, { span: 3 }), blk("c", 0, { span: 3 }), blk("d", 1, { span: 3 }), blk("e", 2, { span: 6 })];
    expect(rowHasRoom(quarters, 0, "d")).toBe(true);
    expect(rowHasRoom(quarters, 0, "e")).toBe(false);
    const moved = moveBlock(quarters, "d", { kind: "in-row", row: 0, position: 3 });
    expect(summarize({ blocks: moved })).toBe("[top] a:3,b:3,c:3,d:3 | e:6");

    // Duplicating a span-9 block places the copy on a new row below, keeping its span.
    const dup = duplicateBlock([blk("a", 0, { span: 9 })], "a", "a2");
    expect(summarize({ blocks: dup })).toBe("[top] a:9 | a2:9");
  });

  it("validateTool allows 4 quarter blocks in one row and warns on overflowing rows per section", () => {
    const t = newTool("Check");
    t.layout = { sections: [{ id: "s1", title: "One" }, { id: "s2", title: "Two" }] };
    t.blocks = [
      blk("a", 0, { span: 3, sectionId: "s1" }),
      blk("b", 0, { span: 3, sectionId: "s1" }),
      blk("c", 0, { span: 3, sectionId: "s1" }),
      blk("d", 0, { span: 3, sectionId: "s1" }),
      blk("e", 0, { sectionId: "s2" }),
      blk("f", 0, { sectionId: "s2" }),
      blk("g", 0, { sectionId: "s2" }),
    ];
    expect(validateTool(t, find)).toEqual([]);

    t.blocks.push(blk("h", 0, { span: 9, sectionId: "s2" }));
    expect(validateTool(t, find).map((p) => p.code)).toEqual(["too-many-in-row"]);
  });
});

describe("sections, tabs, cross-section drag/step/undo, and inline suggestions", () => {
  const sections: ToolSection[] = [
    { id: "s1", title: "Overview" },
    { id: "s2", title: "Billing" },
    { id: "s3", title: "Empty" },
  ];

  it("adds, renames, reorders, and deletes sections without losing blocks", () => {
    let t = newTool("T");
    t.blocks = [blk("top", 0)];
    const r1 = addSection(t, undefined, "s1");
    t = r1.tool;
    expect(r1.section.title).toBe("Section 1");
    const r2 = addSection(t, undefined, "s2");
    t = r2.tool;
    expect(r2.section.title).toBe("Section 2");

    t = renameSection(t, "s1", "Summary");
    t = { ...t, blocks: [blk("top", 0), blk("a", 0, { sectionId: "s1" }), blk("b", 0, { sectionId: "s2" })] };
    t = moveSection(t, "s2", "up");
    expect(t.layout!.sections.map((s) => s.id)).toEqual(["s2", "s1"]);

    // Deleting the second section moves its blocks to the end of the preceding section.
    t = deleteSection(t, "s1");
    expect(t.layout!.sections.map((s) => s.id)).toEqual(["s2"]);
    expect(summarize(t)).toBe("[top] top:12 / [s2] b:12 | a:12");

    // Deleting the last section moves remaining blocks to unsectioned and removes layout completely.
    t = setSectionsAsTabs(t, true);
    expect(t.layout?.tabs).toBe(true);
    t = deleteSection(t, "s2");
    expect("layout" in t).toBe(false);
    expect(summarize(t)).toBe("[top] top:12 | b:12 | a:12");
  });

  it("ignores setSectionsAsTabs when there are no sections", () => {
    const t = newTool("Plain");
    expect(setSectionsAsTabs(t, true)).toBe(t);
  });

  it("drags and steps blocks across sections and into empty sections", () => {
    const blocks = [blk("top", 0), blk("a", 0, { sectionId: "s1" }), blk("b", 0, { sectionId: "s2" })];
    // Drag into empty section s3
    const intoEmpty = moveBlock(blocks, "a", { kind: "new-row", index: 0, sectionId: "s3" }, sections);
    expect(summarize({ blocks: intoEmpty, layout: { sections } }, true)).toBe("[top] top:12 / [s1] (empty) / [s2] b:12 / [s3] a:12");

    // Drag beside a block in another section
    const beside = moveBlock(blocks, "top", { kind: "in-row", row: 0, position: 1, sectionId: "s2" }, sections);
    expect(summarize({ blocks: beside, layout: { sections } })).toBe("[s1] a:12 / [s2] b:6,top:6");

    // Step down from top -> s1 -> s2 -> s3 and back up
    expect(canStepBlock(blocks, "top", sections)).toEqual({ up: false, down: true, left: false, right: false });
    const down1 = stepBlock(blocks, "top", "down", sections);
    expect(down1.find((b) => b.id === "top")?.sectionId).toBe("s1");
    const up1 = stepBlock(down1, "top", "up", sections);
    expect(up1.find((b) => b.id === "top")?.sectionId).toBeUndefined();

    // Move helper places block at end of target section
    const moved = moveBlockToSection(blocks, "top", "s2", sections);
    expect(summarize({ blocks: moved, layout: { sections } })).toBe("[s1] a:12 / [s2] b:12 | top:12");
  });

  it("undo-delete restores span and sectionId, and falls back to unsectioned if the section was deleted", () => {
    const blocks = [
      blk("a", 0, { span: 9, sectionId: "s1" }),
      blk("b", 0, { span: 3, sectionId: "s1" }),
      blk("c", 0, { sectionId: "s2" }),
    ];
    const undo = captureDelete(blocks, "b", sections)!;
    const after = normalizeBlocks(blocks.filter((x) => x.id !== "b"), sections);
    const restored = restoreDelete(after, undo, sections);
    expect(summarize({ blocks: restored, layout: { sections } })).toBe("[s1] a:9,b:3 / [s2] c:12");

    // If s1 was deleted before undo, the restored block lands unsectioned with its span intact.
    const remainingSections = [sections[1]];
    const withoutS1 = normalizeBlocks([blk("c", 0, { sectionId: "s2" })], remainingSections);
    const restoredNoSec = restoreDelete(withoutS1, undo, remainingSections);
    expect(restoredNoSec.find((x) => x.id === "b")?.sectionId).toBeUndefined();
    expect(restoredNoSec.find((x) => x.id === "b")?.span).toBe(3);
  });

  it("connectSuggestion keeps an existing block's span and sectionId", () => {
    const t = sampleTool();
    const { tool: withSec, section } = addSection(t, "Charts", "s1");
    const target = blk("blank", 0, { span: 9, sectionId: section.id });
    const withBlank: Tool = { ...withSec, blocks: addBlock(withSec.blocks, target, undefined, withSec.layout!.sections) };
    const { block } = connectSuggestion(withBlank, "c-subscriber", { type: "fields", title: "Sub", why: "r", fields: [] }, "blank");
    expect(block.span).toBe(9);
    expect(block.sectionId).toBe("s1");
  });

  it("normalizeToolLayout trims section titles and drops empty layout", () => {
    const t: Tool = { ...newTool("T"), layout: { sections: [{ id: "s1", title: "  Overview  " }] }, blocks: [blk("a", 3, { sectionId: "s1" })] };
    const norm = normalizeToolLayout(t);
    expect(norm.layout!.sections[0].title).toBe("Overview");
    expect(norm.blocks[0].row).toBe(0);

    const empty: Tool = { ...newTool("T"), layout: { sections: [], tabs: true }, blocks: [blk("a", 2, { sectionId: "gone" })] };
    const cleaned = normalizeToolLayout(empty);
    expect("layout" in cleaned).toBe(false);
    expect("sectionId" in cleaned.blocks[0]).toBe(false);
    expect(cleaned.blocks[0].row).toBe(0);
  });
});

describe("page projection, empty section hiding, tab mode, and narrow-width stacking", () => {
  const tool: Tool = {
    ...newTool("Dashboard"),
    layout: {
      sections: [
        { id: "s1", title: "Metrics" },
        { id: "s2", title: "Empty" },
        { id: "s3", title: "Logs" },
      ],
      tabs: true,
    },
    blocks: [
      blk("kpi1", 0, { span: 6 }),
      blk("kpi2", 0, { span: 6 }),
      blk("chart", 0, { span: 9, sectionId: "s1" }),
      blk("stat", 0, { span: 3, sectionId: "s1" }),
      blk("tbl", 1, { sectionId: "s1" }),
      blk("log", 0, { sectionId: "s3" }),
    ],
  };

  it("hides empty sections in Use mode and keeps them in Build mode", () => {
    const useMode = resolveBoardMode(tool);
    expect(useMode.asTabs).toBe(true);
    expect(useMode.sections.map((s) => s.section.id)).toEqual(["s1", "s3"]);
    expect(useMode.unsectioned?.[0].cells.map((c) => [c.block.id, c.span])).toEqual([
      ["kpi1", 6],
      ["kpi2", 6],
    ]);

    const buildGroups = layoutPage(tool, { includeEmpty: true });
    expect(buildGroups.map((g) => g.section?.id ?? null)).toEqual([null, "s1", "s2", "s3"]);
    expect(buildGroups[2].rows).toEqual([]);
  });

  it("disables tab mode when all sections are empty in Use mode", () => {
    const emptyTabs: Tool = { ...newTool("T"), layout: { sections: [{ id: "s1", title: "Empty" }], tabs: true }, blocks: [blk("a", 0)] };
    const board = resolveBoardMode(emptyTabs);
    expect(board.asTabs).toBe(false);
    expect(board.sections).toEqual([]);
    expect(board.unsectioned?.[0].cells.map((c) => c.block.id)).toEqual(["a"]);
  });

  it("stacks every block to full width (span 12) in source order below 720px", () => {
    const narrow = resolveBoardMode(tool, { widthPx: STACK_BELOW_PX - 1 });
    expect(narrow.stacked).toBe(true);
    expect(narrow.unsectioned!.map((r) => r.cells.map((c) => [c.block.id, c.span]))).toEqual([
      [["kpi1", 12]],
      [["kpi2", 12]],
    ]);
    expect(narrow.sections[0].rows.map((r) => r.cells.map((c) => [c.block.id, c.span]))).toEqual([
      [["chart", 12]],
      [["stat", 12]],
      [["tbl", 12]],
    ]);

    // At 720px and above, multi-column rows stay side by side.
    const wide = resolveBoardMode(tool, { widthPx: STACK_BELOW_PX });
    expect(wide.stacked).toBe(false);
    expect(wide.sections[0].rows[0].cells.map((c) => [c.block.id, c.span])).toEqual([
      ["chart", 9],
      ["stat", 3],
    ]);
  });
});
