import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { usePageActive } from "../pageActive";
import type { RequestLookup } from "../../lib/flows/flows";
import { isBlockDeleteKey } from "../../lib/tools/blockUndo";
import { blockLabel, filterBlockTypes } from "../../lib/tools/builder";
import {
  addSection,
  canResizeBlock,
  canStepBlock,
  deleteSection,
  effectiveBlockSpan,
  layoutPage,
  moveBlock,
  moveSection,
  nearestBlockSpan,
  renameSection,
  resizeBlock,
  rowHasRoom,
  sectionRows,
  sectionTitle,
  setSectionsAsTabs,
  SPAN_LABELS,
  SPAN_SHORT_LABELS,
  spanForWidth,
  stepBlock,
  stepBlockSpan,
  type BlockStep,
  type DropTarget,
  type LayoutRow,
} from "../../lib/tools/layout";
import { dropSlotAtEnd, type AnswerPick } from "../../lib/tools/liveEdit";
import type { SessionState } from "../../lib/tools/session";
import { BLOCK_SPANS, type BlockSpan, type BlockType, type Tool, type ToolBlock, type ToolSection } from "../../lib/tools/types";
import { TrashIcon, CopyIcon, GripIcon } from "../shell/Icons";
import { OverflowMenu, type MenuItem } from "../shell/OverflowMenu";
import type { PickableRequest } from "../../lib/testing/requestSources";
import { ANSWER_FIELD_DRAG_TYPE } from "./AnswersPanel";
import { StartFromRequest } from "./StartFromRequest";
import { BlockCard, useStableActions, type BoardActions } from "./ToolBlocks";
import { playFlip, snapshotRects, type Rects } from "../../lib/flip";

/** What a dragged block carries. */
export const BLOCK_DRAG_TYPE = "application/x-rest-runner-block";
export const FIELD_DRAG_SOURCE = "application/x-rest-runner-field-source";
type DraggedField = AnswerPick & { source: string };

