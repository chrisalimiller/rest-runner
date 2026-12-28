import type { BatchOptions } from "../batch";
import { loadRequestCaptures, type CaptureRule } from "../capture";
import { COLLECTIONS_KEY, listRequests, locate, takeCopySource } from "../collections";
import { isFull } from "../idb";
import { newId } from "../ids";
import { libraryStore } from "../library/libraryStore";
import { knownSecrets, rememberSecrets, TABS_KEY } from "../redactStorage";
import { hydrationEpoch, isHydrated, keychainAnswered, secretChanges, subscribe as onSecrets } from "../secretStore";
import { isPlainObject, load, readText, save } from "../storage";
import { clearResults } from "./results";
import { emptySheet, hasRows, MAX_ROWS, tooManyRows, type Sheet, type SheetColumn, type SheetHead } from "./sheet";
import { cleanOptions, deleteSheetIfMatches, deleteSheets, openSheets, readHeads, readSheet, saveSheet, withholdStored } from "./sheetDb";

/**
 * The rows of every request that has some: the one owner of them, in memory and in storage. An edit shows at once and is
 * written right after it. Only one copy of the app runs, so nothing here guards against another writer.
 *
 * Rows stay as long as their request is in the library or in a tab, and for 30 days after that, as runs do. So Undo of a delete,
 * and a request that comes back some other way, find the rows still there.
 */

export type SheetState =
  /** The request has no rows. */
  | { at: "none" }
  /** It opens as a sheet. `open` reads the rows. While nobody knows how many there are, `rows` is 0. */
  | { at: "stored"; rows: number }
  | { at: "reading"; rows: number }
  | { at: "failed"; reason: string }
  | { at: "open"; sheet: Sheet; canUndo: boolean; canRedo: boolean; /** Why the last changes are only on screen. */ saveError?: string };

interface Opened {
  sheet: Sheet;
  /** What the database holds, or null when that is not known. */
  stored: Sheet | null;
  past: readonly Sheet[];
  future: readonly Sheet[];
  writing: Promise<void> | null;
  /** `saveAgain` was asked for during a write, which may still be refused. */
  again?: boolean;
  saveError?: string;
}

/** How many edits Undo goes back. */
const UNDO_STEPS = 100;
const SECRETS_SETTLE_MS = 10_000;
/** Bound startup before first render, matching the keychain timeout. */
const START_TIMEOUT_MS = 3_000;
/** Set while stored rows may hold a secret that was added since they were written. */
export const TO_WITHHOLD_KEY = "rest-runner.sheets-to-withhold";
/** Since when the request of stored rows is missing. */
const GONE_KEY = "rest-runner.sheets-gone";
const KEEP_GONE_MS = 30 * 24 * 60 * 60_000;
const OPTIONS_KEY = "rest-runner.batch-options";

const TOO_SLOW = "they did not open in time. If another REST Runner window is open, close it. They appear here as soon as they are read.";
const NOT_READ = "The saved rows are still being read. Try again in a moment.";
const NONE: SheetState = { at: "none" };
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const saveProblem = (e: unknown) => `The last changes to these rows are only on screen: ${isFull(e) ? "there is no room left on this computer." : messageOf(e)}`;

let dbPromise: Promise<IDBDatabase> | null = null;
let starting: Promise<void> | null = null;
let startGen = 0;
let secretsAtStart: number | null = null;
/** The heads were read, so a request that is not among them has no rows. */
let ready = false;
/** The app is on screen without them: until they are here nobody can tell which requests have rows. */
let late = false;
let startProblem = "";
const heads = new Map<string, SheetHead>();
/** Rows whose request was missing at the start. They wait here in case it comes back. */
const away = new Map<string, SheetHead>();
const opened = new Map<string, Opened>();
const reading = new Map<string, Promise<Sheet | null>>();
const failed = new Map<string, string>();
const states = new Map<string, SheetState>();
const listeners = new Set<() => void>();
let stops: (() => void)[] = [];
/** Also in memory: storage may have no room for the note. */
let toWithhold = false;

function markToWithhold(): void {
  if (!toWithhold) save(TO_WITHHOLD_KEY, true);
  toWithhold = true;
}

function database(): Promise<IDBDatabase> {
  if (!dbPromise) {
    const opening = openSheets(() => (dbPromise = null));
    dbPromise = opening;
    opening.catch(() => dbPromise === opening && (dbPromise = null));
  }
  return dbPromise;
}

function changed(requestId: string): void {
  states.delete(requestId);
  for (const listener of [...listeners]) listener();
}

