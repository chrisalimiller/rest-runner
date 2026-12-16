import { newId } from "../ids";
import {
  BLOCK_SPANS,
  GRID_COLUMNS,
  MAX_BLOCKS_PER_ROW,
  MIN_BLOCK_SPAN,
  type BlockSpan,
  type Tool,
  type ToolBlock,
  type ToolLayout,
  type ToolSection,
} from "./types";

/**
 * The single layout engine for Tools pages (Build mode, Use mode and Save as HTML).
 *
 * Every row sits on one 12-column grid. Legacy tools with no `span` keep their exact equal-width
 * geometry (1 -> 12, 2 -> 6+6, 3 -> 4+4+4) and stay byte-for-byte unchanged on save. Blocks with an
 * explicit `span` take 3, 4, 6, 8, 9 or 12 columns (quarters and thirds); rows wrap cleanly when full.
 * Below STACK_BELOW_PX of tool width every block stacks to full width (12 columns) in source order.
 */

/** Tool width (px) below which every block stacks to full width in source order. */
export const STACK_BELOW_PX = 720;

export const SPAN_LABELS: Record<BlockSpan, string> = {
  3: "Quarter (1/4)",
  4: "Third (1/3)",
  6: "Half (1/2)",
  8: "Two-thirds (2/3)",
  9: "Three-quarters (3/4)",
  12: "Full width",
};

export const SPAN_SHORT_LABELS: Record<BlockSpan, string> = {
  3: "1/4",
  4: "1/3",
  6: "1/2",
  8: "2/3",
  9: "3/4",
  12: "Full",
};

export interface LayoutCell {
  block: ToolBlock;
  /** Resolved column span in a 12-column row (1..12; always 12 when stacked). */
  span: number;
}

export interface LayoutRow {
  /** Zero-based row index within its section (or unsectioned area). */
  row: number;
  cells: LayoutCell[];
}

export interface LayoutGroup {
  /** Null for blocks outside any section (shown above sections or above the tab bar). */
  section: ToolSection | null;
  rows: LayoutRow[];
}

export interface PageLayoutOptions {
  /** Keep empty sections (true in Build mode; false in Use mode and HTML export). Default false. */
  includeEmpty?: boolean;
  /** Tool container width in px. When `< STACK_BELOW_PX`, every block stacks full-width in source order. */
  widthPx?: number;
}

export interface BoardLayout {
  /** Blocks outside any section (pinned above sections or tabs). Null when none. */
  unsectioned: LayoutRow[] | null;
  /** Titled sections in order (empty sections omitted unless `includeEmpty`). */
  sections: { section: ToolSection; rows: LayoutRow[] }[];
  /** True when sections render as tabs in Use mode (requires `tool.layout.tabs` and at least one visible section). */
  asTabs: boolean;
  /** True when `widthPx < STACK_BELOW_PX` stacked every block to full width. */
  stacked: boolean;
}

// ---- cleaning and versioning ----

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export function isValidSpan(v: unknown): v is BlockSpan {
  return typeof v === "number" && BLOCK_SPANS.includes(v as BlockSpan);
}

export function cleanBlockSpan(v: unknown): BlockSpan | undefined {
  return isValidSpan(v) ? v : undefined;
}

export function cleanBlockSection(v: unknown, validIds: ReadonlySet<string>): string | undefined {
  return typeof v === "string" && v !== "" && validIds.has(v) ? v : undefined;
}

/** Cleans stored or imported `tool.layout`. Drops empty/broken sections and `tabs` without sections. */
export function cleanLayout(v: unknown): ToolLayout | undefined {
  if (!isRecord(v) || !Array.isArray(v.sections)) return undefined;
  const seen = new Set<string>();
  const sections: ToolSection[] = [];
  for (const s of v.sections) {
    if (!isRecord(s) || typeof s.id !== "string" || s.id === "" || seen.has(s.id)) continue;
    seen.add(s.id);
    sections.push({ id: s.id, title: typeof s.title === "string" ? s.title : "" });
  }
  if (sections.length === 0) return undefined;
  return { sections, ...(v.tabs === true ? { tabs: true as const } : {}) };
}

/** Whether a tool uses any version 6 layout feature (explicit block widths, sections, or tabs). */
export function usesLayoutV6(tool: Tool): boolean {
  return (tool.layout?.sections.length ?? 0) > 0 || tool.blocks.some((b) => b.span !== undefined || b.sectionId !== undefined);
}