interface Props {
  tool: Tool;
  state: SessionState;
  findRequest: RequestLookup;
  actions: BoardActions;
  selectedId: string | null;
  onSelect: (id: string | null, focusInspector?: boolean) => void;
  /** Opens the full Connect dialog ("More") for a block. */
  onConnect: (id: string) => void;
  onBlocks: (blocks: ToolBlock[]) => void;
  /** Whole-tool update for section/layout edits. */
  onTool?: (tool: Tool) => void;
  onAdd: (type: BlockType, sectionId?: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onDropField?: (pick: DraggedField, drop: { kind: "block"; blockId: string } | { kind: "slot"; target: DropTarget }) => void;
  onStartFromRequest?: (r: PickableRequest) => void;
}

interface Drag {
  id: string;
  target: DropTarget | null;
}

interface ResizeState {
  id: string;
  span: BlockSpan;
  startBlocks: ToolBlock[];
}

function readDraggedField(e: React.DragEvent): DraggedField | null {
  try {
    const raw = e.dataTransfer.getData(ANSWER_FIELD_DRAG_TYPE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AnswerPick>;
    if (typeof parsed.callId === "string" && typeof parsed.path === "string" && (parsed.kind === "primitive" || parsed.kind === "object" || parsed.kind === "array")) {
      return { ...parsed as AnswerPick, source: e.dataTransfer.getData(FIELD_DRAG_SOURCE) };
    }
  } catch {
    // ignore malformed drag payload
  }
  return null;
}

function hasFieldDrag(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes(ANSWER_FIELD_DRAG_TYPE);
}

export function BlockPage({
  tool,
  state,
  findRequest,
  actions: pageActions,
  selectedId,
  onSelect,
  onConnect,
  onBlocks,
  onTool,
  onAdd,
  onDuplicate,
  onDelete,
  onDropField,
  onStartFromRequest,
}: Props) {
  const actions = useStableActions(pageActions);
  const sections = tool.layout?.sections ?? [];
  const [drag, setDrag] = useState<Drag | null>(null);
  const [fieldGap, setFieldGap] = useState<string | null>(null);
  const [fieldBlock, setFieldBlock] = useState<string | null>(null);
  const [dropHereOver, setDropHereOver] = useState(false);
  const [resizing, setResizing] = useState<ResizeState | null>(null);
  const [addSectionId, setAddSectionId] = useState<string>("");
  const [announce, setAnnounce] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const rectsRef = useRef<Rects>(new Map());
  const cleanupResizeRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupResizeRef.current?.(), []);

  // During a live pointer resize, compute the wrapped preview from startBlocks so dragging back un-wraps cleanly.
  const displayBlocks = resizing ? resizeBlock(resizing.startBlocks, resizing.id, resizing.span, sections) : tool.blocks;
  const displayTool: Tool = resizing ? { ...tool, blocks: displayBlocks } : tool;
  const groups = layoutPage(displayTool, { includeEmpty: true });
  const unsectionedGroup = groups.find((g) => g.section === null);
  const sectionGroups = groups.filter((g): g is { section: ToolSection; rows: LayoutRow[] } => g.section !== null);

  const order =
    tool.blocks.map((b) => `${b.id}@${b.sectionId ?? ""}:${b.row}:${b.span ?? ""}`).join(",") +
    "|" +
    sections.map((s) => s.id).join(",");

  // FLIP: blocks glide from where they were to their new slot after a drop, Alt + arrow step, or keyboard resize.
  useLayoutEffect(() => {
    const before = rectsRef.current;
    if (before.size === 0) return;
    rectsRef.current = new Map();
    playFlip(scrollRef.current, "data-block-id", before, 200, "xy");
  }, [order]);

  const effectiveAddSection = sections.some((s) => s.id === addSectionId)
    ? addSectionId
    : (selectedId ? tool.blocks.find((b) => b.id === selectedId)?.sectionId : undefined) ?? sections[sections.length - 1]?.id ?? "";

  const drop = (target: DropTarget) => {
    if (!drag) return;
    const next = moveBlock(tool.blocks, drag.id, target, sections.length > 0 ? sections : undefined);
    setDrag(null);
    if (next !== tool.blocks) {
      rectsRef.current = snapshotRects(scrollRef.current, "data-block-id");
      onBlocks(next);
      setAnnounce(`Moved ${blockName(tool.blocks.find((b) => b.id === drag.id))}.`);
    }
  };

  const step = (id: string, s: BlockStep) => {
    const next = stepBlock(tool.blocks, id, s, sections.length > 0 ? sections : undefined);
    if (next === tool.blocks) return;
    rectsRef.current = snapshotRects(scrollRef.current, "data-block-id");
    onBlocks(next);
    const moved = next.find((b) => b.id === id);
    const r = sectionRows(next, moved?.sectionId);
    const rowNo = moved ? moved.row + 1 : 0;
    const pos = moved ? (r[moved.row]?.findIndex((b) => b.id === id) ?? 0) + 1 : 0;
    const sec = moved?.sectionId ? sections.find((x) => x.id === moved.sectionId) : undefined;
    const where = sec ? ` in ${sectionTitle(sec, sections.indexOf(sec))}` : "";
    setAnnounce(`${blockName(moved)} is now in row ${rowNo} of ${r.length}, place ${pos} of ${r[moved?.row ?? 0]?.length ?? 1}${where}.`);
  };

  const applyResize = (id: string, next: ToolBlock[], label: string) => {
    if (next === tool.blocks) return;
    rectsRef.current = snapshotRects(scrollRef.current, "data-block-id");
    onBlocks(next);
    setAnnounce(`${blockName(next.find((b) => b.id === id))} width is now ${label}.`);
  };

  const resizeStep = (id: string, dir: "narrower" | "wider") => {
    const next = stepBlockSpan(tool.blocks, id, dir, sections.length > 0 ? sections : undefined);
    const span = next.find((b) => b.id === id)?.span;
    if (span !== undefined) applyResize(id, next, SPAN_LABELS[span]);
  };

  const resizeSet = (id: string, span: BlockSpan | null) => {
    const next = resizeBlock(tool.blocks, id, span, sections.length > 0 ? sections : undefined);
    applyResize(id, next, span === null ? "auto" : SPAN_LABELS[span]);
  };

  const startPointerResize = (id: string, e: React.PointerEvent, blockEl: HTMLElement) => {
    cleanupResizeRef.current?.();
    const rowEl = blockEl.closest<HTMLElement>(".tool-row");
    const blockRect = blockEl.getBoundingClientRect();
    const rowWidth = rowEl?.getBoundingClientRect().width ?? blockRect.width;
    const gapPx = rowEl ? Number.parseFloat(getComputedStyle(rowEl).columnGap) || 12 : 12;
    const startX = e.clientX;
    const startWidth = blockRect.width;
    const startBlocks = tool.blocks;
    const startSpan = nearestBlockSpan(effectiveBlockSpan(startBlocks, id, sections.length > 0 ? sections : undefined));
    let currentSpan: BlockSpan = startSpan;
    let dragging = false;

    document.body.classList.add("dragging-split");

    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
      document.body.classList.remove("dragging-split");
      cleanupResizeRef.current = null;
      setResizing(null);
      if (commit) {
        const next = resizeBlock(startBlocks, id, currentSpan, sections.length > 0 ? sections : undefined);
        if (next !== startBlocks) {
          onBlocks(next);
          setAnnounce(`${blockName(next.find((b) => b.id === id))} width is now ${SPAN_LABELS[currentSpan]}.`);
        }
      }
    };

    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      if (!dragging && Math.abs(delta) < 4) return;
      dragging = true;
      const nextSpan = spanForWidth(startWidth + delta, rowWidth, gapPx);
      if (nextSpan !== currentSpan) {
        currentSpan = nextSpan;
        setResizing(nextSpan === startSpan ? null : { id, span: nextSpan, startBlocks });
      }
    };
    const onUp = () => finish(currentSpan !== startSpan);
    const onCancel = () => finish(false);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        finish(false);
      }
    };

    cleanupResizeRef.current = () => finish(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
  };

  const gap = (index: number, sectionId?: string) => {
    const key = `gap-${sectionId ?? "top"}-${index}`;
    const target: DropTarget = sectionId !== undefined ? { kind: "new-row", index, sectionId } : { kind: "new-row", index };
    const active = (drag?.target?.kind === "new-row" && drag.target.index === index && drag.target.sectionId === sectionId) || fieldGap === key;
    return (
      <div
        key={key}
        className={`build-gap ${drag || fieldGap !== null ? "armed" : ""} ${active ? "active" : ""}`}
        data-gap={index}
        data-gap-section={sectionId}
        onDragOver={(e) => {
          if (drag) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (!(drag.target?.kind === "new-row" && drag.target.index === index && drag.target.sectionId === sectionId)) {
              setDrag({ ...drag, target });
            }
          } else if (onDropField && hasFieldDrag(e)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            if (fieldGap !== key) setFieldGap(key);
          }
        }}
        onDragLeave={() => {
          if (fieldGap === key) setFieldGap(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setFieldGap(null);
          if (drag) {
            drop(target);
            return;
          }
          const picked = readDraggedField(e);
          if (picked && onDropField) onDropField(picked, { kind: "slot", target });
        }}
      >
        {(drag || active) && <span className="build-gap-label">{active ? "Drop to start a new row" : ""}</span>}
      </div>
    );
  };

  const renderRows = (rows: LayoutRow[], sectionId?: string) => (
    <>
      {gap(0, sectionId)}
      {rows.map((row) => (
        <div key={`${sectionId ?? "top"}-${row.row}`} className="build-row-wrap">
          <div className="tool-row build-row" data-row={row.row} data-section={sectionId}>
            {row.cells.map((cell, bi) => {
              const b = cell.block;
              return (
                <BuildBlock
                  key={b.id}
                  block={b}
                  span={cell.span}
                  tool={displayTool}
                  state={state}
                  findRequest={findRequest}
                  actions={actions}
                  selected={selectedId === b.id}
                  dragging={drag?.id === b.id}
                  resizing={resizing?.id === b.id}
                  dropInto={fieldBlock === b.id}
                  dropSide={
                    drag && drag.target?.kind === "in-row" && drag.target.row === row.row && drag.target.sectionId === sectionId
                      ? drag.target.position === bi
                        ? "before"
                        : drag.target.position === bi + 1
                          ? "after"
                          : null
                      : null
                  }
                  onSelect={(focusInspector) => onSelect(b.id, focusInspector)}
                  onConnect={() => onConnect(b.id)}
                  onDelete={() => onDelete(b.id)}
                  onBlock={(next) => onBlocks(tool.blocks.map((x) => (x.id === next.id ? next : x)))}
                  onDuplicate={() => onDuplicate(b.id)}
                  onStep={(s) => step(b.id, s)}
                  onResizeStep={(dir) => resizeStep(b.id, dir)}
                  onResizeSet={(span) => resizeSet(b.id, span)}
                  onResizeStart={(ev, el) => startPointerResize(b.id, ev, el)}
                  onDragStart={() => setDrag({ id: b.id, target: null })}
                  onDragEnd={() => setDrag(null)}
                  onOver={(side) => {
                    if (!drag) return false;
                    if (drag.id === b.id || !rowHasRoom(tool.blocks, row.row, drag.id, sectionId)) return false;
                    const position = side === "before" ? bi : bi + 1;
                    const nextTarget: DropTarget = sectionId !== undefined ? { kind: "in-row", row: row.row, position, sectionId } : { kind: "in-row", row: row.row, position };
                    if (!(drag.target?.kind === "in-row" && drag.target.row === row.row && drag.target.position === position && drag.target.sectionId === sectionId)) {
                      setDrag({ ...drag, target: nextTarget });
                    }
                    return true;
                  }}
                  onDrop={() => drag?.target && drop(drag.target)}
                  onFieldDragOver={onDropField ? () => setFieldBlock(b.id) : undefined}
                  onFieldDragLeave={() => setFieldBlock((cur) => (cur === b.id ? null : cur))}
                  onFieldDrop={(pick) => {
                    setFieldBlock(null);
                    onDropField?.(pick, { kind: "block", blockId: b.id });
                  }}
                  canStep={canStepBlock(tool.blocks, b.id, sections.length > 0 ? sections : undefined)}
                  canResize={canResizeBlock(tool.blocks, b.id, sections.length > 0 ? sections : undefined)}
                />
              );
            })}
          </div>
          {gap(row.row + 1, sectionId)}
        </div>
      ))}
    </>
  );

  const endTarget = dropSlotAtEnd(tool, sections.length > 0 && effectiveAddSection ? effectiveAddSection : undefined);
  const isEmpty = tool.blocks.length === 0 && sections.length === 0;

  return (
    <div className={`build-page ${drag ? "dragging" : ""} ${resizing ? "resizing" : ""}`}>
      <div className="build-page-scroll" ref={scrollRef} onClick={(e) => e.target === e.currentTarget && onSelect(null)}>
        {isEmpty && !drag && (
          <p className="muted build-empty">
            Drag a field from Answers, type <kbd>/</kbd> below, or press Add block to start the page.
          </p>
        )}
        {isEmpty && !drag && tool.calls.length === 0 && onStartFromRequest && (
          <p className="build-empty-start">
            <StartFromRequest onPick={onStartFromRequest} />
          </p>
        )}

        {sections.length === 0 ? (
          renderRows(unsectionedGroup?.rows ?? [])
        ) : (
          <>
            {(unsectionedGroup || drag) && (
              <div className="build-unsectioned">
                {unsectionedGroup && (
                  <p className="build-unsectioned-label muted small">
                    {tool.layout?.tabs ? "Pinned above tabs" : "Above sections"}
                  </p>
                )}
                {renderRows(unsectionedGroup?.rows ?? [])}
              </div>
            )}
            {sectionGroups.map((group, si) => {
              const sec = group.section;
              const label = sectionTitle(sec, si);
              const emptyTarget: DropTarget = { kind: "new-row", index: 0, sectionId: sec.id };
              const emptyActive = drag?.target?.kind === "new-row" && drag.target.sectionId === sec.id && group.rows.length === 0;
              const secMenu: MenuItem[] = [
                { label: "Move section up", disabled: si === 0, onSelect: () => onTool?.(moveSection(tool, sec.id, "up")) },
                { label: "Move section down", disabled: si === sectionGroups.length - 1, onSelect: () => onTool?.(moveSection(tool, sec.id, "down")) },
                {
                  label: "Delete section",
                  icon: <TrashIcon />,
                  danger: true,
                  separated: true,
                  title: "Removes this section header and keeps its blocks",
                  onSelect: () => {
                    onTool?.(deleteSection(tool, sec.id));
                    setAnnounce(`Removed section ${label}. Its blocks were kept.`);
                  },
                },
              ];
              return (
                <section key={sec.id} className="build-section" data-section-id={sec.id} aria-label={`Section: ${label}`}>
                  <div className="build-section-head">
                    <Input
                      type="text"
                      className="build-section-title h-7 flex-1 border-transparent bg-transparent px-1.5 text-sm font-semibold shadow-none hover:border-border focus-visible:border-ring focus-visible:bg-background"
                      value={sec.title}
                      placeholder={`Section ${si + 1}`}
                      aria-label={`Section ${si + 1} title`}
                      onChange={(e) => onTool?.(renameSection(tool, sec.id, e.target.value))}
                    />
                    {group.rows.length === 0 && <span className="muted small build-section-empty-tag">Empty, hidden when not editing</span>}
                    {onTool && <OverflowMenu label={`Section actions: ${label}`} items={secMenu} />}
                  </div>
                  {group.rows.length === 0 ? (
                    <div
                      className={`build-section-empty-drop${drag ? " armed" : ""}${emptyActive ? " active" : ""}`}
                      data-section-drop={sec.id}
                      onDragOver={(e) => {
                        if (drag) {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                          if (!emptyActive) setDrag({ ...drag, target: emptyTarget });
                        } else if (onDropField && hasFieldDrag(e)) {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "copy";
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (drag) {
                          drop(emptyTarget);
                          return;
                        }
                        const picked = readDraggedField(e);
                        if (picked && onDropField) onDropField(picked, { kind: "slot", target: emptyTarget });
                      }}
                    >
                      <span className="muted small">{emptyActive ? `Drop to add to ${label}` : "Empty section. Drag a block or field here, or add one below."}</span>
                    </div>
                  ) : (
                    renderRows(group.rows, sec.id)
                  )}
                </section>
              );
            })}
          </>
        )}

        <div
          className={`live-drop-here${dropHereOver ? " active" : ""}`}
          data-drop-here="true"
          aria-label="Drop here to add a field or move a block"
          onDragOver={(e) => {
            if (drag) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              setDropHereOver(true);
            } else if (onDropField && hasFieldDrag(e)) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
              setDropHereOver(true);
            }
          }}
          onDragLeave={() => setDropHereOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDropHereOver(false);
            if (drag) {
              drop(endTarget);
              return;
            }
            const picked = readDraggedField(e);
            if (picked && onDropField) onDropField(picked, { kind: "slot", target: endTarget });
          }}
        >
          <span>Drop here</span>
        </div>

        <AddBlockBar
          sections={sections}
          sectionId={effectiveAddSection}
          onSectionChange={setAddSectionId}
          onAdd={(type) => onAdd(type, sections.length > 0 && effectiveAddSection ? effectiveAddSection : undefined)}
          sectionsAsTabs={tool.layout?.tabs === true}
          onTabsChange={onTool ? (on) => onTool(setSectionsAsTabs(tool, on)) : undefined}
          onAddSection={
            onTool
              ? () => {
                  const { tool: next, section } = addSection(tool);
                  onTool(next);
                  setAddSectionId(section.id);
                  setAnnounce(`Added section ${section.title}.`);
                }
              : undefined
          }
        />
      </div>
      <div className="visually-hidden" role="status" aria-live="polite">
        {announce}
      </div>
    </div>
  );
}