/** A request that came back takes its rows with it. */
function claim(id: string): void {
  const head = away.get(id);
  if (!head) return;
  away.delete(id);
  heads.set(id, head);
}

/** Why it is not known which requests have rows, or null when it is. */
export const rowsUnknown = (): string | null => (!ready && startProblem ? `The saved rows could not be read: ${startProblem}` : null);

function stateOf(id: string): SheetState {
  claim(id);
  const o = opened.get(id);
  if (o) return hasRows(o.sheet) || o.past.length || o.future.length ? { at: "open", sheet: o.sheet, canUndo: o.past.length > 0, canRedo: o.future.length > 0, ...(o.saveError ? { saveError: o.saveError } : {}) } : NONE;
  const unknown = rowsUnknown();
  if (unknown && reading.has(id)) return { at: "reading", rows: 0 };
  if (unknown) return { at: "failed", reason: unknown };
  const head = heads.get(id);
  if (!head || !hasRows(head)) return NONE;
  if (reading.has(id)) return { at: "reading", rows: head.order.length };
  const reason = failed.get(id);
  return reason ? { at: "failed", reason } : { at: "stored", rows: head.order.length };
}

/** What to show for a request. The same object until it changes. */
export function sheetState(requestId: string): SheetState {
  let state = states.get(requestId);
  if (!state) states.set(requestId, (state = stateOf(requestId)));
  return state;
}

/** Known without waiting, once `startSheets` is done. */
export function isSheet(requestId: string): boolean {
  const head = opened.get(requestId)?.sheet ?? heads.get(requestId);
  return !!head && hasRows(head);
}

/** True when `startSheets` is ready and the request currently has a sheet with rows belonging to `sheetId`. */
export function hasMatchingSheet(requestId: string, sheetId: string | undefined): boolean {
  if (!ready) return false;
  const head = opened.get(requestId)?.sheet ?? heads.get(requestId);
  return !!head && hasRows(head) && head.sheetId === sheetId;
}

/**
 * True when the request's live sheet matches `sheetId`. Before `startSheets` has run, only an
 * explicit sheet mismatch can be rejected; once ready, a removed or replaced sheet returns false.
 */
export function matchesLiveSheet(requestId: string, sheetId: string | undefined): boolean {
  const head = opened.get(requestId)?.sheet ?? heads.get(requestId);
  if (head) return hasRows(head) && head.sheetId === sheetId;
  return !ready;
}

/** How many rows these requests have. None while that is not known. */
export function rowsAmong(requestIds: Iterable<string>): number {
  let rows = 0;
  if (rowsUnknown()) return rows;
  for (const id of requestIds) rows += (opened.get(id)?.sheet ?? heads.get(id))?.order.length ?? 0;
  return rows;
}

/** The columns of its rows, also while those are not read yet. The same list until a column changes. */
export function columnsOf(requestId: string): readonly SheetColumn[] | undefined {
  const head = opened.get(requestId)?.sheet ?? heads.get(requestId);
  return head && hasRows(head) ? head.columns : undefined;
}