// ---- row fit, wrapping, and span resolution ----

/**
 * Whether a sequence of blocks fits in a single 12-column row.
 * - Unsized (legacy) rows hold at most MAX_BLOCKS_PER_ROW (3) blocks (4 columns each).
 * - When any block sets an explicit `span`, each unsized sibling needs at least MIN_BLOCK_SPAN (3)
 *   columns, and the total cannot exceed GRID_COLUMNS (12).
 */
export function rowFits(blocks: readonly Pick<ToolBlock, "span">[]): boolean {
  if (blocks.length === 0) return true;
  let fixed = 0;
  let auto = 0;
  for (const b of blocks) {
    if (b.span !== undefined) fixed += b.span;
    else auto += 1;
  }
  if (fixed === 0) return auto <= MAX_BLOCKS_PER_ROW;
  return fixed + auto * MIN_BLOCK_SPAN <= GRID_COLUMNS;
}

/** Wraps an over-full row into one or more fitting rows while preserving block order. */
export function wrapRow(row: readonly ToolBlock[]): ToolBlock[][] {
  const out: ToolBlock[][] = [];
  let cur: ToolBlock[] = [];
  for (const b of row) {
    if (cur.length > 0 && !rowFits([...cur, b])) {
      out.push(cur);
      cur = [b];
    } else {
      cur.push(b);
    }
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * Pure read-time span resolution for one fitting row on the 12-column grid (never mutates blocks):
 * - Legacy unsized rows of 1, 2, or 3 blocks resolve to [12], [6, 6], [4, 4, 4] — subpixel-identical
 *   to `repeat(n, 1fr)`.
 * - Explicitly sized blocks keep their `span`; any unsized siblings split the remaining columns evenly.
 */
export function resolveRowSpans(row: readonly Pick<ToolBlock, "span">[]): number[] {
  if (row.length === 0) return [];
  let fixed = 0;
  let autoCount = 0;
  for (const b of row) {
    if (b.span !== undefined) fixed += b.span;
    else autoCount += 1;
  }
  if (autoCount === 0) return row.map((b) => Math.min(GRID_COLUMNS, Math.max(MIN_BLOCK_SPAN, b.span ?? GRID_COLUMNS)));
  const remaining = Math.max(autoCount, GRID_COLUMNS - fixed);
  const base = Math.floor(remaining / autoCount);
  let extra = remaining % autoCount;
  return row.map((b) => {
    if (b.span !== undefined) return b.span;
    const share = base + (extra > 0 ? 1 : 0);
    if (extra > 0) extra -= 1;
    return share;
  });
}

// ---- grouping and normalization ----

/** Blocks grouped by row, rows in ascending order, blocks in array order. */
export function groupRows(blocks: readonly ToolBlock[]): ToolBlock[][] {
  const rows = new Map<number, ToolBlock[]>();
  for (const b of blocks) rows.set(b.row, [...(rows.get(b.row) ?? []), b]);
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, list]) => list);
}

/** Rows of one section (or the unsectioned area when `sectionId` is undefined). */
export function sectionRows(blocks: readonly ToolBlock[], sectionId?: string): ToolBlock[][] {
  return groupRows(blocks.filter((b) => b.sectionId === sectionId));
}

function withoutSection(b: ToolBlock): ToolBlock {
  if (b.sectionId === undefined) return b;
  const copy = { ...b };
  delete copy.sectionId;
  return copy;
}

function withoutSpan(b: ToolBlock): ToolBlock {
  if (b.span === undefined) return b;
  const copy = { ...b };
  delete copy.span;
  return copy;
}

function flattenBucket(rows: ToolBlock[][]): ToolBlock[] {
  const out: ToolBlock[] = [];
  let row = 0;
  for (const r of rows) {
    if (r.length === 0) continue;
    for (const chunk of wrapRow(r)) {
      for (const b of chunk) out.push(b.row === row ? b : { ...b, row });
      row += 1;
    }
  }
  return out;
}

function orderedBuckets(blocks: readonly ToolBlock[], sections?: readonly ToolSection[]): (string | undefined)[] {
  const ids: (string | undefined)[] = [undefined];
  if (sections) {
    for (const s of sections) if (!ids.includes(s.id)) ids.push(s.id);
    return ids;
  }
  for (const b of blocks) if (b.sectionId !== undefined && !ids.includes(b.sectionId)) ids.push(b.sectionId);
  return ids;
}

