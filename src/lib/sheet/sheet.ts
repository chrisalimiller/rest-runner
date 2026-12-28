import type { BatchOptions } from "../batch";
import type { CaptureRule } from "../capture";
import { SECRET_MASK } from "../secrets";
import { isSecretKey } from "../redactStorage";

/**
 * The rows of a request, and every edit of them as a pure function. An edit returns the same sheet when it changes
 * nothing, and otherwise one in which only the changed rows are new objects, so a row can render alone.
 */

/** Given once within a sheet: a deleted row's id is not used again. */
export type RowId = number & { readonly __row: unique symbol };

export interface SheetColumn {
  name: string;
  /** False: values stay in memory for this session and are never written. */
  saved: boolean;
}

/** Withheld: the value was not stored, and has to be typed again before its row can be sent. */
export type SavedCell = string | { withheld: true };

/** Cells by column. A row can be shorter than the columns: the rest is empty. */
export interface SheetRow {
  readonly id: RowId;
  readonly cells: readonly SavedCell[];
}

export interface SheetHead {
  requestId: string;
  /** Identifies one sheet instance; missing on heads created before this field existed. */
  sheetId?: string;
  source: { fileName: string; csvId: string } | null;
  columns: readonly SheetColumn[];
  captures: readonly CaptureRule[];
  options: BatchOptions;
  order: readonly RowId[];
  nextId: number;
}

export const CHUNK_ROWS = 500;

/** The rows with ids from `chunk * CHUNK_ROWS`, each at its place. Storage writes the chunks that are new objects. */
export type Chunk = readonly (SheetRow | undefined)[];

export interface Sheet extends SheetHead {
  chunks: ReadonlyMap<number, Chunk>;
}

/** Rows as they come from a file or another sheet. */
export interface RowTable {
  columns: readonly string[];
  rows: readonly (readonly SavedCell[])[];
  source: SheetHead["source"];
}

export const WITHHELD: SavedCell = Object.freeze({ withheld: true });

/** Above this the sheet opens with a note: it is made to be smooth up to here. */
export const SMOOTH_ROWS = 10_000;
export const MAX_ROWS = 100_000;
export const MAX_BYTES = 50 * 1024 * 1024;

export const tooManyRows = (count: number): string => `That makes ${count.toLocaleString("en-US")} rows. A sheet holds up to ${MAX_ROWS.toLocaleString("en-US")}.`;

export function sizeNote(rows: number): string | null {
  return rows > SMOOTH_ROWS ? `${rows.toLocaleString("en-US")} rows. Sheets are made for up to ${SMOOTH_ROWS.toLocaleString("en-US")}, so this one can be slow.` : null;
}

export function emptySheet(requestId: string, options: BatchOptions, captures: readonly CaptureRule[] = []): Sheet {
  return { requestId, source: null, columns: [], captures, options, order: [], nextId: 1, chunks: new Map() };
}

/** A cleared sheet keeps its head, so that its row ids are not given out again, but it is no sheet any more. */
export const hasRows = (head: Pick<SheetHead, "columns" | "order">): boolean => head.columns.length > 0 || head.order.length > 0;

const chunkOf = (id: number) => Math.floor(id / CHUNK_ROWS);

export const rowOf = (sheet: Sheet, id: RowId): SheetRow | undefined => sheet.chunks.get(chunkOf(id))?.[id % CHUNK_ROWS];

export function rowsOf(sheet: Sheet): SheetRow[] {
  return sheet.order.map((id) => rowOf(sheet, id)!);
}

export const cellOf = (row: SheetRow, column: number): SavedCell => row.cells[column] ?? "";

/** A withheld value has no text. Ask for it with `rowsToSend` before a row is sent. */
export const textOf = (cell: SavedCell): string => (typeof cell === "string" ? cell : "");

/** Text that came from outside. A mask in it stands for a value that is not there, and must never be sent. */
export const cellFrom = (value: SavedCell): SavedCell => (typeof value === "string" && !value.includes(SECRET_MASK) ? value : WITHHELD);