export function subscribeSheets(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function write(id: string, o: Opened): void {
  o.writing ??= (async () => {
    // The rest of what happens in this moment goes along.
    await Promise.resolve();
    while (o.sheet !== o.stored && opened.get(id) === o) {
      const { sheet } = o;
      o.again = false;
      try {
        await keychainAnswered();
        const db = await database();
        // Removed while this waited.
        if (opened.get(id) !== o) return;
        if (!isHydrated()) markToWithhold();
        await saveSheet(db, o.stored, sheet);
        o.stored = sheet;
        if (o.saveError) {
          o.saveError = undefined;
          changed(id);
        }
      } catch (e) {
        o.saveError = saveProblem(e);
        changed(id);
        if (o.sheet === sheet && !o.again) break;
      }
    }
  })().finally(() => {
    o.writing = null;
    // An edit that came with the last answer.
    if (o.sheet !== o.stored && !o.saveError && opened.get(id) === o) write(id, o);
  });
}

/** Tries again to write what storage refused. Every edit does that too. */
export function saveAgain(requestId: string): void {
  const o = opened.get(requestId);
  if (!o) return;
  o.again = true;
  write(requestId, o);
}

/** Resolves when nothing is being written. False when a sheet could not be saved. */
export async function sheetsSaved(ids: Iterable<string> = opened.keys()): Promise<boolean> {
  const all = [...ids].flatMap((id) => opened.get(id) ?? []);
  while (all.some((o) => o.writing)) await Promise.all(all.map((o) => o.writing));
  return all.every((o) => o.sheet === o.stored);
}

/** Leaving the window would lose changes that storage has not accepted yet. */
export function hasUnsavedSheets(): boolean {
  for (const { sheet, stored } of opened.values()) if (sheet !== stored) return true;
  return false;
}

/** Reads the rows of a request, or null when it has none. Rejects when they could not be read. */
export function openSheet(requestId: string): Promise<Sheet | null> {
  const o = opened.get(requestId);
  if (o) return Promise.resolve(o.sheet);
  const going = reading.get(requestId);
  if (going) return going;
  claim(requestId);
  if (ready && !heads.has(requestId)) return Promise.resolve(null);
  return track(requestId, async () => {
    if (!ready) await startSheets();
    if (!ready) throw new Error(startProblem);
    return readSheet(await database(), requestId);
  });
}

function track(id: string, read: () => Promise<Sheet | null>): Promise<Sheet | null> {
  failed.delete(id);
  const promise = read()
    .then((sheet) => {
      if (sheet) opened.set(id, { sheet, stored: sheet, past: [], future: [], writing: null });
      return sheet;
    })
    .catch((e) => {
      failed.set(id, `The rows could not be read: ${messageOf(e)}`);
      throw e;
    })
    .finally(() => {
      reading.delete(id);
      changed(id);
    });
  reading.set(id, promise);
  changed(id);
  return promise;
}

/** The first rows of a request come with the columns and options it used in Batch run. */
const firstSheet = (id: string): Sheet => ({ ...emptySheet(id, cleanOptions(load(OPTIONS_KEY, {}, isPlainObject)), loadRequestCaptures(id)), sheetId: newId() });

/** The rows to change, or why they cannot be. */
function forEdit(id: string): Opened | string {
  const o = opened.get(id);
  if (o) return o;
  if (!ready) return rowsUnknown() ?? NOT_READ;
  claim(id);
  const head = heads.get(id);
  if (head) {
    if (hasRows(head)) return NOT_READ;
    const sheet: Sheet = { ...head, chunks: new Map() };
    return { sheet, stored: sheet, past: [], future: [], writing: null };
  }
  if (locate(libraryStore.get().collections, id)?.kind === "example") return "An example has no rows of its own. Add them to its request.";
  return { sheet: firstSheet(id), stored: null, past: [], future: [], writing: null };
}

function put(id: string, o: Opened, next: Partial<Opened>): void {
  Object.assign(o, next);
  opened.set(id, o);
  heads.delete(id);
  changed(id);
  write(id, o);
}

/**
 * The only way to change rows. `change` is one of the edits in sheet.ts, and gets the rows as they are now. The first rows
 * make the request a sheet. Returns why nothing was changed, or null.
 */
export function editSheet(requestId: string, change: (now: Sheet) => Sheet): string | null {
  const o = forEdit(requestId);
  if (typeof o === "string") return o;
  const sheet = change(o.sheet);
  if (sheet === o.sheet) return null;
  if (sheet.order.length > MAX_ROWS && sheet.order.length > o.sheet.order.length) return tooManyRows(sheet.order.length);
  put(requestId, o, { sheet, past: [...o.past, o.sheet].slice(-UNDO_STEPS), future: [] });
  return null;
}

/** Captures and options are settings of the request, so Undo of a row leaves them alone. */
export function setSheetSettings(requestId: string, settings: { captures?: readonly CaptureRule[]; options?: BatchOptions }): string | null {
  const o = forEdit(requestId);
  if (typeof o === "string") return o;
  // The first rows of the next request start with these.
  if (settings.options) save(OPTIONS_KEY, settings.options);
  put(requestId, o, { sheet: { ...o.sheet, ...settings } });
  return null;
}

/** An earlier state of the rows. Ids given out since then stay used. */
const back = (to: Sheet, now: Sheet): Sheet => ({ ...to, captures: now.captures, options: now.options, nextId: Math.max(to.nextId, now.nextId) });

export function undoSheet(requestId: string): boolean {
  const o = opened.get(requestId);
  const to = o?.past.at(-1);
  if (!o || !to) return false;
  put(requestId, o, { sheet: back(to, o.sheet), past: o.past.slice(0, -1), future: [...o.future, o.sheet] });
  return true;
}

export function redoSheet(requestId: string): boolean {
  const o = opened.get(requestId);
  const to = o?.future.at(-1);
  if (!o || !to) return false;
  put(requestId, o, { sheet: back(to, o.sheet), past: [...o.past, o.sheet], future: o.future.slice(0, -1) });
  return true;
}

/** Gives request `to` a copy of the rows of `from`, also of the values that are only in memory. */
export function copySheet(from: string, to: string): void {
  const copy = (sheet: Sheet): Sheet => ({ ...sheet, requestId: to, sheetId: newId() });
  const o = opened.get(from);
  if (o) return put(to, { sheet: o.sheet, stored: null, past: [], future: [], writing: null }, { sheet: copy(o.sheet) });
  claim(from);
  const head = heads.get(from);
  if (!head) return;
  heads.set(to, { ...head, requestId: to });
  void track(to, () => openSheet(from).then((sheet) => sheet && copy(sheet))).then(
    (sheet) => {
      const made = opened.get(to);
      if (!sheet || !made) return;
      made.stored = null;
      write(to, made);
    },
    () => {},
  );
}

export interface LandedSheets {
  /** The requests that had rows and have none now, or null when that is not known: then any rows are still there. */
  emptied: string[] | null;
  /** False when storage refused some of them. They are on screen all the same. */
  stored: Promise<boolean>;
  /** Takes them out again. A request that had rows gets those back. One the import brought keeps its rows while `exists` says it is still there. */
  undo(exists: (requestId: string) => boolean): void;
}

/**
 * Puts rows from a file with their requests, in place of any they had. The requests in `emptied` lose the rows they have. Rejects,
 * and changes nothing, when those could not be read.
 */
export async function landSheets(files: ReadonlyMap<string, (now: Sheet) => Sheet>, emptied: Iterable<string> = []): Promise<LandedSheets> {
  const changes = new Map(files);
  await startSheets();
  if (!ready && files.size) throw new Error(startProblem);
  for (const id of ready ? emptied : []) {
    const now = files.has(id) ? null : await openSheet(id);
    if (now && hasRows(now)) changes.set(id, (sheet) => ({ ...sheet, source: null, columns: [], order: [], chunks: new Map() }));
  }
  const before = new Map<string, Sheet | null>();
  for (const id of changes.keys()) before.set(id, await openSheet(id));
  const place = (id: string, change: (now: Sheet) => Sheet) => {
    const o = opened.get(id) ?? { sheet: firstSheet(id), stored: null, past: [], future: [], writing: null };
    put(id, o, { sheet: change(o.sheet), past: [], future: [] });
  };
  const created = new Map<string, string | undefined>();
  for (const [id, change] of changes) {
    place(id, change);
    if (!before.get(id)) created.set(id, opened.get(id)?.sheet.sheetId);
  }
  return {
    emptied: ready ? [...changes.keys()].filter((id) => !files.has(id)) : null,
    stored: sheetsSaved(changes.keys()),
    undo(exists) {
      for (const [id, was] of before) {
        if (was) place(id, (now) => ({ ...was, nextId: Math.max(was.nextId, now.nextId) }));
        else if (!exists(id)) void removeSheet(id, created.get(id)).catch(() => {});
      }
    },
  };
}

async function removeSheet(id: string, expectedSheetId?: string): Promise<void> {
  const current = opened.get(id);
  if (current && expectedSheetId !== undefined && current.sheet.sheetId !== expectedSheetId) return;
  const writing = current?.writing;
  const sheetId = expectedSheetId ?? current?.sheet.sheetId ?? heads.get(id)?.sheetId;
  opened.delete(id);
  heads.delete(id);
  clearResults(id);
  changed(id);
  await writing;
  const db = await database();
  // It came back in the meantime, and writes all of itself.
  if (!opened.has(id)) await deleteSheetIfMatches(db, id, sheetId);
}

/**
 * The rows whose request is in neither the library nor a tab: `away`, and `gone` after 30 days. The stored texts are searched as
 * they are, so a part that is damaged, or in a form this version does not know, still counts. When a text is missing none is.
 */
function missing(ids: readonly string[]): { gone: string[]; away: string[] } {
  const texts = [readText(COLLECTIONS_KEY), readText(TABS_KEY)];
  if (!texts.every((t): t is string => !!t)) return { gone: [], away: [] };
  const before = load<Record<string, unknown>>(GONE_KEY, {}, isPlainObject);
  const now = Date.now();
  const since: Record<string, number> = {};
  for (const id of ids) {
    if (texts.some((t) => t.includes(JSON.stringify(id)))) continue;
    const at = before[id];
    since[id] = typeof at === "number" && at <= now ? at : now;
  }
  const gone = Object.keys(since).filter((id) => now - since[id] > KEEP_GONE_MS);
  for (const id of gone) delete since[id];
  save(GONE_KEY, since);
  return { gone, away: Object.keys(since) };
}

/** A duplicate gets a copy of the rows. */
function followLibrary(): () => void {
  let seen: unknown;
  const follow = () => {
    const { collections } = libraryStore.get();
    if (collections === seen) return;
    seen = collections;
    for (const { request } of listRequests(collections)) {
      const from = takeCopySource(request);
      if (from !== undefined && !isSheet(request.id)) copySheet(from, request.id);
    }
  };
  // Copies that were made while the rows were still being read. The library may not be used before the first render.
  if (late) follow();
  return libraryStore.subscribe(follow);
}

let withholding: Promise<void> = Promise.resolve();

/** Takes the secrets known now out of every stored sheet. The rows on screen keep their values for this session. */
export function withholdSecrets(): Promise<void> {
  withholding = withholding.then(async () => {
    if (!isHydrated() || !toWithhold) return;
    const changes = secretChanges();
    if (knownSecrets().length) {
      const db = await database();
      for (const { requestId } of await readHeads(db)) {
        await opened.get(requestId)?.writing;
        await withholdStored(db, requestId);
      }
      // Written again from memory: while a secret was being typed, its first half could have matched more cells.
      for (const [id, o] of opened) {
        while (o.writing) await o.writing;
        o.stored = null;
        write(id, o);
      }
      if (!(await sheetsSaved())) return;
    }
    if (changes !== secretChanges()) return;
    toWithhold = false;
    save(TO_WITHHOLD_KEY, false);
  }).catch(() => {});
  return withholding;
}

function followSecrets(): () => void {
  let changes = secretChanges();
  let epoch = hydrationEpoch();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = onSecrets(() => {
    if (changes === secretChanges() && epoch === hydrationEpoch()) return;
    if (changes !== secretChanges()) markToWithhold();
    changes = secretChanges();
    epoch = hydrationEpoch();
    clearTimeout(timer);
    timer = setTimeout(() => {
      rememberSecrets();
      void withholdSecrets();
    }, SECRETS_SETTLE_MS);
  });
  return () => {
    clearTimeout(timer);
    stop();
  };
}

async function start(gen: number, changes: number): Promise<void> {
  const db = await database();
  const all = await readHeads(db);
  // Another attempt was first, or the app is closed.
  const over = () => ready || gen !== startGen;
  if (over()) return;
  const { gone, away: left } = missing(all.map((h) => h.requestId));
  // Before anything can be written for them. The next start tries again.
  await deleteSheets(db, gone).catch(() => {});
  if (over()) return;
  for (const head of all) if (!gone.includes(head.requestId)) (left.includes(head.requestId) ? away : heads).set(head.requestId, head);
  ready = true;
  startProblem = "";
  failed.clear();
  toWithhold = load<boolean>(TO_WITHHOLD_KEY, false);
  // A secret that was added while nobody followed them.
  if (late && changes !== secretChanges()) markToWithhold();
  stops = [followLibrary(), followSecrets()];
  void withholdSecrets();
}

const allChanged = () => {
  states.clear();
  for (const listener of [...listeners]) listener();
};

/**
 * Reads which requests are sheets. Await it before the first render: it never rejects, and waits no longer than `timeoutMs`. An
 * answer that comes later still counts. A call after that tries again, beside the attempts that go on.
 */
export function startSheets(timeoutMs = START_TIMEOUT_MS): Promise<void> {
  if (ready) return Promise.resolve();
  if (starting) return starting;
  const gen = startGen;
  secretsAtStart ??= secretChanges();
  const waiting = new Promise<void>((resolve) => {
    const done = (problem: string) => {
      clearTimeout(timer);
      if (gen === startGen) {
        if (!ready) {
          startProblem = problem;
          late = true;
        }
        if (starting === waiting) starting = null;
        allChanged();
      }
      resolve();
    };
    const timer = setTimeout(() => done(TOO_SLOW), timeoutMs);
    start(gen, secretsAtStart!).then(
      () => done(startProblem),
      (e) => done(messageOf(e)),
    );
  });
  starting = waiting;
  return waiting;
}

/** For tests: forgets everything in memory, as a closed app does. What is being written goes on by itself. */
export async function closeSheetsForTests(): Promise<void> {
  startGen++;
  for (const stop of stops) stop();
  stops = [];
  const db = dbPromise;
  for (const map of [heads, away, opened, reading, failed, states]) map.clear();
  dbPromise = null;
  starting = null;
  ready = false;
  late = false;
  secretsAtStart = null;
  toWithhold = false;
  startProblem = "";
  withholding = Promise.resolve();
  (await db?.catch(() => null))?.close();
}
