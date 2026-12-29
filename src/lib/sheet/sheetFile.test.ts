import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { listRequests, remove, type Collection } from "../collections";
import { readCsv } from "../csv";
import { newRequest } from "../defaults";
import { commitImport } from "../importCommit";
import { computeImport, defaultChoice, scanText, type Resolution } from "../importFlow";
import { libraryStore } from "../library/libraryStore";
import { forgetSecretsForTests } from "../redactStorage";
import { configureSecretStore, createFakeBackend, initSecretStore, resetSecretStoreForTests, setBackend, setSecrets } from "../secretStore";
import { installFakeIndexedDb } from "../tools/fakeIndexedDbHelper";
import { importWorkspace, readRestRunnerFile, toWorkspaceFile } from "../workspace";
import { readWorkspace, writeWorkspace } from "../workspaceStore";
import { clearSheet, replaceRows, rowsOf, setCell, type RowId } from "./sheet";
import { resetResultsForTests, resultsOf, sinkFor } from "./results";
import type { RunEntry } from "../run";
import { SHEETS_DB } from "./sheetDb";
import { rowsWarning, sheetsForFile, toCsv } from "./sheetFile";
import { shownNames, shownText } from "./sheetSecrets";
import { closeSheetsForTests, editSheet, isSheet, openSheet, sheetsSaved, startSheets } from "./sheetStore";

const SECRET = "made-up-value-42";
const collection = (name = "People", id = "c"): Collection => ({ id, name, items: ["r", "plain"].map((r) => ({ kind: "request", id: r, request: { ...newRequest(), id: r, name: `Request ${r}`, url: `https://api.test/${r}` }, examples: [] })) });
const cells = async (id: string) => {
  const sheet = (await openSheet(id))!;
  return rowsOf(sheet).map((r) => sheet.columns.map((_, i) => r.cells[i] ?? ""));
};
const fill = (id: string, rows: string[][]) => editSheet(id, (s) => replaceRows(s, { columns: ["name", "apiKey", "note"], rows, source: { fileName: "people.csv", csvId: "v1" } }));
const exported = async () => {
  const { collections } = libraryStore.get();
  return toWorkspaceFile(collections, [], { sheets: await sheetsForFile(listRequests(collections).map((r) => r.request.id)) });
};
const choicesFor = (text: string, resolution: Resolution | null = null) => scanText("file.json", text).items.map((item) => ({ ...defaultChoice(item), resolution }));
const only = () => listRequests(libraryStore.get().collections).map((r) => [r.request.id, isSheet(r.request.id)]);

beforeAll(installFakeIndexedDb);
beforeEach(async () => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
  configureSecretStore({ timeoutMs: 20, retryDelaysMs: [] });
  setBackend(createFakeBackend());
  await initSecretStore();
  libraryStore.update((now) => ({ ...now, collections: [collection()] }));
  await startSheets();
  setSecrets("env", { a: SECRET });
  fill("r", [["Ann", "k1", "fine"], ["Bo", "", `has ${SECRET}`]]);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await sheetsSaved();
  await closeSheetsForTests();
  resetResultsForTests();
  resetSecretStoreForTests();
  forgetSecretsForTests();
  await new Promise((resolve) => (indexedDB.deleteDatabase(SHEETS_DB).onsuccess = resolve));
});

it("shows the names of columns without a secret in them, and keeps two of them two", () => {
  setSecrets("env", { a: SECRET, b: "k7x2" });
  expect(shownNames(["name", SECRET, `my ${SECRET}`, "k7x2", "k7x2-old", "•••••• (2)"])).toEqual(["name", "••••••", "my ••••••", "•••••• (2)", "k7x2-old", "•••••• (2) (2)"]);
  expect(shownText(`Column "k7x2" appears more than once; the copy is named "${SECRET}_2".`)).toBe('Column "••••••" appears more than once; the copy is named "••••••_2".');
});

describe("a workspace file", () => {
  it("holds rows with their request in version 8, without secrets, and the warning names what is left out", async () => {
    const text = await exported();
    expect(JSON.parse(text)).toMatchObject({ version: 8, sheets: [{ requestId: "r", rows: [["Ann", null, "fine"], ["Bo", "", null]] }] });
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("k1");
    const sheets = await sheetsForFile(["r", "plain"]);
    expect(rowsWarning(sheets, (id) => `Request ${id}`)).toBe('This file will hold 2 rows of data from 1 request. Anyone you give it to can read them. Secret and unsaved values are left out: apiKey, note in "Request r".');
    expect(rowsWarning([], String)).toBeNull();
  });

  it("without rows is the same file as before", () => {
    const { collections } = libraryStore.get();
    vi.useFakeTimers({ now: 0 });
    expect(toWorkspaceFile(collections, [], { sheets: [] })).toBe(toWorkspaceFile(collections, []));
    vi.useRealTimers();
    expect(readRestRunnerFile(toWorkspaceFile(collections, [])).sheets).toEqual([]);
  });

  it("that is damaged gives only the rows that are well formed, and too many are refused", () => {
    const file = JSON.parse(toWorkspaceFile(libraryStore.get().collections, []));
    const read = (sheets: unknown) => readRestRunnerFile(JSON.stringify({ ...file, version: 8, sheets })).sheets;
    expect(read("x")).toEqual([]);
    expect(read([null, { requestId: "r" }, { requestId: "r", columns: [{ name: "a" }], rows: [["x", 5, null], "y"] }])).toMatchObject([{ requestId: "r", source: null, columns: [{ name: "a", saved: true }], rows: [["x", "", null]] }]);
    expect(() => read([{ requestId: "r", rows: Array.from({ length: 100_001 }, () => []) }])).toThrow("A request in this file has 100,001 rows. A sheet holds up to 100,000.");
  });
});

