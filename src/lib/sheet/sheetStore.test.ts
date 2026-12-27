import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { duplicate, remove, removeWithRestore, type Collection } from "../collections";
import { newRequest } from "../defaults";
import { forgetSecretsForTests } from "../redactStorage";
import { libraryStore } from "../library/libraryStore";
import { configureSecretStore, createFakeBackend, initSecretStore, resetSecretStoreForTests, setBackend, setSecrets } from "../secretStore";
import { SECRET_MASK } from "../secrets";
import { installFakeIndexedDb } from "../tools/fakeIndexedDbHelper";
import { addColumn, addRows, clearSheet, replaceRows, rowsOf, setCell, setColumnSaved, type RowId, type Sheet } from "./sheet";
import { CHUNKS, HEADS, SHEETS_DB } from "./sheetDb";
import { closeSheetsForTests, copySheet, editSheet, isSheet, landSheets, openSheet, redoSheet, rowsUnknown, saveAgain, setSheetSettings, sheetState, sheetsSaved, startSheets, subscribeSheets, undoSheet, withholdSecrets } from "./sheetStore";

const data = new Map<string, string>();
const id = (n: number) => n as RowId;
const filled = (rows: number, columns = ["name", "city"]) => (now: Sheet) => replaceRows(now, { columns, rows: Array.from({ length: rows }, (_, i) => columns.map((c) => `${c} ${i + 1}`)), source: { fileName: "people.csv", csvId: "v1" } });
const cells = (s: Sheet | null) => s && rowsOf(s).map((r) => s.columns.map((_, i) => r.cells[i] ?? ""));
const open = (requestId = "r") => {
  const state = sheetState(requestId);
  if (state.at !== "open") throw new Error(state.at);
  return state;
};
const library = (...ids: string[]) => {
  const items = ids.map((i) => ({ kind: "request" as const, id: i, request: { ...newRequest(), id: i, name: i }, examples: [] }));
  libraryStore.update((now) => ({ ...now, collections: [{ id: "c", name: "C", items }] as Collection[] }));
};
const DAY = 24 * 60 * 60_000;
const restart = async () => {
  await closeSheetsForTests();
  await startSheets();
};
async function everyByte(): Promise<string> {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const req = indexedDB.open(SHEETS_DB);
    req.onsuccess = () => resolve(req.result);
  });
  const tx = db.transaction([HEADS, CHUNKS]);
  const all = await Promise.all([HEADS, CHUNKS].map((s) => new Promise((resolve) => (tx.objectStore(s).getAll().onsuccess = (e) => resolve((e.target as IDBRequest).result)))));
  db.close();
  return JSON.stringify(all);
}
/** Refuses every write of rows until it is put back. */
const fullDisk = () =>
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });

beforeAll(installFakeIndexedDb);
beforeEach(async () => {
  data.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
  data.set("rest-runner.tabs", "{}");
  library("r", "other");
  await startSheets();
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await sheetsSaved();
  await closeSheetsForTests();
  resetSecretStoreForTests();
  forgetSecretsForTests();
  await new Promise((resolve) => (indexedDB.deleteDatabase(SHEETS_DB).onsuccess = resolve));
});