/**
 * Rows counted 0, 1, 2 with no gaps within each section (and unsectioned), wrapping any over-full
 * row cleanly. When `sections` is provided, orphan `sectionId`s are dropped to unsectioned.
 */
export function normalizeBlocks(blocks: readonly ToolBlock[], sections?: readonly ToolSection[]): ToolBlock[] {
  const validIds = sections ? new Set(sections.map((s) => s.id)) : null;
  const hasSections = validIds !== null ? validIds.size > 0 || blocks.some((b) => b.sectionId !== undefined) : blocks.some((b) => b.sectionId !== undefined);
  if (!hasSections) return flattenBucket(groupRows(blocks));

  const cleaned = validIds ? blocks.map((b) => (b.sectionId !== undefined && !validIds.has(b.sectionId) ? withoutSection(b) : b)) : blocks;
  const buckets = orderedBuckets(cleaned, sections);
  const out: ToolBlock[] = [];
  for (const sid of buckets) {
    out.push(...flattenBucket(sectionRows(cleaned, sid)));
  }
  return out;
}

/**
 * Pure save-time normalization of a tool's layout: drops empty `layout`, drops orphan `sectionId`s,
 * trims section titles, and normalizes rows without adding any fields to legacy tools.
 */
export function normalizeToolLayout(tool: Tool): Tool {
  const sections = tool.layout?.sections ?? [];
  if (sections.length === 0) {
    const blocks = normalizeBlocks(tool.blocks, []);
    if (tool.layout === undefined) return { ...tool, blocks };
    const { layout: _drop, ...rest } = tool;
    void _drop;
    return { ...rest, blocks };
  }
  const trimmed = sections.map((s) => {
    const title = s.title.trim();
    return title === s.title ? s : { ...s, title };
  });
  const layout: ToolLayout = { sections: trimmed, ...(tool.layout?.tabs ? { tabs: true as const } : {}) };
  return { ...tool, layout, blocks: normalizeBlocks(tool.blocks, trimmed) };
}

// ---- page layout projection (for Build, Use, and Save as HTML) ----

function buildRows(blocks: readonly ToolBlock[], stacked: boolean): LayoutRow[] {
  const wrapped = groupRows(blocks).flatMap((r) => wrapRow(r));
  if (stacked) {
    return wrapped.flat().map((block, row) => ({ row, cells: [{ block, span: GRID_COLUMNS }] }));
  }
  return wrapped.map((r, row) => {
    const spans = resolveRowSpans(r);
    return { row, cells: r.map((block, i) => ({ block, span: spans[i] })) };
  });
}

/** Projects a tool into ordered layout groups (unsectioned first, then sections) with resolved spans. */
export function layoutPage(tool: Pick<Tool, "blocks" | "layout">, options: PageLayoutOptions = {}): LayoutGroup[] {
  const includeEmpty = options.includeEmpty === true;
  const stacked = options.widthPx !== undefined && options.widthPx < STACK_BELOW_PX;
  const sections = tool.layout?.sections ?? [];
  const validIds = new Set(sections.map((s) => s.id));

  const unsectionedBlocks = tool.blocks.filter((b) => !b.sectionId || !validIds.has(b.sectionId));
  const groups: LayoutGroup[] = [];
  if (unsectionedBlocks.length > 0) {
    groups.push({ section: null, rows: buildRows(unsectionedBlocks, stacked) });
  }
  for (const section of sections) {
    const list = tool.blocks.filter((b) => b.sectionId === section.id);
    if (list.length === 0 && !includeEmpty) continue;
    groups.push({ section, rows: buildRows(list, stacked) });
  }
  return groups;
}

/** Use-mode layout view: splits pinned unsectioned rows from visible sections and resolves tab mode. */
export function resolveBoardMode(tool: Pick<Tool, "blocks" | "layout">, options: PageLayoutOptions = {}): BoardLayout {
  const stacked = options.widthPx !== undefined && options.widthPx < STACK_BELOW_PX;
  const groups = layoutPage(tool, options);
  const unsectionedGroup = groups.find((g) => g.section === null);
  const sections = groups.filter((g): g is { section: ToolSection; rows: LayoutRow[] } => g.section !== null);
  return {
    unsectioned: unsectionedGroup ? unsectionedGroup.rows : null,
    sections,
    asTabs: tool.layout?.tabs === true && sections.length > 0,
    stacked,
  };
}

