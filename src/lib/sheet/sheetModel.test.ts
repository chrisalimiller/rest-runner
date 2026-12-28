import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { newRequest } from "../defaults";
import { libraryStore } from "../library/libraryStore";
import { forgetSecretsForTests, isSecretKey } from "../redactStorage";
import { configureSecretStore, createFakeBackend, initSecretStore, resetSecretStoreForTests, setBackend, setSecrets } from "../secretStore";
import { SECRET_MASK } from "../secrets";
import type { RunEntry } from "../run";
import { installFakeIndexedDb } from "../tools/fakeIndexedDbHelper";
import { resetResultsForTests, resultsOf, sinkFor } from "./results";
import { addColumn, addRows, appendTable, clearSheet, deleteColumn, deleteRows, moveRows, pasteBlock, renameColumn, replaceRows, rowsOf, setCell, setColumnSaved, type RowId, type Sheet } from "./sheet";
import { rowsToSend } from "./sheetRun";
import { closeSheetsForTests, editSheet, openSheet, redoSheet, saveAgain, sheetsSaved, sheetState, startSheets, undoSheet, withholdSecrets } from "./sheetStore";

/**
 * Made-up edits, Undo, saves, refused writes, crashes and runs, compared with a model that is only lists and copies.
 * By hand, in parts: FROM=1000 SEEDS=5000 npx vitest run src/lib/sheet/sheetModel
 */
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const SEEDS = Number(env.SEEDS ?? 100);
const FROM = Number(env.FROM ?? 1);
const STEPS = 60;

type Cell = string | null;
interface Model {
  columns: { name: string; saved: boolean }[];
  rows: { id: number; cells: Cell[] }[];
  nextId: number;
}

const data = new Map<string, string>();
const copy = <T,>(x: T): T => structuredClone(x);
let refuse = false;
let live: IDBTransaction[] = [];

beforeAll(async () => {
  await installFakeIndexedDb();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
  const put = IDBObjectStore.prototype.put;
  let turn = 0;
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value) {
    // Now and then only after a part was written.
    if (refuse && turn++ % 2) throw new DOMException("full", "QuotaExceededError");
    if (refuse && turn % 2 && this.name === "heads") throw new DOMException("full", "QuotaExceededError");
    return put.call(this, value);
  });
  const transaction = IDBDatabase.prototype.transaction;
  vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (this: IDBDatabase, ...args) {
    const tx = transaction.apply(this, args);
    if (args[1] === "readwrite") live.push(tx);
    return tx;
  });
});
afterAll(() => vi.restoreAllMocks());

function rng(seed: number) {
  let s = seed * 2654435761 || 1;
  return (n: number) => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) % n;
  };
}

const fromText = (text: string): Cell => (text.includes(SECRET_MASK) ? null : text);
const seen = (sheet: Sheet): Model => ({
  columns: sheet.columns.map((c) => ({ ...c })),
  rows: rowsOf(sheet).map((r) => ({ id: r.id, cells: sheet.columns.map((_, i) => (typeof r.cells[i] === "object" ? null : (r.cells[i] ?? ""))) })),
  nextId: sheet.nextId,
});