describe("a request with rows", () => {
  it("opens as a sheet again, which is known before its rows are read", async () => {
    expect([isSheet("r"), sheetState("r").at]).toEqual([false, "none"]);
    editSheet("r", filled(1200));
    editSheet("r", (s) => setCell(s, id(700), 1, "Bern"));
    const before = cells(open().sheet);
    await sheetsSaved();
    await restart();
    expect([isSheet("r"), isSheet("other")]).toEqual([true, false]);
    expect(sheetState("r")).toEqual({ at: "stored", rows: 1200 });
    expect(editSheet("r", (s) => setCell(s, id(1), 0, "x"))).toMatch("still being read");
    expect(cells(await openSheet("r"))).toEqual(before);
    expect(open().sheet.source).toEqual({ fileName: "people.csv", csvId: "v1" });
  });

  it("writes one chunk for an edit of one cell, and no head", async () => {
    editSheet("r", filled(1200));
    await sheetsSaved();
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    editSheet("r", (s) => setCell(s, id(700), 1, "Bern"));
    await sheetsSaved();
    expect(put.mock.calls.map(([v]) => [(v as { chunk: number }).chunk, (v as { rows: unknown[] }).rows.length])).toEqual([[1, 500]]);
  });

  it("keeps the same state object until something changes, and tells who listens", () => {
    editSheet("r", filled(2));
    const seen = vi.fn();
    const stop = subscribeSheets(seen);
    const state = sheetState("r");
    expect(sheetState("r")).toBe(state);
    editSheet("r", (s) => s);
    expect(seen).not.toHaveBeenCalled();
    editSheet("r", (s) => setCell(s, id(1), 0, "x"));
    expect(seen).toHaveBeenCalledTimes(1);
    expect(sheetState("r")).not.toBe(state);
    stop();
  });

  it("goes back and forth with Undo and Redo, without giving an id twice", async () => {
    editSheet("r", filled(2));
    editSheet("r", (s) => addRows(s, [["Cy"]]));
    setSheetSettings("r", { options: { ...open().sheet.options, delayMs: 50 } });
    undoSheet("r");
    expect(open().sheet.order).toEqual([1, 2]);
    expect(open().sheet.options.delayMs).toBe(50);
    redoSheet("r");
    expect(open().sheet.order).toEqual([1, 2, 3]);
    undoSheet("r");
    editSheet("r", (s) => addRows(s, [["Di"]]));
    expect(open().sheet.order).toEqual([1, 2, 4]);
    expect([open().canRedo, redoSheet("r")]).toEqual([false, false]);
  });

  it("is no sheet once it is cleared, until Undo, and its ids stay used after a restart", async () => {
    editSheet("r", filled(3));
    editSheet("r", clearSheet);
    expect(isSheet("r")).toBe(false);
    expect(open().canUndo).toBe(true);
    await sheetsSaved();
    await restart();
    expect(sheetState("r").at).toBe("none");
    expect(editSheet("r", filled(1))).toBeNull();
    expect(open().sheet.order).toEqual([4]);
  });

  it("starts with the columns and options it had in Batch run, and leaves those there", () => {
    const rule = { id: "x", label: "Id", path: "$.id" };
    const old = JSON.stringify([["r", [rule]]]);
    data.set("rest-runner.batch-captures", old);
    data.set("rest-runner.batch-options", JSON.stringify({ concurrency: 2, delayMs: "bad" }));
    editSheet("r", filled(1));
    expect(open().sheet.captures).toEqual([rule]);
    expect(open().sheet.options).toEqual({ concurrency: 2, delayMs: 0, stopOnFailure: false, httpErrorsFail: true });
    expect(data.get("rest-runner.batch-captures")).toBe(old);
  });

  it("refuses more than 100,000 rows and says why", () => {
    editSheet("r", filled(3));
    expect(editSheet("r", (s) => addRows(s, Array.from({ length: 100_000 }, () => ["x"])))).toBe("That makes 100,003 rows. A sheet holds up to 100,000.");
    expect(open().sheet.order).toHaveLength(3);
  });
});

describe("storage that refuses a write", () => {
  it("leaves the rows on screen, says so, and the next write has all of them", async () => {
    editSheet("r", filled(600));
    await sheetsSaved();
    const full = fullDisk();
    editSheet("r", (s) => setCell(s, id(1), 0, "one"));
    editSheet("r", (s) => setCell(s, id(599), 0, "two"));
    expect(await sheetsSaved()).toBe(false);
    expect(open().saveError).toBe("The last changes to these rows are only on screen: there is no room left on this computer.");
    expect([open().sheet.chunks.get(0)![1]!.cells[0], open().sheet.chunks.get(1)![99]!.cells[0]]).toEqual(["one", "two"]);
    full.mockRestore();
    saveAgain("r");
    expect(await sheetsSaved()).toBe(true);
    expect(open().saveError).toBeUndefined();
    const before = cells(open().sheet);
    await restart();
    expect(cells(await openSheet("r"))).toEqual(before);
  });

  it("never leaves half a change: what was there before is still whole", async () => {
    editSheet("r", filled(1200));
    await sheetsSaved();
    const before = cells(open().sheet);
    const put = IDBObjectStore.prototype.put;
    let left = 1;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value) {
      if (left-- <= 0) throw new DOMException("full", "QuotaExceededError");
      return put.call(this, value);
    });
    editSheet("r", (s) => addColumn(s, "zip", 0));
    expect(await sheetsSaved()).toBe(false);
    await restart();
    expect(cells(await openSheet("r"))).toEqual(before);
  });
});