/** Display name for a section (never empty, so ARIA tabs and headings always have an accessible name). */
export function sectionTitle(section: ToolSection, index = 0): string {
  const t = section.title.trim();
  return t || `Section ${index + 1}`;
}

// ---- moving, stepping, adding, deleting, duplicating blocks ----

export type DropTarget =
  /** A row of its own, placed before row `index` in `sectionId` (the row count puts it last). Counted before the move. */
  | { kind: "new-row"; index: number; sectionId?: string }
  /** Into `row` of `sectionId`, before the block at `position` (the row's length puts it last). Counted before the move. */
  | { kind: "in-row"; row: number; position: number; sectionId?: string };

function sameLayout(a: readonly ToolBlock[], b: readonly ToolBlock[]): boolean {
  return a.length === b.length && a.every((x, i) => x.id === b[i].id && x.row === b[i].row && x.span === b[i].span && x.sectionId === b[i].sectionId);
}

/** Moves a block (within or across sections). Returns the same array when nothing changes or the target row is full. */
export function moveBlock(blocks: readonly ToolBlock[], id: string, target: DropTarget, sections?: readonly ToolSection[]): ToolBlock[] {
  const same = blocks as ToolBlock[];
  const start = normalizeBlocks(blocks, sections);
  const block = start.find((b) => b.id === id);
  if (!block) return same;

  const fromSection = block.sectionId;
  const toSection = target.sectionId;
  if (toSection !== undefined && sections !== undefined && !sections.some((s) => s.id === toSection)) return same;

  const bucketIds = orderedBuckets(start, sections);
  if (!bucketIds.includes(toSection)) bucketIds.push(toSection);

  const map = new Map<string | undefined, ToolBlock[][]>();
  for (const sid of bucketIds) map.set(sid, sectionRows(start, sid));

  const fromRows = map.get(fromSection)!;
  const fromRow = fromRows.findIndex((r) => r.some((b) => b.id === id));
  if (fromRow < 0) return same;
  const fromPos = fromRows[fromRow].findIndex((b) => b.id === id);

  const moved: ToolBlock = fromSection === toSection ? block : toSection === undefined ? withoutSection(block) : { ...block, sectionId: toSection };
  const origTargetLen = target.kind === "in-row" ? (map.get(toSection)?.[target.row]?.length ?? 0) : 0;

  // Remove from source row, leaving empty row in place until flatten so target indices match pre-move counts.
  fromRows[fromRow] = fromRows[fromRow].filter((b) => b.id !== id);
  const toRows = map.get(toSection)!;

  if (target.kind === "new-row") {
    const at = Math.max(0, Math.min(toRows.length, target.index));
    toRows.splice(at, 0, [moved]);
  } else {
    if (toRows.length === 0) return same;
    const row = Math.max(0, Math.min(toRows.length - 1, target.row));
    let position = Math.max(0, Math.min(fromSection === toSection && row === fromRow ? origTargetLen : toRows[row].length, target.position));
    if (fromSection === toSection && row === fromRow && fromPos < position) position -= 1;
    if (!rowFits([...toRows[row], moved])) return same;
    toRows[row].splice(position, 0, moved);
  }

  const out: ToolBlock[] = [];
  for (const sid of bucketIds) out.push(...flattenBucket(map.get(sid)!));
  return sameLayout(out, start) && sameLayout(start, blocks) ? same : out;
}

export type BlockStep = "up" | "down" | "left" | "right";