/** `put` replaces or adds rows, `gone` takes rows out. Each chunk that changes is copied once. */
function changeRows(chunks: Sheet["chunks"], put: Iterable<SheetRow>, gone: Iterable<RowId> = []): Sheet["chunks"] {
  const next = new Map(chunks);
  const copies = new Map<number, (SheetRow | undefined)[]>();
  const copyOf = (id: RowId) => {
    const at = chunkOf(id);
    let copy = copies.get(at);
    if (!copy) {
      copy = [...(chunks.get(at) ?? [])];
      copies.set(at, copy);
      next.set(at, copy);
    }
    return copy;
  };
  for (const row of put) copyOf(row.id)[row.id % CHUNK_ROWS] = row;
  for (const id of gone) copyOf(id)[id % CHUNK_ROWS] = undefined;
  for (const [at, copy] of copies) if (!copy.some(Boolean)) next.delete(at);
  return next;
}

function mapCells(sheet: Sheet, change: (cells: readonly SavedCell[]) => readonly SavedCell[]): Sheet["chunks"] {
  const changed: SheetRow[] = [];
  for (const row of rowsOf(sheet)) {
    const cells = change(row.cells);
    if (cells !== row.cells) changed.push({ id: row.id, cells });
  }
  return changed.length ? changeRows(sheet.chunks, changed) : sheet.chunks;
}

function withCell(cells: readonly SavedCell[], column: number, value: SavedCell): readonly SavedCell[] {
  if ((cells[column] ?? "") === value) return cells;
  const next = [...cells];
  while (next.length < column) next.push("");
  next[column] = value;
  return next;
}

export function setCell(sheet: Sheet, id: RowId, column: number, value: string): Sheet {
  const row = rowOf(sheet, id);
  if (!row || !sheet.columns[column]) return sheet;
  const cells = withCell(row.cells, column, cellFrom(value));
  return cells === row.cells ? sheet : { ...sheet, chunks: changeRows(sheet.chunks, [{ id, cells }]) };
}

function spliced<T>(list: readonly T[], at: number, items: readonly T[], instead = 0): T[] {
  return list.slice(0, at).concat(items, list.slice(at + instead));
}

/** Adds rows before `before`, or at the end. */
export function addRows(sheet: Sheet, rows: readonly (readonly SavedCell[])[], before: RowId | null = null): Sheet {
  if (rows.length === 0) return sheet;
  const added = rows.map((cells, i): SheetRow => ({ id: (sheet.nextId + i) as RowId, cells: cells.slice(0, sheet.columns.length).map(cellFrom) }));
  const at = before === null ? -1 : sheet.order.indexOf(before);
  const ids = added.map((r) => r.id);
  return {
    ...sheet,
    nextId: sheet.nextId + rows.length,
    order: at < 0 ? sheet.order.concat(ids) : spliced(sheet.order, at, ids),
    chunks: changeRows(sheet.chunks, added),
  };
}

export function deleteRows(sheet: Sheet, ids: Iterable<RowId>): Sheet {
  const gone = new Set([...ids].filter((id) => rowOf(sheet, id)));
  if (gone.size === 0) return sheet;
  return { ...sheet, order: sheet.order.filter((id) => !gone.has(id)), chunks: changeRows(sheet.chunks, [], gone) };
}

/** Moves rows before `before`, or to the end, in the order they have now. */
export function moveRows(sheet: Sheet, ids: Iterable<RowId>, before: RowId | null): Sheet {
  const moving = new Set(ids);
  const moved = sheet.order.filter((id) => moving.has(id));
  // Dropped on one of the rows that move: they go before the next one that stays.
  const from = before === null ? -1 : sheet.order.indexOf(before);
  const next = from < 0 ? undefined : sheet.order.slice(from).find((id) => !moving.has(id));
  const rest = sheet.order.filter((id) => !moving.has(id));
  const order = spliced(rest, next === undefined ? rest.length : rest.indexOf(next), moved);
  return order.every((id, i) => id === sheet.order[i]) ? sheet : { ...sheet, order };
}

/** The name, or with a number when it is taken: a repeated CSV header gets the same one. An empty one is named by its place. */
function freeColumn(name: string, at: number, taken: ReadonlySet<string>): string {
  const base = name.trim() || `column${at + 1}`;
  let free = base;
  for (let n = 2; taken.has(free); n++) free = `${base}_${n}`;
  return free;
}