describe("the request goes, and comes back", () => {
  const stored = async () => (JSON.parse(await everyByte())[0] as { requestId: string }[]).map((h) => h.requestId);

  it("its rows go 30 days after it, and it finds them before that", async () => {
    // A request on screen asks for its rows by its id.
    const found = (id: string) => sheetState(id).at !== "none";
    editSheet("r", filled(2));
    editSheet("other", filled(1));
    await sheetsSaved();
    const taken = removeWithRestore(libraryStore.get().collections, "r")!;
    libraryStore.update((now) => ({ ...now, collections: remove(now.collections, "r") }));
    libraryStore.update((now) => ({ ...now, collections: taken.restore(now.collections) }));
    await restart();
    expect(found("r")).toBe(true);
    libraryStore.update((now) => ({ ...now, collections: remove(now.collections, "r") }));
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    await restart();
    vi.setSystemTime(start + 29 * DAY);
    await restart();
    expect(found("r")).toBe(true);
    // It came back in between, which starts the count again.
    libraryStore.update((now) => ({ ...now, collections: taken.restore(now.collections) }));
    await restart();
    libraryStore.update((now) => ({ ...now, collections: remove(now.collections, "r") }));
    await restart();
    vi.setSystemTime(start + 31 * DAY);
    await restart();
    expect(found("r")).toBe(true);
    vi.setSystemTime(start + 60 * DAY);
    await restart();
    expect(found("r")).toBe(false);
    await vi.waitFor(async () => expect(await stored()).toEqual(["other"]));
    expect(await everyByte()).not.toContain('"requestId":"r"');
  });

  it("they stay while a tab holds it, in any form, and while the stored lists cannot be read", async () => {
    for (const r of ["draft", "closed", "damaged", "gone"]) editSheet(r, filled(1));
    await sheetsSaved();
    const tabs = JSON.stringify({ v: 3, tabs: [{ work: { def: { id: "draft" } } }], closed: [{ def: { id: "closed" } }] });
    // `loadCollections` drops this one: it has no request.
    const collections = JSON.stringify([{ id: "c", name: "C", items: [{ kind: "request", id: "damaged" }] }]);
    const later = async (stored: Record<string, string | null>) => {
      for (const [key, value] of Object.entries(stored)) if (value === null) data.delete(`rest-runner.${key}`);
        else data.set(`rest-runner.${key}`, value);
      await restart();
      vi.setSystemTime(Date.now() + 31 * DAY);
      await restart();
      return ["draft", "closed", "damaged", "gone"].filter(isSheet);
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    expect(await later({ collections, tabs: null })).toHaveLength(4);
    expect(await later({ collections: null, tabs })).toHaveLength(4);
    expect(await later({ collections, tabs })).toEqual(["draft", "closed", "damaged"]);
  });

  it("keeps rows when collections have a dropped entry, when tabs are of an unknown version, or when a legacy draft holds them", async () => {
    editSheet("r", filled(2));
    editSheet("draft-v3", filled(1));
    editSheet("legacy", filled(1));
    await sheetsSaved();

    // Malformed request in collections that cleanCollections drops: delete nothing.
    const raw = JSON.parse(data.get("rest-runner.collections")!);
    raw[0].items[0].request.method = "QUERY";
    data.set("rest-runner.collections", JSON.stringify(raw));
    await restart();
    expect(isSheet("r")).toBe(true);

    // Restore valid collections, store an unrecognized tab version (v3 nested shape): delete nothing.
    library("r", "other");
    data.set("rest-runner.tabs", JSON.stringify({ v: 3, activeId: "t1", tabs: [{ kind: "request", tab: { id: "t1", def: { id: "draft-v3" } } }] }));
    await restart();
    expect(isSheet("draft-v3")).toBe(true);

    // Beta-library v2 tabs keep request tabs and ignore suite/flow/tool item tabs.
    data.set(
      "rest-runner.tabs",
      JSON.stringify({
        v: 2,
        activeId: "t1",
        tabs: [
          { id: "t1", def: { id: "draft-v3" } },
          { id: "suite:s1", kind: "suite", itemId: "s1" },
        ],
      }),
    );
    await restart();
    expect([isSheet("draft-v3"), isSheet("legacy")]).toEqual([true, false]);

    // Legacy single draft key is kept when rest-runner.tabs is absent.
    editSheet("legacy", filled(1));
    await sheetsSaved();
    data.delete("rest-runner.tabs");
    data.set("rest-runner.draft", JSON.stringify({ ...newRequest(), id: "legacy" }));
    await restart();
    expect(isSheet("legacy")).toBe(true);
  });

  it("a duplicate gets a copy of its own, also of rows that are not read yet, and in a folder", async () => {
    editSheet("r", filled(2));
    await sheetsSaved();
    await restart();
    libraryStore.update((now) => ({ ...now, collections: [{ ...now.collections[0], items: [{ kind: "folder", id: "f", name: "F", items: now.collections[0].items }] }] }));
    libraryStore.update((now) => ({ ...now, collections: duplicate(now.collections, "f").collections }));
    const folder = libraryStore.get().collections[0].items[1];
    const copy = folder.kind === "folder" ? folder.items[0].id : "";
    expect(isSheet(copy)).toBe(true);
    expect(cells(await openSheet(copy))).toEqual(cells(await openSheet("r")));
    editSheet(copy, (s) => setCell(s, id(1), 0, "mine"));
    expect(cells(open("r").sheet)![0][0]).toBe("name 1");
    await sheetsSaved();
    await restart();
    expect(cells(await openSheet(copy))![0][0]).toBe("mine");
  });

  it("an example gets no rows", () => {
    libraryStore.update((now) => ({ ...now, collections: [{ id: "c", name: "C", items: [{ kind: "request", id: "r", request: newRequest(), examples: [{ id: "e", name: "E", request: newRequest() }] }] }] }));
    expect(editSheet("e", filled(1))).toBe("An example has no rows of its own. Add them to its request.");
    expect(isSheet("e")).toBe(false);
  });
});

describe("rows of an import", () => {
  it("take the place of those here, and Undo brings those back with their ids", async () => {
    editSheet("r", filled(2));
    await sheetsSaved();
    await restart();
    const landed = await landSheets(new Map([["r", filled(3)], ["other", filled(1)], ["stays", filled(1)]]));
    expect(await landed.stored).toBe(true);
    expect(open().sheet.order).toEqual([3, 4, 5]);
    landed.undo((x) => x === "stays");
    expect(open().sheet.order).toEqual([1, 2]);
    expect(open().sheet.nextId).toBe(6);
    expect([isSheet("other"), isSheet("stays")]).toEqual([false, true]);
    await sheetsSaved();
    await vi.waitFor(async () => expect((JSON.parse(await everyByte())[0] as { requestId: string }[]).map((h) => h.requestId)).toEqual(["r", "stays"]));
  });
});

describe("secrets", () => {
  const SECRET = "made-up-value-42";
  beforeEach(async () => {
    configureSecretStore({ timeoutMs: 20, retryDelaysMs: [] });
    setBackend(createFakeBackend());
    await initSecretStore();
  });

  it("are not written, stay on screen for this session, and are withheld after a restart", async () => {
    setSecrets("env", { a: SECRET });
    editSheet("r", (s) => replaceRows(s, { columns: ["name", "note", "apiKey", SECRET], rows: [["Ann", `Bearer ${SECRET}`, "short", "x"], ["Bo", "none", "", "y"]], source: { fileName: `${SECRET}.csv`, csvId: "v1" } }));
    await sheetsSaved();
    expect(cells(open().sheet)![0]).toEqual(["Ann", `Bearer ${SECRET}`, "short", "x"]);
    const bytes = await everyByte();
    expect(bytes).not.toContain(SECRET);
    expect(bytes).not.toContain("short");
    await restart();
    const sheet = await openSheet("r");
    expect(cells(sheet)).toEqual([["Ann", { withheld: true }, { withheld: true }, "x"], ["Bo", "none", "", "y"]]);
    expect(sheet!.columns.map((c) => c.name)).toEqual(["name", "note", "apiKey", "••••••"]);
  });

  it("are written once their column is saved, except a known one", async () => {
    setSecrets("env", { a: SECRET });
    editSheet("r", (s) => replaceRows(s, { columns: ["session"], rows: [["morning"], [SECRET]], source: null }));
    editSheet("r", (s) => setColumnSaved(s, 0, true));
    await sheetsSaved();
    await restart();
    expect(cells(await openSheet("r"))).toEqual([["morning"], [{ withheld: true }]]);
  });

  it("that are added later are taken out of stored rows, open or not, and a cut off pass is done at the next start", async () => {
    editSheet("r", (s) => replaceRows(s, { columns: ["note"], rows: [["fine"], [SECRET]], source: null }));
    editSheet("other", (s) => replaceRows(s, { columns: ["note"], rows: [[SECRET]], source: null }));
    await sheetsSaved();
    await restart();
    await openSheet("r");
    expect(await everyByte()).toContain(SECRET);
    setSecrets("env", { a: SECRET });
    await withholdSecrets();
    expect(await everyByte()).not.toContain(SECRET);
    expect(cells(open().sheet)).toEqual([["fine"], [SECRET]]);

    setSecrets("env", { b: "fine" });
    await restart();
    await withholdSecrets();
    expect(await everyByte()).not.toContain("fine");
  });

  it("keeps normal cells and column names that only happen to contain a short known secret, while withholding exact matches", async () => {
    setSecrets("env", { pin: "1234", code: "test" });
    editSheet("r", (s) =>
      replaceRows(s, {
        columns: ["test_id", "address", "url", "pin", "auth"],
        rows: [["row-1", "12345 Main St", "https://api.test/users", "1234", "Bearer test"]],
        source: null,
      }),
    );
    await sheetsSaved();
    await restart();
    const sheet = (await openSheet("r"))!;
    expect(sheet.columns.map((c) => c.name)).toEqual(["test_id", "address", "url", "pin", "auth"]);
    expect(cells(sheet)).toEqual([["row-1", "12345 Main St", "https://api.test/users", { withheld: true }, { withheld: true }]]);
  });

  it("never loads a stored mask string as a sendable cell", async () => {
    editSheet("r", filled(1));
    await sheetsSaved();
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open(SHEETS_DB);
      req.onsuccess = () => resolve(req.result);
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction(CHUNKS, "readwrite");
      tx.objectStore(CHUNKS).put({ requestId: "r", chunk: 0, rows: [{ id: 1, cells: [SECRET_MASK, "Oslo"] }] });
      tx.oncomplete = () => resolve();
    });
    db.close();
    await restart();
    expect(cells(await openSheet("r"))).toEqual([[{ withheld: true }, "Oslo"]]);
  });
});