/** The keyboard way to move a block: left/right inside a row, up/down between rows (and across sections when present). */
export function stepBlock(blocks: readonly ToolBlock[], id: string, step: BlockStep, sections?: readonly ToolSection[]): ToolBlock[] {
  const same = blocks as ToolBlock[];
  const start = normalizeBlocks(blocks, sections);
  const block = start.find((b) => b.id === id);
  if (!block) return same;

  const sec = block.sectionId;
  const rows = sectionRows(start, sec);
  const r = rows.findIndex((row) => row.some((b) => b.id === id));
  if (r < 0) return same;
  const p = rows[r].findIndex((b) => b.id === id);
  const alone = rows[r].length === 1;
  const sectionOrder = sections?.map((s) => s.id) ?? [];

  switch (step) {
    case "left":
      return p === 0 ? same : moveBlock(blocks, id, { kind: "in-row", row: r, position: p - 1, sectionId: sec }, sections);
    case "right":
      return p === rows[r].length - 1 ? same : moveBlock(blocks, id, { kind: "in-row", row: r, position: p + 2, sectionId: sec }, sections);
    case "up": {
      if (!alone) return moveBlock(blocks, id, { kind: "new-row", index: r, sectionId: sec }, sections);
      if (r > 0) return moveBlock(blocks, id, { kind: "new-row", index: r - 1, sectionId: sec }, sections);
      if (sec === undefined) return same;
      const idx = sectionOrder.indexOf(sec);
      if (idx < 0) return same;
      const prevSec = idx > 0 ? sectionOrder[idx - 1] : undefined;
      return moveBlock(blocks, id, { kind: "new-row", index: sectionRows(start, prevSec).length, sectionId: prevSec }, sections);
    }
    case "down": {
      if (!alone) return moveBlock(blocks, id, { kind: "new-row", index: r + 1, sectionId: sec }, sections);
      if (r < rows.length - 1) return moveBlock(blocks, id, { kind: "new-row", index: r + 2, sectionId: sec }, sections);
      if (sectionOrder.length === 0) return same;
      const nextSec = sec === undefined ? sectionOrder[0] : sectionOrder[sectionOrder.indexOf(sec) + 1];
      if (nextSec === undefined) return same;
      return moveBlock(blocks, id, { kind: "new-row", index: 0, sectionId: nextSec }, sections);
    }
  }
}

/** Which keyboard steps actually move `id` (single source of truth for menu disabled states and key handlers). */
export function canStepBlock(blocks: readonly ToolBlock[], id: string, sections?: readonly ToolSection[]): Record<BlockStep, boolean> {
  const start = normalizeBlocks(blocks, sections);
  const block = start.find((b) => b.id === id);
  if (!block) return { up: false, down: false, left: false, right: false };
  const sec = block.sectionId;
  const rows = sectionRows(start, sec);
  const r = rows.findIndex((row) => row.some((b) => b.id === id));
  if (r < 0) return { up: false, down: false, left: false, right: false };
  const p = rows[r].findIndex((b) => b.id === id);
  const sectionOrder = sections?.map((s) => s.id) ?? [];
  const secIdx = sec === undefined ? -1 : sectionOrder.indexOf(sec);
  return {
    left: p > 0,
    right: p < rows[r].length - 1,
    up: rows[r].length > 1 || r > 0 || (sec !== undefined && secIdx >= 0),
    down: rows[r].length > 1 || r < rows.length - 1 || (sectionOrder.length > 0 && (sec === undefined || (secIdx >= 0 && secIdx < sectionOrder.length - 1))),
  };
}

/** Whether a block can go into `row` of `sectionId` (already there, or the row has room for it). */
export function rowHasRoom(blocks: readonly ToolBlock[], row: number, movingId?: string, sectionId?: string): boolean {
  const r = sectionRows(normalizeBlocks(blocks), sectionId)[row];
  if (!r) return false;
  const rest = movingId ? r.filter((b) => b.id !== movingId) : r;
  const moving = movingId ? blocks.find((b) => b.id === movingId) : undefined;
  return rowFits(moving ? [...rest, moving] : [...rest, { span: undefined }]);
}

/** Adds a block as a row of its own in `block.sectionId`, last unless `atRow` says where. */
export function addBlock(blocks: readonly ToolBlock[], block: ToolBlock, atRow?: number, sections?: readonly ToolSection[]): ToolBlock[] {
  const start = normalizeBlocks(blocks, sections);
  const bucketIds = orderedBuckets(start, sections);
  if (!bucketIds.includes(block.sectionId)) bucketIds.push(block.sectionId);
  const out: ToolBlock[] = [];
  for (const sid of bucketIds) {
    const rows = sectionRows(start, sid);
    if (sid === block.sectionId) {
      const at = atRow === undefined ? rows.length : Math.max(0, Math.min(rows.length, atRow));
      rows.splice(at, 0, [{ ...block, row: at }]);
    }
    out.push(...flattenBucket(rows));
  }
  return out;
}

export function deleteBlock(blocks: readonly ToolBlock[], id: string, sections?: readonly ToolSection[]): ToolBlock[] {
  return normalizeBlocks(blocks.filter((b) => b.id !== id), sections);
}