function blockName(b: ToolBlock | undefined): string {
  if (!b) return "Block";
  return b.title || blockLabel(b.type);
}

interface BuildBlockProps {
  block: ToolBlock;
  span: number;
  tool: Tool;
  state: SessionState;
  findRequest: RequestLookup;
  actions: BoardActions;
  selected: boolean;
  dragging: boolean;
  resizing: boolean;
  dropInto: boolean;
  dropSide: "before" | "after" | null;
  canStep: Record<BlockStep, boolean>;
  canResize: { narrower: boolean; wider: boolean };
  onSelect: (focusInspector?: boolean) => void;
  onConnect: () => void;
  onDelete: () => void;
  onBlock: (next: ToolBlock) => void;
  onDuplicate: () => void;
  onStep: (s: BlockStep) => void;
  onResizeStep: (dir: "narrower" | "wider") => void;
  onResizeSet: (span: BlockSpan | null) => void;
  onResizeStart: (e: React.PointerEvent, el: HTMLElement) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onOver: (side: "before" | "after") => boolean;
  onDrop: () => void;
  onFieldDragOver?: () => void;
  onFieldDragLeave?: () => void;
  onFieldDrop?: (pick: DraggedField) => void;
}

const STEP_LABELS: Record<BlockStep, string> = { up: "Move up", down: "Move down", left: "Move left", right: "Move right" };
const STEP_GLYPHS: Record<BlockStep, string> = { up: "↑", down: "↓", left: "←", right: "→" };
const STEP_KEYS: Record<string, BlockStep> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

