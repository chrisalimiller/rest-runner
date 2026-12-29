import { DEFAULT_BATCH_OPTIONS, type BatchOptions } from "../batch";
import { cleanCaptureRules } from "../capture";
import { allOrNothing, openDatabase, result } from "../idb";
import { isPlainObject } from "../storage";
import { cellFrom, CHUNK_ROWS, WITHHELD, type Chunk, type RowId, type SavedCell, type Sheet, type SheetColumn, type SheetHead, type SheetRow } from "./sheet";
import { rowsIn, withholder } from "./sheetSecrets";

/** The database of the sheets. Everything that changes together is written in one transaction, so there is never half a sheet. */

export const SHEETS_DB = "rest-runner-sheets";
export const HEADS = "heads";
export const CHUNKS = "chunks";

interface RowChunk {
  requestId: string;
  chunk: number;
  rows: readonly SheetRow[];
}

export const openSheets = (onClosed: () => void): Promise<IDBDatabase> =>
  openDatabase(
    indexedDB,
    SHEETS_DB,
    1,
    (db) => {
      db.createObjectStore(HEADS, { keyPath: "requestId" });
      db.createObjectStore(CHUNKS, { keyPath: ["requestId", "chunk"] });
    },
    onClosed,
    undefined,
    "the saved rows",
  );

/** An array sorts after every number, so this is every chunk of the request. */
const chunksOf = (requestId: string) => IDBKeyRange.bound([requestId], [requestId, []]);

export function cleanOptions(x: unknown): BatchOptions {
  const o = isPlainObject(x) ? x : {};
  const number = (v: unknown, least: number, otherwise: number) => (typeof v === "number" && Number.isFinite(v) && v >= least ? v : otherwise);
  const flag = (v: unknown, otherwise: boolean) => (typeof v === "boolean" ? v : otherwise);
  const d = DEFAULT_BATCH_OPTIONS;
  return { concurrency: number(o.concurrency, 1, d.concurrency), delayMs: number(o.delayMs, 0, d.delayMs), stopOnFailure: flag(o.stopOnFailure, d.stopOnFailure), httpErrorsFail: flag(o.httpErrorsFail, d.httpErrorsFail) };
}

export const cleanCell = (x: unknown): SavedCell => (typeof x === "string" ? cellFrom(x) : isPlainObject(x) && x.withheld === true ? WITHHELD : "");

export function cleanColumns(x: unknown): SheetColumn[] {
  return (Array.isArray(x) ? x : []).map((c, i) => ({ name: typeof c?.name === "string" ? c.name : `column${i + 1}`, saved: c?.saved !== false }));
}

function cleanHead(x: unknown): SheetHead | null {
  if (!isPlainObject(x) || typeof x.requestId !== "string" || !Array.isArray(x.order)) return null;
  const { source } = x;
  const order = x.order.filter((id): id is RowId => Number.isSafeInteger(id) && id > 0);
  return {
    requestId: x.requestId,
    ...(typeof x.sheetId === "string" && x.sheetId !== "" ? { sheetId: x.sheetId } : {}),
    source: isPlainObject(source) && typeof source.fileName === "string" && typeof source.csvId === "string" ? { fileName: source.fileName, csvId: source.csvId } : null,
    columns: cleanColumns(x.columns),
    captures: cleanCaptureRules(x.captures),
    options: cleanOptions(x.options),
    order,
    nextId: order.reduce((most, id) => Math.max(most, id + 1), Number.isSafeInteger(x.nextId) ? (x.nextId as number) : 1),
  };
}

export async function readHeads(db: IDBDatabase): Promise<SheetHead[]> {
  const stored = await result(db.transaction(HEADS).objectStore(HEADS).getAll() as IDBRequest<unknown[]>);
  return stored.map(cleanHead).filter((h) => h !== null);
}

/** How many chunks are read at once, so that the window can draw in between. */
const READ_CHUNKS = 8;

/** Reads a sheet in one transaction, so what it returns was all there at one moment. */
export async function readSheet(db: IDBDatabase, requestId: string): Promise<Sheet | null> {
  const tx = db.transaction([HEADS, CHUNKS]);
  const head = cleanHead(await result(tx.objectStore(HEADS).get(requestId)));
  if (!head) return null;
  const chunks = new Map<number, Chunk>();
  const found = new Set<RowId>();
  for (let after: IDBValidKey = [requestId]; ; ) {
    const page: RowChunk[] = await result(tx.objectStore(CHUNKS).getAll(IDBKeyRange.bound(after, [requestId, []], true), READ_CHUNKS) as IDBRequest<RowChunk[]>);
    for (const { chunk, rows } of page) {
      const places: (SheetRow | undefined)[] = [];
      for (const row of rows) {
        places[row.id % CHUNK_ROWS] = { id: row.id, cells: row.cells.map(cleanCell) };
        found.add(row.id);
      }
      chunks.set(chunk, places);
    }
    if (page.length < READ_CHUNKS) break;
    after = [requestId, page[page.length - 1].chunk];
  }
  return { ...head, order: head.order.filter((id) => found.has(id)), chunks };
}