/** A copy right after the block, in the same row when it fits, else in a row of its own below. */
export function duplicateBlock(blocks: readonly ToolBlock[], id: string, newBlockId: string, sections?: readonly ToolSection[]): ToolBlock[] {
  const start = normalizeBlocks(blocks, sections);
  const src = start.find((b) => b.id === id);
  if (!src) return blocks as ToolBlock[];
  const copy: ToolBlock = { ...src, id: newBlockId, fields: src.fields.map((f) => ({ ...f })) };
  const bucketIds = orderedBuckets(start, sections);
  const out: ToolBlock[] = [];
  for (const sid of bucketIds) {
    const rows = sectionRows(start, sid);
    if (sid === src.sectionId) {
      const r = rows.findIndex((row) => row.some((b) => b.id === id));
      if (r >= 0) {
        if (rowFits([...rows[r], copy])) rows[r].splice(rows[r].findIndex((b) => b.id === id) + 1, 0, copy);
        else rows.splice(r + 1, 0, [copy]);
      }
    }
    out.push(...flattenBucket(rows));
  }
  return out;
}

// ---- resizing block widths ----

/** Resolved 12-column span currently occupied by `id` (explicit `span`, or computed equal share). */
export function effectiveBlockSpan(blocks: readonly ToolBlock[], id: string, sections?: readonly ToolSection[]): number {
  const start = normalizeBlocks(blocks, sections);
  const block = start.find((b) => b.id === id);
  if (!block) return GRID_COLUMNS;
  if (block.span !== undefined) return block.span;
  const rows = sectionRows(start, block.sectionId);
  const row = rows.find((r) => r.some((b) => b.id === id));
  if (!row) return GRID_COLUMNS;
  const idx = row.findIndex((b) => b.id === id);
  return resolveRowSpans(row)[idx] ?? GRID_COLUMNS;
}

/** Nearest valid BlockSpan to a displayed span (for ARIA labels and controls). */
export function nearestBlockSpan(span: number): BlockSpan {
  let best: BlockSpan = BLOCK_SPANS[0];
  let bestDiff = Math.abs(best - span);
  for (const s of BLOCK_SPANS) {
    const d = Math.abs(s - span);
    if (d <= bestDiff) {
      best = s;
      bestDiff = d;
    }
  }
  return best;
}

/** Sets a block's explicit width (`null` resets to auto) and wraps any row that overflows. */
export function resizeBlock(blocks: readonly ToolBlock[], id: string, span: BlockSpan | null, sections?: readonly ToolSection[]): ToolBlock[] {
  const same = blocks as ToolBlock[];
  const start = normalizeBlocks(blocks, sections);
  const cur = start.find((b) => b.id === id);
  if (!cur) return same;
  if (span === null) {
    if (cur.span === undefined && sameLayout(start, blocks)) return same;
    return normalizeBlocks(start.map((b) => (b.id === id ? withoutSpan(b) : b)), sections);
  }
  if (!isValidSpan(span)) return same;
  if (cur.span === span && sameLayout(start, blocks)) return same;
  return normalizeBlocks(start.map((b) => (b.id === id ? { ...b, span } : b)), sections);
}

/** Steps a block one width stop narrower or wider through BLOCK_SPANS. */
export function stepBlockSpan(blocks: readonly ToolBlock[], id: string, dir: "narrower" | "wider", sections?: readonly ToolSection[]): ToolBlock[] {
  const cur = effectiveBlockSpan(blocks, id, sections);
  const next = dir === "wider" ? BLOCK_SPANS.find((s) => s > cur) : [...BLOCK_SPANS].reverse().find((s) => s < cur);
  return next === undefined ? (blocks as ToolBlock[]) : resizeBlock(blocks, id, next, sections);
}

export function canResizeBlock(blocks: readonly ToolBlock[], id: string, sections?: readonly ToolSection[]): { narrower: boolean; wider: boolean } {
  const cur = effectiveBlockSpan(blocks, id, sections);
  return { narrower: cur > BLOCK_SPANS[0], wider: cur < BLOCK_SPANS[BLOCK_SPANS.length - 1] };
}

/** Maps a pointer-dragged block width in px inside a row of `rowWidthPx` (with column `gapPx`) to the nearest valid BlockSpan. */
export function spanForWidth(targetWidthPx: number, rowWidthPx: number, gapPx = 12): BlockSpan {
  if (!Number.isFinite(rowWidthPx) || rowWidthPx <= 0 || !Number.isFinite(targetWidthPx)) return GRID_COLUMNS;
  const rawCols = ((targetWidthPx + gapPx) / (rowWidthPx + gapPx)) * GRID_COLUMNS;
  return nearestBlockSpan(rawCols);
}

