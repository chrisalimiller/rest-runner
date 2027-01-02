import { useCallback, useId, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cellDisplay } from "../../lib/capture";
import { drawn, heightOf, makeLayout, PANEL_HEIGHT, shiftOf, topOf, type Layout } from "../../lib/sheet/layout";
import { blockText, HEAD, move, OWN, tab, type Place } from "../../lib/sheet/moves";
import { verdictOf, type RowResult } from "../../lib/sheet/results";
import { addRows, appendTable, blockHasHeader, cellOf, deleteRows, fillCells, moveRows, parseBlock, pasteBlock, rowOf, setCell, textOf, withColumns, type RowId, type Sheet } from "../../lib/sheet/sheet";
import { sheetViews } from "../../lib/sheet/sheetView";
import type { RowSort } from "../../lib/sheet/view";
import { OverflowMenu, type MenuItem } from "../shell/OverflowMenu";
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon } from "../shell/Icons";
import { CellEditor, type Editing, type Leave } from "./CellEditor";
import { NUMBER_WIDTH, STATUS_WIDTH, sticky, TIME_WIDTH, type GridColumn } from "./columns";
import { panelId, SheetRow, statusOf } from "./SheetRow";

/** The names of the columns, your own row, or the line that adds a row. */
type Where = RowId | "head" | "own" | "add";
interface Cell {
  row: Where;
  column: number;
}

export interface GridHandle {
  focus(): void;
  /** Puts the active cell in this column of your own row, or of the line that adds a row. */
  go(row: "own" | "add"): void;
}

interface Props {
  ref: Ref<GridHandle>;
  requestId: string;
  label: string;
  sheet: Sheet;
  columns: readonly GridColumn[];
  /** The first this many columns are values to type. */
  cells: number;
  /** What the request asks for, for the first row and for a pasted line of names. */
  asked: readonly string[];
  /** The rows shown, in their order on screen. */
  ids: readonly RowId[];
  inOrder: boolean;
  results: ReadonlyMap<RowId, RowResult>;
  open: ReadonlySet<RowId>;
  picked: ReadonlySet<RowId>;
  onPicked: (rows: ReadonlySet<RowId>) => void;
  sort: RowSort | null;
  own: { shown: Readonly<Record<string, string>>; emptied: (name: string) => boolean; result: RowResult | null; sending: boolean; open: boolean; panel: () => ReactNode };
  rowHeight: number;
  mask: (text: string) => string;
  panelOf: (id: RowId, number: number) => ReactNode;
  menuOf: (column: GridColumn, at: number, rename: () => void) => MenuItem[];
  edit: (change: (now: Sheet) => Sheet) => boolean;
  onRename: (column: number, name: string) => void;
  onToggle: (row: RowId | "own", open: boolean) => void;
  onEditing: (editing: boolean) => void;
  onUndo: (again: boolean) => void;
  onFile: (file: File) => void;
  onChooseFile: () => void;
  say: (text: string) => void;
}

const COPY_MOST = 200_000;