describe("an import", () => {
  it("adds rows with their request, and says what they still need", async () => {
    const text = await exported();
    libraryStore.update((now) => ({ ...now, collections: [collection("Other", "o")] }));
    const outcome = computeImport(readWorkspace(), choicesFor(text));
    expect(outcome.lines).toContain('Added 2 rows to "Request r".');
    expect(outcome.warnings).toContain('The rows of "Request r" need apiKey, note again: the file does not hold those values.');
    const done = await commitImport(choicesFor(text));
    // The request ids are in use here, so the file's requests got new ones, and the rows followed.
    const landed = only().filter(([id]) => id !== "r" && id !== "plain");
    expect(landed.map(([, sheet]) => sheet)).toEqual([true, false]);
    const id = landed[0][0] as string;
    expect(await cells(id)).toEqual([["Ann", { withheld: true }, "fine"], ["Bo", "", { withheld: true }]]);
    expect(done.undo()).toBe(true);
    expect(isSheet(id)).toBe(false);
    expect(await cells("r")).toEqual([["Ann", "k1", "fine"], ["Bo", "", `has ${SECRET}`]]);
  });

  it("over a request that has rows replaces them, and Undo brings them back, also an unsaved value and after an edit", async () => {
    const text = await exported();
    fill("r", [["Di", "k2", "mine"]]);
    const done = await commitImport(choicesFor(text, "merge"));
    expect((await cells("r")).map((r) => r[0])).toEqual(["Ann", "Bo"]);
    const [first] = (await openSheet("r"))!.order;
    editSheet("r", (s) => setCell(s, first as RowId, 0, "later"));
    expect(done.undo()).toBe(true);
    expect(await cells("r")).toEqual([["Di", "k2", "mine"]]);
  });

  it("that replaces a collection with one that has no rows takes them away, and Undo brings them back. Merge keeps them", async () => {
    const text = toWorkspaceFile(libraryStore.get().collections, []);
    fill("r", [["Di", "k2", "mine"]]);
    await commitImport(choicesFor(text, "merge"));
    expect(await cells("r")).toEqual([["Di", "k2", "mine"]]);
    const done = await commitImport(choicesFor(text, "replace"));
    expect(isSheet("r")).toBe(false);
    expect(done.outcome.lines).toContain('Removed the rows of "Request r". The file has none for it.');
    expect(done.undo()).toBe(true);
    expect(await cells("r")).toEqual([["Di", "k2", "mine"]]);
  });

  it("over an existing request that had no rows removes the imported rows on Undo", async () => {
    const text = await exported();
    await closeSheetsForTests();
    await new Promise((resolve) => (indexedDB.deleteDatabase(SHEETS_DB).onsuccess = resolve));
    await startSheets();
    expect(isSheet("r")).toBe(false);
    const done = await commitImport(choicesFor(text, "merge"));
    expect(isSheet("r")).toBe(true);
    // Simulate a live result on the imported rows before Undo.
    const sink = sinkFor("r");
    sink.add("run1", { index: 0, rowId: 1, vars: { name: "Ann" }, failed: true, notes: [], outcome: { ok: false, request: {}, error: "x", durationMs: 1, sentAt: "" } } as unknown as RunEntry, {});
    sink.over();
    expect(resultsOf("r").size).toBe(1);
    expect(done.undo()).toBe(true);
    expect(isSheet("r")).toBe(false);
    expect(resultsOf("r").size).toBe(0);
  });

  it("that storage has no room for changes nothing", async () => {
    const text = await exported();
    libraryStore.update((now) => ({ ...now, collections: [collection("Other", "o")] }));
    await sheetsSaved();
    const origPut = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
      if (this.name === "heads" || this.name === "chunks") throw new DOMException("full", "QuotaExceededError");
      return origPut.apply(this, args);
    });
    await expect(commitImport(choicesFor(text))).rejects.toThrow("there is no room for its rows");
    expect(only()).toEqual([["r", true], ["plain", false]]);
  });

  it("at the first start brings rows too, and an unchecked collection brings none", async () => {
    const text = await exported();
    libraryStore.update((now) => ({ ...now, collections: remove(now.collections, "c") }));
    editSheet("r", clearSheet);
    expect(computeImport(readWorkspace(), choicesFor(text).map((c) => ({ ...c, checked: false }))).sheets.size).toBe(0);
    expect(writeWorkspace(importWorkspace(text, readWorkspace()))).toBe(true);
    await vi.waitFor(() => expect(only()).toEqual([["r", true], ["plain", false]]));
    expect((await cells("r"))[0]).toEqual(["Ann", { withheld: true }, "fine"]);
    expect(libraryStore.get()).not.toHaveProperty("sheets");
  });
});

it("rows as a CSV hold the edits and no secret, and read back the same", async () => {
  fill("r", [["Ann, A", "k1", 'say "hi"'], ["Bo", "", `has ${SECRET}`], ["=1+1", "", "two\nlines"]]);
  const sheet = (await openSheet("r"))!;
  const { text, leftOut } = toCsv(sheet);
  expect(readCsv(text).records).toEqual([["name", "apiKey", "note"], ["Ann, A", "", 'say "hi"'], ["Bo", "", ""], ["=1+1", "", "two\nlines"]]);
  expect(leftOut).toEqual(["apiKey", "note"]);
  expect(readCsv(toCsv(sheet, [sheet.order[2]]).text).records).toHaveLength(2);
});