// ---- sections and tab display ----

function nextSectionTitle(existing: readonly ToolSection[]): string {
  const taken = new Set(existing.map((s) => s.title.trim().toLowerCase()));
  for (let n = 1; ; n++) {
    const candidate = `Section ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/** Adds an empty section at the end of the tool's page (allowed in Build; hidden in Use until it holds a block). */
export function addSection(tool: Tool, title?: string, id?: string): { tool: Tool; section: ToolSection } {
  const existing = tool.layout?.sections ?? [];
  const section: ToolSection = { id: id ?? newId(), title: title ?? nextSectionTitle(existing) };
  const layout: ToolLayout = { ...(tool.layout ?? { sections: [] }), sections: [...existing, section] };
  return { tool: { ...tool, layout }, section };
}

export function renameSection(tool: Tool, sectionId: string, title: string): Tool {
  const sections = tool.layout?.sections;
  if (!sections?.some((s) => s.id === sectionId)) return tool;
  if (sections.find((s) => s.id === sectionId)?.title === title) return tool;
  return { ...tool, layout: { ...tool.layout!, sections: sections.map((s) => (s.id === sectionId ? { ...s, title } : s)) } };
}

export function moveSection(tool: Tool, sectionId: string, dir: "up" | "down"): Tool {
  const sections = tool.layout?.sections;
  if (!sections) return tool;
  const idx = sections.findIndex((s) => s.id === sectionId);
  if (idx < 0) return tool;
  const to = dir === "up" ? idx - 1 : idx + 1;
  if (to < 0 || to >= sections.length) return tool;
  const next = [...sections];
  [next[idx], next[to]] = [next[to], next[idx]];
  return { ...tool, layout: { ...tool.layout!, sections: next } };
}

/**
 * Deletes a section header without deleting its blocks: its blocks move to the end of the section
 * before it (or to the unsectioned top area when removing the first section), preserving visual order.
 * Removing the last section drops `tool.layout` completely.
 */
export function deleteSection(tool: Tool, sectionId: string): Tool {
  const sections = tool.layout?.sections;
  if (!sections) return tool;
  const idx = sections.findIndex((s) => s.id === sectionId);
  if (idx < 0) return tool;

  const remaining = sections.filter((s) => s.id !== sectionId);
  const targetSectionId = idx > 0 ? sections[idx - 1].id : undefined;
  const normalized = normalizeBlocks(tool.blocks, sections);
  const targetOffset = sectionRows(normalized, targetSectionId).length;
  const reassigned = normalized.map((b) => {
    if (b.sectionId !== sectionId) return b;
    const moved = targetSectionId === undefined ? withoutSection(b) : { ...b, sectionId: targetSectionId };
    return { ...moved, row: b.row + targetOffset };
  });
  const blocks = normalizeBlocks(reassigned, remaining);
  if (remaining.length === 0) {
    const { layout: _drop, ...rest } = tool;
    void _drop;
    return { ...rest, blocks };
  }
  return { ...tool, layout: { ...tool.layout!, sections: remaining }, blocks };
}

/** Toggles whether sections appear as tabs in Use mode. No-op when the tool has no sections. */
export function setSectionsAsTabs(tool: Tool, asTabs: boolean): Tool {
  const layout = tool.layout;
  if (!layout || layout.sections.length === 0) return tool;
  if (asTabs) {
    return layout.tabs === true ? tool : { ...tool, layout: { ...layout, tabs: true as const } };
  }
  if (!layout.tabs) return tool;
  const { tabs: _drop, ...rest } = layout;
  void _drop;
  return { ...tool, layout: rest };
}

/** Moves a block to the end of `sectionId` (or unsectioned when undefined) as its own row. */
export function moveBlockToSection(blocks: readonly ToolBlock[], id: string, sectionId: string | undefined, sections?: readonly ToolSection[]): ToolBlock[] {
  const start = normalizeBlocks(blocks, sections);
  const existing = start.find((b) => b.id === id);
  if (!existing || existing.sectionId === sectionId) return blocks as ToolBlock[];
  const rowsInTarget = sectionRows(start, sectionId).length;
  return moveBlock(blocks, id, { kind: "new-row", index: rowsInTarget, sectionId }, sections);
}