export function SheetGrid(props: Props) {
  const { ref, requestId, label, sheet, columns, cells, asked, ids, inOrder, results, open, picked, onPicked, sort, own, rowHeight, mask, panelOf, menuOf, edit, onRename, onToggle, onEditing, onUndo, onFile, onChooseFile, say } = props;
  const gridId = useId();
  const box = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<Cell>({ row: ids[0] ?? "add", column: 0 });
  /** The other end of the selected cells. */
  const [anchor, setAnchor] = useState<Cell | null>(null);
  const [editing, setEditingState] = useState<Editing | null>(null);
  const [size, setSize] = useState({ width: 900, height: 500 });
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  /** Where a row of typing began: Enter goes back to that column. */
  const typedFrom = useRef<number | null>(null);
  const leaving = useRef(false);
  const reveal = useRef(false);
  const toPanel = useRef<RowId | "own" | null>(null);
  const lastPicked = useRef<RowId | null>(null);
  const dragging = useRef(false);

  const layout = useMemo(() => makeLayout(ids, open, rowHeight), [ids, open, rowHeight]);
  const numberOf = useMemo(() => {
    if (ids === sheet.order) return (_: RowId, place: number) => place + 1;
    const places = new Map(sheet.order.map((id, i) => [id, i + 1]));
    return (id: RowId) => places.get(id) ?? 0;
  }, [ids, sheet.order]);

  // ---- The places of cells -------------------------------------------------------
  const last = columns.length - 1;
  const lefts = useMemo(() => {
    let x = NUMBER_WIDTH;
    return columns.map((c) => (x += c.width) - c.width);
  }, [columns]);
  const natural = columns.reduce((sum, c) => sum + c.width, NUMBER_WIDTH);
  const width = Math.max(natural, size.width);
  const firstWidth = cells ? columns[0].width : 0;
  const template = `${NUMBER_WIDTH}px ${columns.map((c, i) => (i === last ? `${c.width + width - natural}px` : `${c.width}px`)).join(" ")}`;

  const placeOf = (row: Where): number => (row === "head" ? HEAD : row === "own" ? OWN : row === "add" ? ids.length : ids.indexOf(row));
  const rowAt = (place: number): Where => (place === HEAD ? "head" : place === OWN ? "own" : (ids[place] ?? "add"));
  /** A row that was deleted or filtered away: the active cell goes to the line that adds one. */
  const found = placeOf(cursor.row);
  const at: Place = { row: found === -1 && cursor.row !== "own" ? ids.length : found, column: Math.min(cursor.column, last) };
  const row = rowAt(at.row);
  const isCell = at.column < cells;
  const end = anchor && typeof anchor.row === "number" && typeof row === "number" ? { row: placeOf(anchor.row), column: Math.min(anchor.column, last) } : null;
  const range = end && end.row >= 0 ? { top: Math.min(at.row, end.row), bottom: Math.max(at.row, end.row), from: Math.min(at.column, end.column), to: Math.max(at.column, end.column) } : null;

  const headHeight = 36;
  const bodyTop = headHeight + rowHeight + (own.open ? PANEL_HEIGHT : 0);
  /** What is in view of the rows, below the names of the columns. */
  const viewOf = (el: { scrollTop: number; clientHeight: number }) => ({ top: el.scrollTop + headHeight - bodyTop, bottom: el.scrollTop + el.clientHeight - bodyTop });
  const [first, stop] = drawn(layout, ...(({ top, bottom }) => [top, bottom] as const)(viewOf(box.current ?? { scrollTop: sheetViews.get(requestId).scroll.top, clientHeight: size.height })));
  const shownRange = useRef([first, stop]);
  shownRange.current = [first, stop];

  const setEditing = (next: Editing | null) => {
    setEditingState(next);
    onEditing(next !== null);
  };
  const focus = () => box.current?.focus({ preventScroll: true });
  const go = (to: Cell, extend = false) => {
    if (extend) setAnchor(anchor ?? { row, column: at.column });
    else setAnchor(null);
    setCursor(to);
    reveal.current = true;
  };
  const goTo = (place: Place | null, extend = false) => place && go({ row: rowAt(place.row), column: place.column }, extend);
  useImperativeHandle(ref, () => ({ focus, go: (to) => (go({ row: to, column: 0 }), focus()) }));

  // ---- Scrolling -------------------------------------------------------------------
  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const { top, bottom } = viewOf(el);
    const [a, b] = drawn(layout, top, bottom);
    if (a !== shownRange.current[0] || b !== shownRange.current[1]) redraw();
  };
  useLayoutEffect(() => {
    const el = box.current!;
    const { scroll } = sheetViews.get(requestId);
    const measure = () => setSize((now) => (now.width === el.clientWidth && now.height === el.clientHeight ? now : { width: el.clientWidth, height: el.clientHeight }));
    measure();
    el.scrollTop = scroll.top;
    el.scrollLeft = scroll.left;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => {
      seen.disconnect();
      sheetViews.set(requestId, { scroll: { top: el.scrollTop, left: el.scrollLeft } });
    };
  }, [requestId]);

  // Rows that open, close, come or go do not move what the person looks at or types in.
  const before = useRef<{ layout: Layout; bodyTop: number }>({ layout, bodyTop });
  useLayoutEffect(() => {
    const el = box.current!;
    const was = before.current;
    before.current = { layout, bodyTop };
    if (was.layout === layout && was.bodyTop === bodyTop) return;
    const top = el.scrollTop + headHeight - was.bodyTop;
    if (was.layout.rowHeight === layout.rowHeight) {
      const inOwn = top < 0 ? 0 : bodyTop - was.bodyTop;
      el.scrollTop += shiftOf(was.layout, layout, top, el.scrollTop + el.clientHeight - was.bodyTop, typeof cursor.row === "number" ? cursor.row : null) + inOwn;
    }
    onScroll();
  });

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !reveal.current) return;
    reveal.current = false;
    if (at.row >= 0) {
      const top = bodyTop + topOf(layout, at.row);
      if (top < el.scrollTop + headHeight) el.scrollTop = top - headHeight;
      else if (top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + rowHeight - el.clientHeight;
    } else el.scrollTop = 0;
    const facts = STATUS_WIDTH + TIME_WIDTH;
    if (at.column === 0 || (at.column >= cells && at.column < cells + 2)) return;
    const left = lefts[at.column];
    const right = at.column === last ? width : left + columns[at.column].width;
    const from = NUMBER_WIDTH + firstWidth + (at.column >= cells ? facts : 0);
    const until = size.width - (at.column < cells ? facts : 0);
    if (left < el.scrollLeft + from) el.scrollLeft = left - from;
    else if (right > el.scrollLeft + until) el.scrollLeft = Math.min(right - until, left - from);
  });
  useLayoutEffect(() => {
    if (toPanel.current === null) return;
    const panel = document.getElementById(panelId(gridId, toPanel.current));
    toPanel.current = null;
    panel?.focus({ preventScroll: true });
    if (panel && box.current) {
      const over = panel.getBoundingClientRect().bottom - box.current.getBoundingClientRect().bottom;
      if (over > 0) box.current.scrollTop += over;
    }
  });

  // ---- Typing ------------------------------------------------------------------------
  const nameAt = (column: number) => columns[column].name;
  const prepared = (now: Sheet) => (now.columns.length ? now : withColumns(now, asked));
  const startEdit = (text?: string) => {
    if (row === "head") {
      if (isCell && sheet.columns.length) setEditing({ text: nameAt(at.column), typed: false });
      return;
    }
    if (!isCell) return;
    const now = row === "own" ? (own.shown[nameAt(at.column)] ?? "") : row === "add" ? "" : textOf(cellOf(rowOf(sheet, row)!, at.column));
    typedFrom.current ??= at.column;
    setEditing(text === undefined ? { text: now, typed: false } : { text, typed: true });
    setAnchor(null);
    reveal.current = true;
  };

  const setOwn = (values: Record<string, string | undefined>) =>
    sheetViews.set(requestId, ({ own: now }) => ({ own: Object.fromEntries(Object.entries({ ...now, ...values }).filter((e): e is [string, string] => e[1] !== undefined)) }));

  const onEdited = (text: string | null, leave: Leave) => {
    setEditing(null);
    let from = at;
    if (text !== null) {
      if (row === "head") onRename(at.column, text);
      else if (row === "own") {
        if (text !== (own.shown[nameAt(at.column)] ?? "")) setOwn({ [nameAt(at.column)]: text });
      } else if (row === "add") {
        if (text !== "") {
          const id = sheet.nextId as RowId;
          const added = edit((now) => addRows(prepared(now), [[...Array.from({ length: at.column }, () => ""), text]]));
          if (added && (leave === "right" || leave === "left" || leave === "stay" || leave === "away")) {
            // The new row takes the place of this line.
            const to = leave === "right" ? Math.min(at.column + 1, cells - 1) : leave === "left" ? Math.max(0, at.column - 1) : at.column;
            setCursor({ row: id, column: to });
            if (leave === "away") return;
            reveal.current = true;
            focus();
            return;
          }
          if (added) from = { ...at, row: at.row + (leave === "up" ? 1 : 0) };
          if (added && leave === "down") {
            setCursor({ row: "add", column: typedFrom.current ?? at.column });
            reveal.current = true;
            focus();
            typedFrom.current = null;
            return;
          }
        }
      } else edit((now) => setCell(now, row, at.column, text));
    }
    if (leave === "away") return;
    focus();
    if (leave === "stay") return;
    if (leave === "right" || leave === "left") return goTo(tab(from, leave === "left", 0, cells - 1, ids.length));
    const column = leave === "down" ? (typedFrom.current ?? at.column) : at.column;
    typedFrom.current = null;
    goTo(move({ row: from.row, column }, leave === "down" ? "ArrowDown" : "ArrowUp", false, { rows: ids.length, columns: columns.length, page: 1 }));
  };
  const onEditedRef = useRef(onEdited);
  onEditedRef.current = onEdited;
  const edited = useCallback((text: string | null, leave: Leave) => onEditedRef.current(text, leave), []);

  // ---- Rows --------------------------------------------------------------------------
  const pickedNow = (): RowId[] => (picked.size ? ids.filter((id) => picked.has(id)) : range ? ids.slice(range.top, range.bottom + 1) : typeof row === "number" ? [row] : []);
  const pickRow = (id: RowId, how: "only" | "toggle" | "extend") => {
    if (how === "extend" && lastPicked.current !== null) {
      const [a, b] = [placeOf(lastPicked.current), placeOf(id)];
      if (a >= 0) return onPicked(new Set([...picked, ...ids.slice(Math.min(a, b), Math.max(a, b) + 1)]));
    }
    lastPicked.current = id;
    if (how === "only") return onPicked(picked.size === 1 && picked.has(id) ? new Set() : new Set([id]));
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    onPicked(next);
  };
  const remove = () => {
    const gone = pickedNow();
    const next = ids.slice(at.row).find((id) => !picked.has(id)) ?? "add";
    if (!edit((now) => deleteRows(now, gone))) return;
    onPicked(new Set());
    go({ row: next, column: at.column });
    say(`Deleted ${gone.length === 1 ? "1 row" : `${gone.length.toLocaleString("en-US")} rows`}. Undo brings them back.`);
  };
  const clearCells = () => {
    if (row === "own") return isCell && setOwn({ [nameAt(at.column)]: undefined });
    if (typeof row !== "number") return;
    const [from, to] = range ? [range.from, range.to] : [at.column, at.column];
    if (from < cells) edit((now) => fillCells(now, range ? ids.slice(range.top, range.bottom + 1) : [row], from, Math.min(to, cells - 1), ""));
  };
  const shiftRows = (down: boolean) => {
    if (!inOrder) return say("Rows can be moved when they are not sorted or filtered.");
    const rows = pickedNow();
    if (!rows.length) return;
    const [a, b] = [placeOf(rows[0]), placeOf(rows[rows.length - 1])];
    if (down ? b >= ids.length - 1 : a <= 0) return;
    edit((now) => moveRows(now, rows, down ? (ids[b + 2] ?? null) : ids[a - 1]));
    reveal.current = true;
  };
  const toggle = (to: RowId | "own", into: boolean) => {
    const isOpen = to === "own" ? own.open : open.has(to);
    if (into) toPanel.current = to;
    if (!into || !isOpen) onToggle(to, !isOpen);
    else redraw();
  };

  // ---- Keys --------------------------------------------------------------------------
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.nativeEvent.isComposing || ["Shift", "Control", "Alt", "Meta", "AltGraph"].includes(e.key)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const altGraph = e.getModifierState("AltGraph");
    const take = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === "Tab") {
      const next = leaving.current ? null : tab(at, e.shiftKey, 0, Math.max(0, cells - 1), ids.length);
      leaving.current = false;
      if (!next) return;
      take();
      typedFrom.current ??= at.column;
      goTo(next);
      return;
    }
    leaving.current = false;
    if (e.key === "Escape") {
      if (picked.size || anchor) {
        take();
        onPicked(new Set());
        setAnchor(null);
      } else {
        leaving.current = true;
        say("Press Tab to leave the rows.");
      }
      return;
    }
    if (e.altKey && !altGraph && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      take();
      return shiftRows(e.key === "ArrowDown");
    }
    const next = e.altKey ? null : move(at, e.key, ctrl, { rows: ids.length, columns: columns.length, page: Math.max(1, Math.floor(size.height / rowHeight) - 3) });
    if (next) {
      take();
      typedFrom.current = null;
      return goTo(next, e.shiftKey && next.row >= 0 && next.row < ids.length && at.row >= 0);
    }
    if (ctrl && !altGraph) {
      const key = e.key.toLowerCase();
      if (key === "a") {
        take();
        onPicked(new Set(ids));
      } else if (key === "z" || key === "y") {
        take();
        onUndo(key === "y" || e.shiftKey);
      }
      return;
    }
    if (e.key === "F2" || e.key === "Enter") {
      take();
      if (e.repeat) return;
      if (row === "head" && e.key === "Enter") box.current?.querySelector<HTMLButtonElement>(`[data-head="${at.column}"] button`)?.click();
      else if (isCell) startEdit();
      else if (row !== "head" && row !== "add") toggle(row, true);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      take();
      if (picked.size) remove();
      else clearCells();
    } else if (e.key === "Insert") {
      take();
      const column = at.column;
      const id = sheet.nextId as RowId;
      if (edit((now) => addRows(prepared(now), [[]], typeof row === "number" ? row : null))) go({ row: id, column });
    } else if (e.key === " " && (e.shiftKey || !isCell)) {
      take();
      if (e.shiftKey) {
        if (typeof row === "number") pickRow(row, "toggle");
      } else if (row !== "head" && row !== "add") toggle(row, false);
    } else if (e.key === "Dead" || (e.key.length === 1 && (!e.altKey || altGraph))) {
      if (!isCell || row === "head") return;
      take();
      startEdit(e.key === "Dead" ? "" : e.key);
    }
  };

  // ---- Copy and paste ---------------------------------------------------------------
  const textAt = (id: RowId, column: number): string => {
    const c = columns[column];
    const result = results.get(id);
    if (c.kind === "cell") return textOf(cellOf(rowOf(sheet, id)!, column));
    if (!result) return "";
    if (c.kind !== "pick") return c.kind === "status" ? result.status : c.kind === "ms" ? String(result.ms) : mask(verdictOf(result));
    const cell = result.cells[c.column.ruleId];
    return cell?.status === "ok" ? mask(cellDisplay(cell).text) : "";
  };
  const onCopy = (e: ClipboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const rows = pickedNow();
    const [from, to] = picked.size ? [0, cells - 1] : range ? [range.from, range.to] : [at.column, at.column];
    if (rows.length * (to - from + 1) > COPY_MOST) return say("That is too much to copy. Use Export.");
    const block = row === "head" ? [[nameAt(at.column)]] : row === "own" ? [[isCell ? (own.shown[nameAt(at.column)] ?? "") : ""]] : rows.map((id) => columns.slice(from, to + 1).map((_, i) => textAt(id, from + i)));
    if (!block.length) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", blockText(block));
    if (e.type === "cut") {
      if (picked.size) edit((now) => fillCells(now, rows, 0, cells - 1, ""));
      else clearCells();
    } else say(block.length * block[0].length === 1 ? "Copied the cell." : `Copied ${block.length.toLocaleString("en-US")} ${block.length === 1 ? "row" : "rows"}.`);
  };
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    const file = [...e.clipboardData.files][0];
    const text = e.clipboardData.getData("text/plain");
    if (file && !text) return onFile(file);
    const block = parseBlock(text);
    if (!block.length) return;
    if (row === "head") return say("Select a row to paste into.");
    const column = isCell ? at.column : 0;
    if (row === "own") return setOwn(Object.fromEntries(block[0].slice(0, cells - column).map((value, i) => [nameAt(column + i), value])));
    if (block.length === 1 && block[0].length === 1 && (range || picked.size > 1)) {
      const [from, to] = picked.size > 1 ? [column, column] : [range!.from, range!.to];
      return void edit((now) => fillCells(now, pickedNow(), from, Math.min(to, cells - 1), block[0][0]));
    }
    const named = blockHasHeader(block, [...asked, ...sheet.columns.map((c) => c.name)]);
    const start = sheet.nextId;
    const done = edit((now) =>
      named && row === "add"
        ? appendTable(now, { columns: block[0], rows: block.slice(1), source: null })
        : pasteBlock(prepared(now), { row: typeof row === "number" ? row : null, column, shown: ids }, block),
    );
    if (!done) return;
    const rows = block.length - (named && row === "add" ? 1 : 0);
    const to = Math.max(...block.map((r) => r.length));
    onPicked(new Set());
    say(`Pasted ${rows.toLocaleString("en-US")} ${rows === 1 ? "row" : "rows"}.`);
    if (typeof row === "number") {
      const until = ids[at.row + rows - 1] ?? ((start + rows - (ids.length - at.row) - 1) as RowId);
      setAnchor(rows * to > 1 ? { row: until, column: column + to - 1 } : null);
    } else go({ row: start as RowId, column });
  };

  // ---- The mouse --------------------------------------------------------------------
  const cellUnder = (e: MouseEvent): Cell | null => {
    const target = e.target as HTMLElement;
    const cell = target.closest<HTMLElement>("[data-col]");
    const line = target.closest<HTMLElement>("[data-row]")?.dataset.row;
    if (!cell || !line) return null;
    return { row: line === "head" || line === "own" || line === "add" ? line : (Number(line) as RowId), column: Number(cell.dataset.col) };
  };
  const onMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (e.button !== 0 || target.closest("button, textarea, .rs-panel, input")) return;
    const line = target.closest<HTMLElement>("[data-row]")?.dataset.row;
    const cell = cellUnder(e);
    if (!line) return;
    // The text of the grid is not selected, its cells are. Giving it the focus ends what is typed in a cell.
    e.preventDefault();
    focus();
    typedFrom.current = null;
    if (cell) {
      if (!e.shiftKey && picked.size) onPicked(new Set());
      const extend = e.shiftKey && typeof cell.row === "number" && typeof row === "number";
      if (extend) setAnchor(anchor ?? { row, column: at.column });
      else setAnchor(null);
      setCursor(cell);
      dragging.current = typeof cell.row === "number";
    } else if (Number(line)) {
      const id = Number(line) as RowId;
      setCursor({ row: id, column: at.column });
      setAnchor(null);
      pickRow(id, e.shiftKey ? "extend" : e.ctrlKey || e.metaKey ? "toggle" : "only");
    } else if (line === "add") go({ row: "add", column: 0 });
  };
  const onMouseOver = (e: MouseEvent<HTMLDivElement>) => {
    if (!dragging.current || !(e.buttons & 1)) return void (dragging.current = false);
    const cell = cellUnder(e);
    if (!cell || typeof cell.row !== "number" || typeof row !== "number" || (cell.row === row && cell.column === at.column)) return;
    setAnchor(anchor ?? { row, column: at.column });
    setCursor(cell);
  };
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest(".rs-panel, textarea")) return;
    const line = target.closest<HTMLElement>("[data-row]")?.dataset.row;
    const cell = cellUnder(e);
    const id = line === "own" ? "own" : (Number(line) as RowId);
    if (target.closest("[data-toggle]")) {
      setCursor({ row: id, column: at.column });
      setAnchor(null);
      toggle(id, false);
      focus();
    } else if (cell && cell.column >= cells && (cell.row === "own" || typeof cell.row === "number") && !e.shiftKey && !anchor && e.detail < 2) toggle(cell.row, false);
  };
  const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    const cell = cellUnder(e);
    if (cell && cell.column < cells && !(e.target as HTMLElement).closest("button, textarea")) startEdit();
  };

  // ---- Drawing ----------------------------------------------------------------------
  const places = Array.from({ length: stop - first }, (_, i) => first + i);
  // The active row stays, wherever the sheet is scrolled to: it has the focus, and may hold what is being typed.
  if (at.row >= 0 && at.row < ids.length && (at.row < first || at.row >= stop)) places.push(at.row);
  const activeOf = (place: number) => (at.row === place ? at.column : -1);
  const cellId = (active: boolean) => (active ? `${gridId}-active` : undefined);
  const panelStyle = { height: PANEL_HEIGHT };
  const onPanelKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    focus();
  };
  const hintId = `${gridId}-hint`;

  return (
    <div
      ref={box}
      className="rs-grid"
      role="grid"
      tabIndex={0}
      aria-label={label}
      aria-describedby={hintId}
      aria-multiselectable
      aria-rowcount={ids.length + 3}
      aria-colcount={columns.length + 1}
      aria-activedescendant={editing ? undefined : `${gridId}-active`}
      style={{ "--rs-row": `${rowHeight}px`, "--rs-head-h": `${headHeight}px`, "--rs-columns": template, "--rs-first": `${NUMBER_WIDTH}px`, "--rs-status": `${NUMBER_WIDTH + firstWidth}px`, "--rs-time": `${NUMBER_WIDTH + firstWidth + STATUS_WIDTH}px`, "--rs-time-width": `${TIME_WIDTH}px` } as React.CSSProperties}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      onCopy={onCopy}
      onCut={onCopy}
      onPaste={onPaste}
      onMouseDown={onMouseDown}
      onMouseOver={onMouseOver}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <span id={hintId} className="visually-hidden">
        Enter or typing edits a cell. On a result, Enter goes into the answer and Space opens or closes it. Shift Space selects the row. Escape and then Tab leaves the rows.
      </span>
      <div className="rs-sizer" role="presentation" style={{ width }}>
        <div role="row" aria-rowindex={1} className="rs-row rs-head" data-row="head">
          <div role="columnheader" aria-colindex={1} className="rs-num">
            <span className="visually-hidden">Row</span>
          </div>
          {columns.map((c, i) => {
            const sorted = sort && (c.kind === "cell" ? sort.column === i : c.kind === "check" ? false : sort.column === c.key);
            const typing = editing && row === "head" && at.column === i;
            const menu = menuOf(c, i, () => {
              requestAnimationFrame(() => {
                if (!box.current) return;
                go({ row: "head", column: i });
                setEditing({ text: c.name, typed: false });
              });
            });
            return (
              <div
                key={c.key}
                id={cellId(activeOf(HEAD) === i)}
                role="columnheader"
                aria-colindex={i + 2}
                aria-sort={sorted ? (sort.down ? "descending" : "ascending") : undefined}
                data-col={i}
                data-head={i}
                className={`rs-cell rs-${c.kind}${sticky(i, cells)}${activeOf(HEAD) === i ? " active" : ""}`}
              >
                {typing ? (
                  <CellEditor editing={editing} label="Name of the column" onDone={edited} />
                ) : (
                  <>
                    <span className={c.kind === "cell" && c.used ? "rs-name ph" : "rs-name"} title={c.kind === "cell" ? (c.used ? c.label : `${c.label}: the request does not ask for this`) : c.kind === "pick" ? c.column.path : undefined}>
                      {c.kind === "cell" && c.used ? `{{${c.label}}}` : c.label}
                    </span>
                    {c.kind === "cell" && !c.saved && (
                      <Badge variant="outline" className="rs-unsaved px-1.5 py-0 text-[10px]" title="The values of this column are not saved. After a restart they have to be typed again.">
                        not saved
                      </Badge>
                    )}
                    {sorted && (sort.down ? <ArrowDownIcon size={11} /> : <ArrowUpIcon size={11} />)}
                    {menu.length > 0 && <OverflowMenu items={menu} label={`Column ${c.label}`} tabIndex={-1} onClosed={focus} triggerClass="rs-menu" trigger={<ChevronDownIcon size={11} />} />}
                  </>
                )}
              </div>
            );
          })}
        </div>

        <div role="row" aria-rowindex={2} className={`rs-row rs-own${own.result?.failed ? " failed" : ""}${own.open ? " open" : ""}${editing && row === "own" ? " editing" : ""}`} data-row="own">
          <div role="rowheader" aria-colindex={1} className="rs-num" aria-label="Your own row">
            <Button type="button" variant="ghost" size="icon-xs" tabIndex={-1} className="rs-toggle size-5 p-0" data-toggle="" aria-expanded={own.open} aria-label={`${own.open ? "Close" : "Open"} your own row`} title="Show what was sent and the answer">
              {own.open ? <ChevronDownIcon size={11} /> : <ChevronRightIcon size={11} />}
            </Button>
          </div>
          {columns.map((c, i) => {
            const active = activeOf(OWN) === i;
            const { result, sending } = own;
            const picked = c.kind === "pick" ? result?.cells[c.column.ruleId] : undefined;
            return (
              <div key={c.key} id={cellId(active)} role="gridcell" aria-colindex={i + 2} data-col={i} className={`rs-cell rs-${c.kind}${sticky(i, cells)}${c.kind === "cell" && c.used ? " used" : ""}${active ? " active" : ""}`}>
                {editing && active ? (
                  <CellEditor editing={editing} label={`${c.label}, your own row`} onDone={edited} />
                ) : c.kind === "cell" ? (
                  own.emptied(c.name) ? <span className="muted" title="Sent empty, not with the value of the environment. Delete brings that back.">empty</span> : mask(own.shown[c.name] ?? "")
                ) : c.kind === "check" ? (
                  sending ? <span className="muted">Sending…</span> : result?.failed ? <span className="rs-failed">{mask(verdictOf(result))}</span> : <span className="muted">Your own row, sent alone with {navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl"} Enter</span>
                ) : !result ? null : c.kind === "status" ? (
                  <span className={`status ${statusOf(result)}`}>{result.status}</span>
                ) : c.kind === "ms" ? (
                  `${result.ms.toLocaleString("en-US")} ms`
                ) : (
                  c.kind === "pick" && picked && <span className={`cap-${cellDisplay(picked).tone}`}>{mask(cellDisplay(picked).text)}</span>
                )}
              </div>
            );
          })}
        </div>
        {own.open && (
          <div className="rs-panel rs-own-panel" style={panelStyle} role="row" onKeyDown={onPanelKey}>
            <div role="gridcell" id={panelId(gridId, "own")} tabIndex={-1} aria-colspan={columns.length + 1} className="rs-panel-cell" style={{ width: size.width }}>
              {own.panel()}
            </div>
          </div>
        )}

        <div role="rowgroup" className="rs-body" style={{ height: heightOf(layout) }}>
          {places.map((place) => {
            const id = ids[place];
            const inRange = range && place >= range.top && place <= range.bottom;
            const active = activeOf(place);
            return (
              <SheetRow
                key={id}
                gridId={gridId}
                sheet={sheet}
                row={rowOf(sheet, id)!}
                number={numberOf(id, place)}
                place={place}
                top={topOf(layout, place)}
                columns={columns}
                cells={cells}
                result={results.get(id)}
                active={active}
                from={inRange ? range.from : -1}
                to={inRange ? range.to : -1}
                picked={picked.has(id)}
                open={open.has(id)}
                editing={active >= 0 ? editing : null}
                onEdited={edited}
                mask={mask}
              />
            );
          })}
          {places
            .filter((place) => open.has(ids[place]))
            .map((place) => {
              const id = ids[place];
              return (
                <div key={`panel ${id}`} className="rs-panel" style={{ ...panelStyle, top: topOf(layout, place) + rowHeight }} role="row" onKeyDown={onPanelKey} onFocus={() => cursor.row !== id && (setCursor({ row: id, column: at.column }), setAnchor(null))}>
                  <div role="gridcell" id={panelId(gridId, id)} tabIndex={-1} aria-colspan={columns.length + 1} className="rs-panel-cell" style={{ width: size.width }}>
                    {panelOf(id, numberOf(id, place))}
                  </div>
                </div>
              );
            })}
        </div>

        <div role="row" aria-rowindex={ids.length + 3} className={`rs-row rs-add${editing && row === "add" ? " editing" : ""}`} data-row="add">
          <div role="rowheader" aria-colindex={1} className="rs-num" aria-label="New row">
            <span aria-hidden>+</span>
          </div>
          {columns.map((c, i) => {
            const active = activeOf(ids.length) === i;
            return (
              <div key={c.key} id={cellId(active)} role="gridcell" aria-colindex={i + 2} aria-label={i < cells ? `New row, ${c.label}` : undefined} data-col={i} className={`rs-cell rs-${c.kind}${active ? " active" : ""}`}>
                {editing && active && <CellEditor editing={editing} label={`${c.label}, new row`} onDone={edited} />}
              </div>
            );
          })}
          <div className="rs-hint" role="presentation">
            <div className="rs-hint-in">
              <span>Type a row, paste from a spreadsheet, or drop a CSV</span>
              <Button type="button" variant="link" size="xs" className="link-btn h-auto p-0" tabIndex={ids.length ? -1 : 0} onClick={onChooseFile}>
                Choose a file…
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