function BuildBlock(p: BuildBlockProps) {
  const onBlock = useRef(p.onBlock);
  onBlock.current = p.onBlock;
  const edit = useMemo(() => ({ onBlock: (next: ToolBlock) => onBlock.current(next) }), []);
  const name = blockName(p.block);
  const ref = useRef<HTMLDivElement>(null);
  const nearestSpan = nearestBlockSpan(p.span);
  const items: MenuItem[] = [
    { label: "More settings…", onSelect: () => (p.onSelect(false), p.onConnect()) },
    ...(["left", "right", "up", "down"] as BlockStep[]).map((s, idx) => ({
      label: STEP_LABELS[s],
      hint: `Alt ${STEP_GLYPHS[s]}`,
      separated: idx === 0,
      disabled: !p.canStep[s],
      onSelect: () => p.onStep(s),
    })),
    { label: "Wider", hint: "Shift →", separated: true, disabled: !p.canResize.wider, onSelect: () => p.onResizeStep("wider") },
    { label: "Narrower", hint: "Shift ←", disabled: !p.canResize.narrower, onSelect: () => p.onResizeStep("narrower") },
    ...(p.block.span !== undefined ? [{ label: "Auto width", onSelect: () => p.onResizeSet(null) }] : []),
    { label: "Duplicate", icon: <CopyIcon />, separated: true, onSelect: p.onDuplicate },
    { label: "Delete", icon: <TrashIcon />, danger: true, onSelect: p.onDelete },
  ];
  return (
    <div
      ref={ref}
      className={`build-block ${p.selected ? "selected" : ""} ${p.dragging ? "is-dragging" : ""} ${p.resizing ? "is-resizing" : ""} ${p.dropInto ? "drop-into" : ""} ${p.dropSide ? `drop-${p.dropSide}` : ""}`}
      style={{ "--span": p.span } as React.CSSProperties}
      data-block-id={p.block.id}
      data-span={p.span}
      tabIndex={0}
      role="group"
      aria-label={`${blockLabel(p.block.type)} block: ${name}`}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button, a, input, select, textarea, summary, label, [role=menu], [role=separator]")) return;
        p.onSelect(false);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter") {
          e.preventDefault();
          p.onSelect(true);
        } else if (e.altKey && STEP_KEYS[e.key]) {
          e.preventDefault();
          if (p.canStep[STEP_KEYS[e.key]]) p.onStep(STEP_KEYS[e.key]);
        } else if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          p.onResizeStep(e.key === "ArrowRight" ? "wider" : "narrower");
        } else if (isBlockDeleteKey(e)) {
          e.preventDefault();
          p.onDelete();
        }
      }}
      onDragOver={(e) => {
        if (p.onFieldDragOver && hasFieldDrag(e)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          p.onFieldDragOver();
          return;
        }
        const r = ref.current?.getBoundingClientRect();
        if (!r) return;
        if (p.onOver(e.clientX < r.left + r.width / 2 ? "before" : "after")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) p.onFieldDragLeave?.();
      }}
      onDrop={(e) => {
        e.preventDefault();
        const picked = readDraggedField(e);
        if (picked && p.onFieldDrop) {
          p.onFieldDrop(picked);
          return;
        }
        p.onDrop();
      }}
    >
      <div className="build-chrome">
        <span
          className="build-handle"
          role="button"
          tabIndex={0}
          draggable
          aria-label={`Move ${name}. Drag, or press an arrow key`}
          title="Drag to move this block"
          onDragStart={(e) => {
            e.dataTransfer.setData(BLOCK_DRAG_TYPE, p.block.id);
            e.dataTransfer.effectAllowed = "move";
            if (ref.current) e.dataTransfer.setDragImage(ref.current, 16, 12);
            p.onDragStart();
          }}
          onDragEnd={p.onDragEnd}
          onKeyDown={(e) => {
            const s = STEP_KEYS[e.key];
            if (s) {
              e.preventDefault();
              if (p.canStep[s]) p.onStep(s);
            }
          }}
        >
          <span aria-hidden="true"><GripIcon /></span>
        </span>
        <span className="build-kind">{blockLabel(p.block.type)}</span>
        {(p.block.span !== undefined || p.resizing) && (
          <span className="build-span-pill mono" title={SPAN_LABELS[nearestSpan]}>
            {SPAN_SHORT_LABELS[nearestSpan]}
          </span>
        )}
        <span className="flex-gap" />
        <span className="build-more">
          <OverflowMenu label={`More actions: ${name}`} items={items} />
        </span>
      </div>
      <div className="build-block-body">
        <BlockCard block={p.block} tool={p.tool} state={p.state} findRequest={p.findRequest} actions={p.actions} edit={edit} />
      </div>
      <div
        className={`build-resize-handle${p.resizing ? " active" : ""}`}
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${name}, ${SPAN_LABELS[nearestSpan]}`}
        aria-valuemin={BLOCK_SPANS[0]}
        aria-valuemax={BLOCK_SPANS[BLOCK_SPANS.length - 1]}
        aria-valuenow={p.span}
        aria-valuetext={SPAN_LABELS[nearestSpan]}
        tabIndex={0}
        title={`Drag to resize (${SPAN_SHORT_LABELS[nearestSpan]}), or press ← / →`}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
          if (ref.current) p.onResizeStart(e, ref.current);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            e.stopPropagation();
            p.onResizeStep("narrower");
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            e.stopPropagation();
            p.onResizeStep("wider");
          } else if (e.key === "Home") {
            e.preventDefault();
            e.stopPropagation();
            p.onResizeSet(BLOCK_SPANS[0]);
          } else if (e.key === "End") {
            e.preventDefault();
            e.stopPropagation();
            p.onResizeSet(BLOCK_SPANS[BLOCK_SPANS.length - 1]);
          }
        }}
      />
    </div>
  );
}

/** The line under the page: type "/" (or press Add block) to choose a block, plus section controls. */
function AddBlockBar({
  sections,
  sectionId,
  onSectionChange,
  onAdd,
  sectionsAsTabs,
  onTabsChange,
  onAddSection,
}: {
  sections: readonly ToolSection[];
  sectionId: string;
  onSectionChange: (id: string) => void;
  onAdd: (type: BlockType) => void;
  sectionsAsTabs?: boolean;
  onTabsChange?: (on: boolean) => void;
  onAddSection?: () => void;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const listEl = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [place, setPlace] = useState<React.CSSProperties | null>(null);
  const pageActive = usePageActive();
  const slash = text.startsWith("/");
  const list = filterBlockTypes(slash ? text : "");
  const shown = pageActive && (open || slash);

  useEffect(() => setActive(0), [text]);
  useLayoutEffect(() => {
    if (!shown) return;
    const measure = () => {
      const r = wrap.current?.getBoundingClientRect();
      if (!r) return;
      const gap = 6;
      const above = r.top - 8 - gap;
      const below = window.innerHeight - r.bottom - 8 - gap;
      const up = above >= 220 || above >= below;
      const width = Math.min(380, r.width);
      setPlace(up ? { left: r.left, width, bottom: window.innerHeight - r.top + gap, maxHeight: Math.max(96, above) } : { left: r.left, width, top: r.bottom + gap, maxHeight: Math.max(96, below) });
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [shown, list.length]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!wrap.current?.contains(t) && !listEl.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const choose = (type: BlockType) => {
    setText("");
    setOpen(false);
    onAdd(type);
  };

  const ABOVE_SECTIONS = "__above__";
  return (
    <div className="add-block" ref={wrap}>
      <div className="add-block-bar">
        <Input
          ref={input}
          type="text"
          className="h-8"
          value={text}
          placeholder="Type / to add a block"
          aria-label="Add a block: type a slash, then the block's name"
          role="combobox"
          aria-expanded={shown}
          aria-controls={listId}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && shown) {
              e.preventDefault();
              setActive((a) => Math.min(list.length - 1, a + 1));
            } else if (e.key === "ArrowUp" && shown) {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === "Enter" && shown && list[active]) {
              e.preventDefault();
              choose(list[active].type);
            } else if (e.key === "Escape") {
              setText("");
              setOpen(false);
            }
          }}
        />
        {sections.length > 0 && (
          <Select value={sectionId || ABOVE_SECTIONS} onValueChange={(v) => onSectionChange(v === ABOVE_SECTIONS ? "" : v)}>
            <SelectTrigger className="add-block-section w-auto min-w-[9rem]" aria-label="Section for new block">
              <SelectValue>
                {sectionId && sections.some((s) => s.id === sectionId)
                  ? `in ${sectionTitle(sections.find((s) => s.id === sectionId)!, sections.findIndex((s) => s.id === sectionId))}`
                  : "Above sections"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ABOVE_SECTIONS}>Above sections</SelectItem>
              {sections.map((s, i) => (
                <SelectItem key={s.id} value={s.id}>
                  in {sectionTitle(s, i)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="secondary"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            if (!open) input.current?.focus();
          }}
        >
          Add block
        </Button>
        {onAddSection && (
          <Button type="button" variant="secondary" size="sm" className="secondary" onClick={onAddSection}>
            Add section
          </Button>
        )}
        {sections.length > 0 && onTabsChange && (
          <Label className="check small build-tabs-toggle font-normal" title="Show sections as tabs instead of stacked collapsible sections">
            <Checkbox checked={sectionsAsTabs === true} onCheckedChange={(checked) => onTabsChange(checked === true)} />
            <span>Show sections as tabs</span>
          </Label>
        )}
      </div>
      {shown &&
        createPortal(
          <Card className="gap-0 border-border bg-popover p-0 text-popover-foreground shadow-xl shadow-black/40" style={place ? { position: "fixed", zIndex: 1300, ...place } : { visibility: "hidden", position: "fixed" }}>
            <ul id={listId} ref={listEl} className="add-block-list m-0 list-none p-1" aria-label="Blocks">
              {list.map((b, i) => (
                <li key={b.type}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={cn(
                      "h-auto w-full flex-col items-start gap-0.5 rounded-md px-2.5 py-1.5 text-left font-normal transition-colors duration-75",
                      i === active && "on bg-accent text-accent-foreground",
                    )}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(b.type)}
                  >
                    <span className="add-block-name">{b.label}</span>
                    <span className="muted small text-muted-foreground">{b.hint}</span>
                  </Button>
                </li>
              ))}
              {list.length === 0 && <li className="muted small add-block-none">No block called “{text.replace(/^\//, "")}”.</li>}
            </ul>
          </Card>,
          document.body,
        )}
    </div>
  );
}