function headOf({ chunks: _chunks, ...head }: Sheet): SheetHead {
  return head;
}

const HEAD_FIELDS = ["sheetId", "source", "columns", "captures", "options", "order", "nextId"] as const satisfies (keyof SheetHead)[];

/** The only writer of rows. `before`: what the database holds now, or null to write all of it. */
export async function saveSheet(db: IDBDatabase, before: Sheet | null, sheet: Sheet): Promise<void> {
  const { requestId, columns } = sheet;
  const hide = withholder();
  // Which values are left out goes by column, so a change of that writes every row again.
  const whole = !before || columns.some((c, i) => c.saved !== before.columns[i]?.saved);
  const tx = db.transaction([HEADS, CHUNKS], "readwrite");
  await allOrNothing(tx, async () => {
    const heads = tx.objectStore(HEADS);
    const chunks = tx.objectStore(CHUNKS);
    if (!before) await result(chunks.delete(chunksOf(requestId)));
    for (const at of before?.chunks.keys() ?? []) if (!sheet.chunks.has(at)) await result(chunks.delete([requestId, at]));
    // One after another: each is copied for the database at once, and the window can draw in between.
    for (const [at, chunk] of sheet.chunks) {
      if (whole || before?.chunks.get(at) !== chunk) await result(chunks.put({ requestId, chunk: at, rows: hide.rows(rowsIn(chunk), columns) } satisfies RowChunk));
    }
    if (!before || HEAD_FIELDS.some((f) => before?.[f] !== sheet[f])) await result(heads.put(hide.head(headOf(sheet))));
  });
}

export async function deleteSheets(db: IDBDatabase, requestIds: readonly string[]): Promise<void> {
  if (requestIds.length === 0) return;
  const tx = db.transaction([HEADS, CHUNKS], "readwrite");
  await allOrNothing(tx, async () => {
    for (const id of requestIds) {
      await result(tx.objectStore(CHUNKS).delete(chunksOf(id)));
      await result(tx.objectStore(HEADS).delete(id));
    }
  });
}

/** Deletes a request's sheet only when the stored head still belongs to `sheetId` (including `undefined` for legacy sheets). */
export async function deleteSheetIfMatches(db: IDBDatabase, requestId: string, sheetId: string | undefined): Promise<boolean> {
  const tx = db.transaction([HEADS, CHUNKS], "readwrite");
  let deleted = false;
  await allOrNothing(tx, async () => {
    const head = cleanHead(await result(tx.objectStore(HEADS).get(requestId)));
    if (!head || head.sheetId !== sheetId) return;
    await result(tx.objectStore(CHUNKS).delete(chunksOf(requestId)));
    await result(tx.objectStore(HEADS).delete(requestId));
    deleted = true;
  });
  return deleted;
}

/** Takes the secrets known now out of a stored sheet, one chunk in each transaction. Safe to stop anywhere and start again. */
export async function withholdStored(db: IDBDatabase, requestId: string): Promise<void> {
  const hide = withholder();
  const keys = await result(db.transaction(CHUNKS).objectStore(CHUNKS).getAllKeys(chunksOf(requestId)));
  for (const key of keys) {
    const tx = db.transaction([HEADS, CHUNKS], "readwrite");
    await allOrNothing(tx, async () => {
      const store = tx.objectStore(CHUNKS);
      // Read with each chunk: an edit in between can have moved the columns, or saved one that was not.
      const columns = cleanHead(await result(tx.objectStore(HEADS).get(requestId)))?.columns;
      const chunk = await result(store.get(key) as IDBRequest<RowChunk | undefined>);
      if (!chunk || !columns) return;
      const rows = hide.rows(chunk.rows, columns);
      if (rows !== chunk.rows) await result(store.put({ ...chunk, rows }));
    });
  }
  const tx = db.transaction(HEADS, "readwrite");
  await allOrNothing(tx, async () => {
    const head = cleanHead(await result(tx.objectStore(HEADS).get(requestId)));
    const masked = head && hide.head(head);
    if (masked !== head) await result(tx.objectStore(HEADS).put(masked));
  });
}