async function check(seed: number, reached: Record<string, number>): Promise<void> {
  const pick = rng(seed);
  const request = `r${seed}`;
  const secrets = [`first-secret-${seed}`];
  setSecrets("env", { a: secrets[0] });
  let m: Model = { columns: [], rows: [], nextId: 1 };
  let past: Model[] = [];
  let future: Model[] = [];
  /** What storage may hold: the last state that was surely saved, and every one since. */
  let since: Model[] = [copy(m)];
  let results = new Map<number, boolean>();
  const count = (what: string) => (reached[what] = (reached[what] ?? 0) + 1);

  const stored = (x: Model): Model => ({
    ...x,
    rows: x.rows.map((r) => ({ id: r.id, cells: r.cells.map((c, i) => (c !== null && c !== "" && (!x.columns[i].saved || secrets.some((s) => c.includes(s))) ? null : c)) })),
  });
  const text = () => ["", "a", "b,c", '"q"', "line\nbreak", "__proto__", `Bearer ${secrets[pick(secrets.length)]}`, SECRET_MASK, String(pick(100))][pick(9)];
  const block = (h: number, w: number) => Array.from({ length: 1 + pick(h) }, () => Array.from({ length: 1 + pick(w) }, text));
  const free = (name: string, at: number, taken: string[]) => {
    const base = name.trim() || `column${at + 1}`;
    let out = base;
    for (let n = 2; taken.includes(out); n++) out = `${base}_${n}`;
    return out;
  };
  const grow = (x: Model, names: string[]) => {
    for (const n of names) {
      const name = free(n, x.columns.length, x.columns.map((c) => c.name));
      x.columns.push({ name, saved: !isSecretKey(name) });
      for (const r of x.rows) r.cells.push("");
    }
  };
  const newRow = (x: Model, cells: string[], at = x.rows.length) => x.rows.splice(at, 0, { id: x.nextId++, cells: x.columns.map((_, i) => fromText(cells[i] ?? "")) });
  const anyRow = () => (m.rows.length ? m.rows[pick(m.rows.length)].id : 0) as RowId;
  const someRows = () => m.rows.filter(() => pick(3) === 0).map((r) => r.id as RowId);
  const names = ["name", "city", "apiKey", "", "name", "__proto__", "zip"];

  const check1 = (what: string) => {
    const state = sheetState(request);
    const now: Model = state.at === "open" ? seen(state.sheet) : { columns: [], rows: [], nextId: m.nextId };
    if (JSON.stringify(now) !== JSON.stringify(m)) expect(now, `seed ${seed}, ${what}`).toEqual(m);
    if (state.at === "open") expect([state.canUndo, state.canRedo], `seed ${seed}, ${what}`).toEqual([past.length > 0, future.length > 0]);
  };
  const edit = (what: string, real: (s: Sheet) => Sheet, model: (x: Model) => void) => {
    count(what);
    const next = copy(m);
    model(next);
    expect(editSheet(request, real), what).toBeNull();
    if (JSON.stringify(next) !== JSON.stringify(m)) {
      past = [...past, m].slice(-100);
      future = [];
      m = next;
      since.push(copy(m));
    }
    check1(what);
  };

  const edits: (() => void)[] = [
    () => {
      const [id, c, v] = [anyRow(), pick(5), text()];
      edit("cell", (s) => setCell(s, id, c, v), (x) => {
        const row = x.rows.find((r) => r.id === id);
        if (row && c < x.columns.length) row.cells[c] = fromText(v);
      });
    },
    () => {
      const [rows, before] = [block(3, 3), pick(2) ? anyRow() || null : null];
      edit("add rows", (s) => addRows(s, rows, before), (x) => {
        const at = x.rows.findIndex((r) => r.id === before);
        rows.forEach((r, i) => newRow(x, r, at < 0 ? undefined : at + i));
      });
    },
    () => {
      const ids = someRows();
      edit("delete rows", (s) => deleteRows(s, ids), (x) => (x.rows = x.rows.filter((r) => !ids.includes(r.id as RowId))));
    },
    () => {
      const [ids, before] = [someRows(), pick(4) ? anyRow() || null : null];
      edit("move rows", (s) => moveRows(s, ids, before), (x) => {
        const moving = x.rows.filter((r) => ids.includes(r.id as RowId));
        let at = before === null ? x.rows.length : x.rows.findIndex((r) => r.id === before);
        while (at < x.rows.length && moving.includes(x.rows[at])) at++;
        const next = x.rows[at];
        x.rows = x.rows.filter((r) => !moving.includes(r));
        x.rows.splice(next ? x.rows.indexOf(next) : x.rows.length, 0, ...moving);
      });
    },
    () => {
      const [name, at] = [names[pick(names.length)], pick(m.columns.length + 1)];
      edit("add column", (s) => addColumn(s, name, at), (x) => {
        const fresh = free(name, x.columns.length, x.columns.map((c) => c.name));
        x.columns.splice(at, 0, { name: fresh, saved: !isSecretKey(fresh) });
        for (const r of x.rows) r.cells.splice(at, 0, "");
      });
    },
    () => {
      const [c, name] = [pick(5), names[pick(names.length)]];
      edit("rename column", (s) => renameColumn(s, c, name), (x) => {
        if (!x.columns[c] || !name || x.columns[c].name === name || x.columns.some((o, i) => i !== c && o.name === name)) return;
        x.columns[c] = { name, saved: x.columns[c].saved && !isSecretKey(name) };
      });
    },
    () => {
      const c = pick(5);
      edit("delete column", (s) => deleteColumn(s, c), (x) => {
        x.columns.splice(c, 1);
        for (const r of x.rows) r.cells.splice(c, 1);
      });
    },
    () => {
      const [c, on] = [pick(5), pick(2) === 0];
      edit("save column", (s) => setColumnSaved(s, c, on), (x) => x.columns[c] && (x.columns[c].saved = on));
    },
    () => {
      const [id, column, cells] = [pick(4) ? anyRow() || null : null, pick(m.columns.length + 1), block(4, 3)];
      edit("paste", (s) => pasteBlock(s, { row: id, column }, cells), (x) => {
        const width = Math.max(...cells.map((r) => r.length));
        grow(x, Array.from({ length: Math.max(0, column + width - x.columns.length) }, () => ""));
        const from = x.rows.findIndex((r) => r.id === id);
        cells.forEach((r, i) => {
          const row = from < 0 ? undefined : x.rows[from + i];
          if (row) r.forEach((v, c) => (row.cells[column + c] = fromText(v)));
          else newRow(x, [...Array.from({ length: column }, () => ""), ...r]);
        });
      });
    },
    () => {
      const table = { columns: Array.from({ length: 1 + pick(3) }, () => names[pick(names.length)]), rows: block(6, 4), source: null };
      edit("replace", (s) => replaceRows(s, table), (x) => {
        x.columns = [];
        x.rows = [];
        grow(x, table.columns);
        table.rows.forEach((r) => newRow(x, r));
      });
    },
    () => {
      const wanted = ["zip", "name", "extra"].filter(() => pick(2)).concat("city");
      const table = { columns: wanted, rows: block(3, 4), source: null };
      edit("append", (s) => appendTable(s, table), (x) => {
        grow(x, wanted.filter((n) => !x.columns.some((c) => c.name === n)));
        table.rows.forEach((r) => newRow(x, x.columns.map((c) => r[wanted.indexOf(c.name)] ?? "")));
      });
    },
    () => (pick(4) ? undefined : edit("clear", clearSheet, (x) => ((x.columns = []), (x.rows = [])))),
    () => {
      count("undo");
      const did = undoSheet(request);
      expect(did).toBe(past.length > 0);
      if (!did) return;
      future.push(m);
      m = { ...copy(past.pop()!), nextId: m.nextId };
      since.push(copy(m));
      check1("undo");
    },
    () => {
      count("redo");
      const did = redoSheet(request);
      expect(did).toBe(future.length > 0);
      if (!did) return;
      past.push(m);
      m = { ...copy(future.pop()!), nextId: m.nextId };
      since.push(copy(m));
      check1("redo");
    },
  ];
  const anEdit = () => edits[pick(edits.length)]();

  const save = async () => {
    count("save");
    if (await sheetsSaved()) since = [copy(m)];
    else expect(refuse, `seed ${seed}: not saved`).toBe(true);
  };

  for (let step = 0; step < STEPS; step++) {
    const what = pick(24);
    if (what < 15) anEdit();
    else if (what < 18) {
      if (!refuse) await save();
      else await new Promise((resolve) => setTimeout(resolve));
    } else if (what === 18) {
      refuse = !refuse;
      count(refuse ? "refused" : "accepted");
      if (!refuse) saveAgain(request);
    } else if (what === 19) {
      if (refuse) continue;
      count("new secret");
      secrets.push(`later-secret-${seed}-${step}`);
      if (m.rows.length && m.columns.length) edits[0]();
      setSecrets("env", { [`s${step}`]: secrets[secrets.length - 1] });
      await withholdSecrets();
      await save();
    } else if (what < 22) {
      count("reload");
      // The app goes at any moment: what is being written then is kept whole or not at all.
      for (let n = pick(6); n > 0; n--) await Promise.resolve();
      if (pick(2)) await new Promise((resolve) => setTimeout(resolve));
      live.forEach((tx) => {
        try {
          if (pick(2)) tx.abort();
        } catch {
          /* it was over */
        }
      });
      live = [];
      await closeSheetsForTests();
      resetResultsForTests();
      results = new Map();
      refuse = false;
      await startSheets();
      const sheet = await openSheet(request);
      const now = sheet ? seen(sheet) : { columns: [], rows: [], nextId: 1 };
      const match = since.map(stored).reverse().find((x) => JSON.stringify(x) === JSON.stringify(now));
      if (!match) expect(now, `seed ${seed}, step ${step}: not one of the ${since.length} states since the last save`).toEqual(stored(since[since.length - 1]));
      if (since.length > 1 && JSON.stringify(now) !== JSON.stringify(stored(since[since.length - 1]))) count("lost the last moment");
      m = copy(match!);
      past = [];
      future = [];
      since = [copy(m)];
      check1("reload");
    } else {
      const state = sheetState(request);
      if (state.at !== "open") continue;
      count("run");
      const which = pick(3) === 0 ? "failed" : pick(2) ? "all" : someRows();
      const plan = rowsToSend(state.sheet, which, resultsOf(request));
      const wanted = m.rows.map((r, index) => ({ ...r, index })).filter((r) => (which === "all" ? true : which === "failed" ? results.get(r.id) === true : which.includes(r.id as RowId)));
      const names = m.columns.map((c) => c.name);
      const sent = wanted.filter((r) => !r.cells.includes(null)).map((r) => ({ id: r.id, index: r.index, values: r.cells }));
      // The person goes on while it runs.
      for (let n = pick(3); n > 0; n--) anEdit();
      expect(plan.ids.map((id, i) => ({ id, index: plan.indices[i], values: names.map((n) => plan.rows[i][n]) })), `seed ${seed}, run`).toEqual(sent);
      expect(plan.blocked.map((b) => [b.number, b.columns])).toEqual(wanted.filter((r) => r.cells.includes(null)).map((r) => [r.index + 1, names.filter((_, i) => r.cells[i] === null)]));
      const sink = sinkFor(request);
      plan.ids.forEach((id, i) => {
        const failed = pick(2) === 0;
        results.set(id, failed);
        const entry = { index: plan.indices[i], rowId: id, vars: plan.rows[i], failed, notes: [], outcome: { ok: false, request: {}, error: "x", durationMs: 1, sentAt: "" } } as unknown as RunEntry;
        sink.add(`run${step}`, entry, {}, entry.outcome);
      });
      sink.over();
      expect(new Map([...resultsOf(request)].map(([id, r]) => [id, r.failed]))).toEqual(results);
    }
  }
  refuse = false;
  saveAgain(request);
  await save();
  await closeSheetsForTests();
  resetResultsForTests();
}

it(`rows are what a simple model says, in ${SEEDS} made-up sessions`, { timeout: 60 * 60_000 }, async () => {
  const reached: Record<string, number> = {};
  configureSecretStore({ timeoutMs: 20, retryDelaysMs: [] });
  setBackend(createFakeBackend());
  await initSecretStore();
  for (let seed = FROM; seed < FROM + SEEDS; seed++) {
    libraryStore.update((now) => ({ ...now, collections: [{ id: "c", name: "C", items: [{ kind: "request", id: `r${seed}`, request: { ...newRequest(), id: `r${seed}` }, examples: [] }] }] }));
    forgetSecretsForTests();
    refuse = false;
    live = [];
    await startSheets();
    await check(seed, reached);
  }
  resetSecretStoreForTests();
  if (SEEDS < 100) return;
  // Every kind of step was there often enough to count.
  for (const [what, times] of Object.entries(reached)) expect(times, what).toBeGreaterThan(SEEDS / 10);
  expect(Object.keys(reached)).toEqual(expect.arrayContaining(["clear", "paste", "undo", "redo", "refused", "reload", "lost the last moment", "new secret", "run"]));
});