it("rows that cannot be read are never written over, and can be tried again", async () => {
  editSheet("r", filled(2));
  await sheetsSaved();
  await closeSheetsForTests();
  const opening = vi.spyOn(indexedDB, "open").mockImplementation(() => {
    throw new Error("made-up fault");
  });
  await startSheets();
  expect(sheetState("r")).toEqual({ at: "failed", reason: "The saved rows could not be read: made-up fault" });
  expect(editSheet("r", filled(1))).toBe("The saved rows could not be read: made-up fault");
  await expect(openSheet("r")).rejects.toThrow("made-up fault");
  opening.mockRestore();
  expect(cells(await openSheet("r"))).toHaveLength(2);
  copySheet("r", "copy");
  expect(isSheet("copy")).toBe(true);
});

it("does not hang before first render when reading heads stalls, and surfaces the failure", async () => {
  await closeSheetsForTests();
  const getAll = vi.spyOn(IDBObjectStore.prototype, "getAll").mockImplementation(() => ({}) as IDBRequest);
  await startSheets(40);
  expect(sheetState("r")).toEqual({ at: "failed", reason: expect.stringContaining("did not open in time") });
  getAll.mockRestore();
});

it("takes the rows that come after the wait was over, and writes nothing for them until then", async () => {
  editSheet("r", filled(2));
  await sheetsSaved();
  await closeSheetsForTests();
  const real = IDBObjectStore.prototype.getAll;
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  const getAll = vi.spyOn(IDBObjectStore.prototype, "getAll").mockImplementation(function (this: IDBObjectStore, ...args) {
    const { transaction, name } = this;
    const request = {} as { onsuccess?: () => void; result?: unknown };
    void held.then(() => {
      const late = real.apply(transaction.db.transaction(name).objectStore(name), args as []);
      late.onsuccess = () => ((request.result = late.result), request.onsuccess?.());
    });
    return request as unknown as IDBRequest;
  });
  await startSheets(30);
  expect(rowsUnknown()).toContain("did not open in time");
  expect(editSheet("r", filled(1))).toContain("could not be read");
  await expect(landSheets(new Map([["r", filled(1)]]))).rejects.toThrow("in time");
  const heard = vi.fn();
  const stop = subscribeSheets(heard);
  getAll.mockRestore();
  go();
  await vi.waitFor(() => expect(sheetState("r")).toEqual({ at: "stored", rows: 2 }));
  stop();
  expect(rowsUnknown()).toBeNull();
  expect(heard).toHaveBeenCalled();
  expect((await openSheet("r"))!.order).toHaveLength(2);
});