function newColumns(before: readonly SheetColumn[], names: readonly string[]): SheetColumn[] {
  const taken = new Set(before.map((c) => c.name));
  return names.map((raw, i) => {
    const name = freeColumn(raw, before.length + i, taken);
    taken.add(name);
    return { name, saved: !isSecretKey(name) };
  });
}

/** Adds a column before place `at`, or at the end. At the end no row changes. */
export function addColumn(sheet: Sheet, name = "", at = sheet.columns.length): Sheet {
  const columns = spliced(sheet.columns, at, newColumns(sheet.columns, [name]));
  return { ...sheet, columns, chunks: mapCells(sheet, (cells) => (cells.length > at ? spliced(cells, at, [""]) : cells)) };
}

/** Columns for the first row that is typed. Those that are there already stay. */
export function withColumns(sheet: Sheet, names: readonly string[]): Sheet {
  const missing = names.filter((name) => !sheet.columns.some((c) => c.name === name));
  return missing.length ? { ...sheet, columns: [...sheet.columns, ...newColumns(sheet.columns, missing)] } : sheet;
}

/** Why a column cannot have this name, or null. */
export function columnNameProblem(sheet: Sheet, column: number, name: string, shown = name.trim()): string | null {
  const wanted = name.trim();
  if (wanted === "") return "Give the column a name.";
  return sheet.columns.some((c, i) => i !== column && c.name === wanted) ? `There is already a column "${shown}".` : null;
}

/** Changes nothing when `columnNameProblem` has a reason. A column that gets the name of a credential is no longer saved. */
export function renameColumn(sheet: Sheet, column: number, name: string): Sheet {
  const old = sheet.columns[column];
  const next = name.trim();
  if (!old || old.name === next || columnNameProblem(sheet, column, name)) return sheet;
  return { ...sheet, columns: spliced(sheet.columns, column, [{ name: next, saved: old.saved && !isSecretKey(next) }], 1) };
}

export function setColumnSaved(sheet: Sheet, column: number, saved: boolean): Sheet {
  const old = sheet.columns[column];
  return !old || old.saved === saved ? sheet : { ...sheet, columns: spliced(sheet.columns, column, [{ ...old, saved }], 1) };
}

export function deleteColumn(sheet: Sheet, column: number): Sheet {
  if (!sheet.columns[column]) return sheet;
  return { ...sheet, columns: spliced(sheet.columns, column, [], 1), chunks: mapCells(sheet, (cells) => (cells.length > column ? spliced(cells, column, [], 1) : cells)) };
}

export function clearSheet(sheet: Sheet): Sheet {
  return hasRows(sheet) ? { ...sheet, source: null, columns: [], order: [], chunks: new Map() } : sheet;
}

/** The rows of a dropped CSV in place of those here. They are new rows, with new ids. */
export function replaceRows(sheet: Sheet, table: RowTable): Sheet {
  return addRows({ ...sheet, source: table.source, columns: newColumns([], table.columns), order: [], chunks: new Map() }, table.rows);
}

/** Adds the rows of a dropped CSV below. Its columns go to those with the same name, and the others are added. */
export function appendTable(sheet: Sheet, table: RowTable): Sheet {
  if (!hasRows(sheet)) return replaceRows(sheet, table);
  const here = new Map(sheet.columns.map((c, i) => [c.name, i]));
  const used = new Set<number>();
  const fresh: string[] = [];
  const places: number[] = [];
  for (const name of table.columns) {
    const existing = here.get(name);
    if (existing !== undefined && !used.has(existing)) {
      used.add(existing);
      places.push(existing);
    } else {
      places.push(sheet.columns.length + fresh.length);
      fresh.push(name);
    }
  }
  const columns = [...sheet.columns, ...newColumns(sheet.columns, fresh)];
  const rows = table.rows.map((cells) => {
    const out: SavedCell[] = Array.from({ length: columns.length }, () => "");
    places.forEach((to, from) => (out[to] = cells[from] ?? ""));
    return out;
  });
  return addRows(fresh.length ? { ...sheet, columns } : sheet, rows);
}

/** A cell as a spreadsheet copies it: in quotes when it holds a line break, tab or quote. Quotes that do not end at the cell's end are text. */
const QUOTED = /"((?:[^"]|"")*)"(?=\t|\r|\n|$)/y;

/** The cells of text copied from a spreadsheet. */
export function parseBlock(text: string): string[][] {
  const block: string[][] = [];
  let row: string[] = [];
  let at = 0;
  while (at < text.length) {
    QUOTED.lastIndex = at;
    const quoted = text[at] === '"' ? QUOTED.exec(text) : null;
    let end = at;
    if (quoted) end += quoted[0].length;
    else while (end < text.length && text[end] !== "\t" && text[end] !== "\n" && text[end] !== "\r") end++;
    row.push(quoted ? quoted[1].replaceAll('""', '"') : text.slice(at, end));
    at = end + 1;
    if (text[end] === "\t") {
      if (at === text.length) row.push("");
      continue;
    }
    if (text[end] === "\r" && text[at] === "\n") at++;
    block.push(row);
    row = [];
  }
  if (row.length) block.push(row);
  return block;
}

/** True when the first row of a block names its columns: one of them is a value the request asks for. */
export const blockHasHeader = (block: readonly (readonly string[])[], placeholders: readonly string[]): boolean => !!block[0]?.some((name) => placeholders.includes(name.trim()));

export interface PasteAt {
  /** Null: below the last row. */
  row: RowId | null;
  column: number;
  /** The rows as they are shown, when they are filtered or sorted. The block fills these, and what is left goes below all rows. */
  shown?: readonly RowId[];
  /** The first row of the block names the columns it adds. */
  header?: boolean;
}

/** Writes a block over the cells from `at`. Rows and columns that are missing are added. */
export function pasteBlock(sheet: Sheet, at: PasteAt, block: readonly (readonly string[])[]): Sheet {
  const names = at.header ? (block[0] ?? []) : [];
  const rows = at.header ? block.slice(1) : block;
  const width = block.reduce((most, r) => Math.max(most, r.length), 0);
  if (width === 0) return sheet;
  const missing = Math.max(0, at.column + width - sheet.columns.length);
  const columns = missing ? [...sheet.columns, ...newColumns(sheet.columns, Array.from({ length: missing }, (_, i) => names[sheet.columns.length + i - at.column] ?? ""))] : sheet.columns;
  const shown = at.shown ?? sheet.order;
  const from = at.row === null ? -1 : shown.indexOf(at.row);
  const targets = from < 0 ? [] : shown.slice(from, from + rows.length);
  const changed: SheetRow[] = [];
  targets.forEach((id, i) => {
    const row = rowOf(sheet, id);
    if (!row) return;
    const cells = rows[i].reduce<readonly SavedCell[]>((all, value, c) => withCell(all, at.column + c, cellFrom(value)), row.cells);
    if (cells !== row.cells) changed.push({ id, cells });
  });
  const wide: Sheet = missing || changed.length ? { ...sheet, columns, chunks: changed.length ? changeRows(sheet.chunks, changed) : sheet.chunks } : sheet;
  const indent = Array.from({ length: at.column }, () => "");
  return addRows(wide, rows.slice(targets.length).map((cells) => [...indent, ...cells]));
}

/** The same value in every cell of these rows from column `from` to `to`. */
export function fillCells(sheet: Sheet, ids: readonly RowId[], from: number, to: number, value: string): Sheet {
  const cell = cellFrom(value);
  const end = Math.min(to, sheet.columns.length - 1);
  const changed: SheetRow[] = [];
  for (const id of ids) {
    const row = rowOf(sheet, id);
    if (!row) continue;
    let { cells } = row;
    for (let c = from; c <= end; c++) cells = withCell(cells, c, cell);
    if (cells !== row.cells) changed.push({ id, cells });
  }
  return changed.length ? { ...sheet, chunks: changeRows(sheet.chunks, changed) } : sheet;
}

const withheldIn = new WeakMap<Chunk, readonly RowId[]>();

/** The rows with a value that was not stored. Read once for each chunk, so an edit of a large sheet looks at 500 rows. */
export function withheldRows(sheet: Sheet): RowId[] {
  const out: RowId[] = [];
  for (const chunk of sheet.chunks.values()) {
    let ids = withheldIn.get(chunk);
    if (!ids) withheldIn.set(chunk, (ids = chunk.flatMap((row) => (row?.cells.some((c) => typeof c !== "string") ? [row.id] : []))));
    out.push(...ids);
  }
  return out;
}
