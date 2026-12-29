import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { remove, type Collection } from "../collections";
import { newRequest } from "../defaults";
import { libraryStore } from "../library/libraryStore";
import { compareAnyRuns, compareRuns } from "../runCompare";
import { getRun } from "../runStore";
import { csvItem, type CsvView } from "../runs/jobs/csv";
import { planRerun } from "../runs/rerun";
import { resetRunsForTests, watch } from "../runs/registry";
import { closeRunsForTests, readRun } from "../runs/runStore";
import * as runStorage from "../runs/runStore";
import { startRun } from "../runs/startRun";
import { RUNS_DB } from "../runs/trim";
import { installFakeIndexedDb } from "../tools/fakeIndexedDbHelper";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import { resetResultsForTests, resultsOf } from "./results";
import { replaceRows, setCell, type RowId, type Sheet } from "./sheet";
import { SHEETS_DB, deleteSheetIfMatches, openSheets } from "./sheetDb";
import { toFileSheet } from "./sheetFile";
import { sheetRun } from "./sheetRun";
import { closeSheetsForTests, editSheet, landSheets, openSheet, sheetsSaved, startSheets } from "./sheetStore";
import { loadLastResults, resetLastResultsForTests } from "./sheetView";

const server = vi.hoisted(() => ({ status: (_path: string): number => 200, gate: undefined as (() => Promise<void>) | undefined }));
vi.mock("../http", async (original) => ({
  ...(await original<object>()),
  sendRequest: async (request: PreparedRequest): Promise<SendOutcome> => {
    const sentAt = "2026-01-01T00:00:00.000Z";
    const status = server.status(decodeURIComponent(new URL(request.url).pathname));
    await server.gate?.();
    const body = JSON.stringify({ ok: status < 400 });
    return { ok: true, request, sentAt, response: { status, statusText: "", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 1 } };
  },
}));

const DAY = 24 * 60 * 60_000;
const data = new Map<string, string>();
const reqDef = (id: string, name = "People"): RequestDef => ({ ...newRequest(), id, name, url: `https://api.test/{{item}}` });
const setLibrary = (...ids: string[]) => {
  const items = ids.map((i) => ({ kind: "request" as const, id: i, request: reqDef(i), examples: [] }));
  libraryStore.update((now) => ({ ...now, collections: [{ id: "c", name: "C", items }] as Collection[] }));
};
const fill = (columns: string[], rows: string[][], source: { fileName: string; csvId: string } | null) => (now: Sheet) => replaceRows(now, { columns, rows, source });
const view = (id: string) => watch(csvItem(id))!.view as CsvView;
async function sendSheet(id: string): Promise<string> {
  const sheet = (await openSheet(id))!;
  const { job } = sheetRun(sheet, "all", resultsOf(id), { def: reqDef(id), env: null, scriptVars: {} });
  startRun(job!, { ask: false });
  return vi.waitFor(() => view(id).savedRunId ?? expect.fail(view(id).saveError ?? "not saved yet"), { timeout: 4000 });
}
const restartSheets = async () => {
  await closeSheetsForTests();
  await startSheets();
};

beforeAll(installFakeIndexedDb);
beforeEach(async () => {
  data.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
  data.set("rest-runner.tabs", "{}");
  server.status = () => 200;
  server.gate = undefined;
  setLibrary("r");
  await startSheets();
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await sheetsSaved();
  await closeSheetsForTests();
  resetRunsForTests();
  resetResultsForTests();
  resetLastResultsForTests();
  await closeRunsForTests();
  await new Promise((resolve) => (indexedDB.deleteDatabase(SHEETS_DB).onsuccess = resolve));
  await new Promise((resolve) => (indexedDB.deleteDatabase(RUNS_DB).onsuccess = resolve));
});

describe("sheet row identity across delete and reimport", () => {
  it("retries restoring saved results after an import temporarily empties the sheet", async () => {
    editSheet("r", fill(["item"], [["alice"]], null));
    await sheetsSaved();
    const sheet = (await openSheet("r"))!;
    const runId = await sendSheet("r");
    resetResultsForTests();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const reading = new Promise<void>((resolve) => { entered = resolve; });
    const original = runStorage.readRun;
    vi.spyOn(runStorage, "readRun").mockImplementation(async (id) => {
      entered();
      await gate;
      return original(id);
    });
    const first = loadLastResults("r", 1, sheet.sheetId);
    await reading;
    const imported = await landSheets(new Map(), ["r"]);
    release();
    expect(await first).toBeNull();
    imported.undo(() => true);
    expect((await loadLastResults("r", 1, sheet.sheetId))?.runId).toBe(runId);
    expect(resultsOf("r").size).toBe(1);
  });
  it("retries for a competing caller after an interrupted read, without losing a newer lookup", async () => {
    editSheet("r", fill(["item"], [["alice"]], null));
    await sheetsSaved();
    const sheet = (await openSheet("r"))!;
    const runId = await sendSheet("r");
    resetResultsForTests();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const reading = new Promise<void>((resolve) => { entered = resolve; });
    const original = runStorage.readRun;
    const spy = vi.spyOn(runStorage, "readRun").mockImplementationOnce(async (id) => {
      entered();
      await gate;
      return original(id);
    });
    const first = loadLastResults("r", 1, sheet.sheetId);
    await reading;
    const imported = await landSheets(new Map(), ["r"]);
    release();
    await first;
    imported.undo(() => true);
    const [a, b] = await Promise.all([loadLastResults("r", 1, sheet.sheetId), loadLastResults("r", 1, sheet.sheetId)]);
    expect([a?.runId, b?.runId]).toEqual([runId, runId]);
    expect(spy).toHaveBeenCalledTimes(2);
  });
  it("allows a failed storage read to be retried", async () => {
    editSheet("r", fill(["item"], [["alice"]], null));
    await sheetsSaved();
    const sheet = (await openSheet("r"))!;
    const runId = await sendSheet("r");
    resetResultsForTests();
    vi.spyOn(runStorage, "readRun").mockRejectedValueOnce(new Error("storage unavailable"));
    expect(await loadLastResults("r", 1, sheet.sheetId)).toBeNull();
    expect((await loadLastResults("r", 1, sheet.sheetId))?.runId).toBe(runId);
  });
  it("retries for a caller waiting on a failed read", async () => {
    editSheet("r", fill(["item"], [["alice"]], null));
    await sheetsSaved();
    const sheet = (await openSheet("r"))!;
    const runId = await sendSheet("r");
    resetResultsForTests();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const reading = new Promise<void>((resolve) => { entered = resolve; });
    const spy = vi.spyOn(runStorage, "readRun").mockImplementationOnce(async () => {
      entered();
      await gate;
      throw new Error("storage unavailable");
    });
    const first = loadLastResults("r", 1, sheet.sheetId);
    await reading;
    const waiting = loadLastResults("r", 1, sheet.sheetId);
    release();
    expect(await first).toBeNull();
    expect((await waiting)?.runId).toBe(runId);
    expect(spy).toHaveBeenCalledTimes(2);
  });
  it("keeps an in-flight result when deleting all rows is undone", async () => {
    editSheet("r", fill(["item"], [["alice"]], null));
    await sheetsSaved();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    server.gate = () => gate;
    const sheet = (await openSheet("r"))!;
    const { job } = sheetRun(sheet, "all", resultsOf("r"), { def: reqDef("r"), env: null, scriptVars: {} });
    startRun(job!, { ask: false });
    const imported = await landSheets(new Map(), ["r"]);
    release();
    await vi.waitFor(() => view("r").savedRunId ?? expect.fail("not saved yet"));
    imported.undo(() => true);
    expect(resultsOf("r").size).toBe(1);
  });

  it("keeps the result when storage refuses the temporary empty sheet", async () => {
    editSheet("r", fill(["item"], [["alice"]], null));
    expect(await sheetsSaved()).toBe(true);
    let release!: () => void;
    server.gate = () => new Promise<void>((resolve) => { release = resolve; });
    const sheet = (await openSheet("r"))!;
    const { job } = sheetRun(sheet, "all", resultsOf("r"), { def: reqDef("r"), env: null, scriptVars: {} });
    startRun(job!, { ask: false });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    const refusal = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    const imported = await landSheets(new Map(), ["r"]);
    expect(await imported.stored).toBe(false);
    refusal.mockRestore();
    release();
    await vi.waitFor(() => view("r").savedRunId ?? expect.fail("not saved yet"));
    imported.undo(() => true);
    expect(resultsOf("r").size).toBe(1);
    expect(await sheetsSaved()).toBe(true);
  });

  it("does not resurrect results after an imported sheet is removed while its run is in flight", async () => {
    const imported = await landSheets(new Map([["r", fill(["item"], [["alice"]], null)]]));
    expect(await imported.stored).toBe(true);
    let release!: () => void;
    server.gate = () => new Promise<void>((resolve) => { release = resolve; });
    const sheet = (await openSheet("r"))!;
    const { job } = sheetRun(sheet, "all", resultsOf("r"), { def: reqDef("r"), env: null, scriptVars: {} });
    startRun(job!, { ask: false });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    imported.undo(() => false);
    release();
    await vi.waitFor(() => view("r").savedRunId ?? expect.fail("not saved yet"));
    expect(resultsOf("r").size).toBe(0);
    expect(await openSheet("r")).toBeNull();
  });
  it("does not pair unrelated rows after permanent delete, 30-day eviction, and reimport with the same request id", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();

    editSheet("r", fill(["item"], [["alice"], ["bob"]], { fileName: "people.csv", csvId: "v1:people" }));
    await sheetsSaved();
    server.status = () => 200;
    const oldRunId = await sendSheet("r");
    const oldRun = (await getRun(oldRunId))!;
    const oldSaved = (await readRun(oldRunId))!;
    expect(oldRun.entries.map((e) => e.rowId)).toEqual([1, 2]);

    // Permanently delete the request and let its 30-day sheet retention expire.
    libraryStore.update((now) => ({ ...now, collections: remove(now.collections, "r") }));
    await restartSheets();
    vi.setSystemTime(start + 31 * DAY);
    await restartSheets();

    // Reimport the same request id with completely unrelated rows.
    setLibrary("r");
    const landed = await landSheets(new Map([["r", fill(["item"], [["order-100"], ["order-200"]], { fileName: "orders.csv", csvId: "v1:orders" })]]));
    expect(await landed.stored).toBe(true);
    server.status = () => 500;
    const newRunId = await sendSheet("r");
    const newRun = (await getRun(newRunId))!;
    const newSaved = (await readRun(newRunId))!;

    const cmp = compareRuns(oldRun, newRun);
    expect(cmp.compared).toBe(0);
    expect(cmp.changes.filter((c) => c.kind === "missing")).toHaveLength(2);
    expect(cmp.changes.filter((c) => c.kind === "new")).toHaveLength(2);
    expect(cmp.warnings).toContain("The rows were replaced between these runs, so they are not matched.");

    const any = compareAnyRuns(oldSaved, newSaved);
    expect(any.compared).toBe(0);
    expect(any.changes.filter((c) => c.kind === "missing")).toHaveLength(2);
    expect(any.changes.filter((c) => c.kind === "new")).toHaveLength(2);
    expect(any.warnings).toContain("The rows were replaced between these runs, so they are not matched.");
  });

  it("does not pair unrelated rows after import Undo removes a brand-new sheet and new rows are added later", async () => {
    const landed = await landSheets(new Map([["r", fill(["item"], [["alice"]], { fileName: "people.csv", csvId: "v1:people" })]]));
    expect(await landed.stored).toBe(true);
    server.status = () => 200;
    const oldRunId = await sendSheet("r");

    landed.undo(() => false);
    await sheetsSaved();
    await restartSheets();

    const again = await landSheets(new Map([["r", fill(["item"], [["order-100"]], { fileName: "orders.csv", csvId: "v1:orders" })]]));
    expect(await again.stored).toBe(true);
    server.status = () => 500;
    const newRunId = await sendSheet("r");

    const cmp = compareRuns((await getRun(oldRunId))!, (await getRun(newRunId))!);
    expect(cmp.compared).toBe(0);
    expect(cmp.changes.map((c) => c.kind).sort()).toEqual(["missing", "new"]);
    expect(cmp.warnings).toContain("The rows were replaced between these runs, so they are not matched.");
  });

  it("preserves valid comparisons across edits, legacy runs, and same-CSV reimport, and omits sheetId from file export", async () => {
    editSheet("r", fill(["item"], [["alice"], ["bob"]], { fileName: "people.csv", csvId: "v1:people" }));
    await sheetsSaved();
    await restartSheets();
    const sheet = (await openSheet("r"))!;
    expect(sheet.sheetId).toBeTruthy();
    expect(toFileSheet(sheet)).not.toHaveProperty("sheetId");

    server.status = (p) => (p === "/bob" ? 500 : 200);
    const firstId = await sendSheet("r");
    const first = (await getRun(firstId))!;
    expect(first.sheetId).toBe(sheet.sheetId);

    editSheet("r", (s) => setCell(s, 2 as RowId, 0, "bobby"));
    await sheetsSaved();
    server.status = () => 200;
    const editedId = await sendSheet("r");
    const edited = (await getRun(editedId))!;
    expect(edited.sheetId).toBe(sheet.sheetId);
    const editedCmp = compareRuns(first, edited);
    expect(editedCmp.compared).toBe(2);
    expect(editedCmp.changes.map((c) => [c.key, c.kind])).toEqual([["2", "fix"]]);

    // Legacy pre-fix run without sheetId: compares with another legacy run by rowId,
    // but does NOT pair recycled rowIds with a newly recreated sheet that has a sheetId.
    const legacyBase = { ...first, sheetId: undefined };
    const legacyCur = { ...edited, sheetId: undefined };
    expect(compareRuns(legacyBase, legacyCur).compared).toBe(2);
    const otherSheetRun = { ...edited, sheetId: "new-sheet-after-eviction", csvId: "v1:orders" };
    expect(compareRuns(legacyBase, otherSheetRun).compared).toBe(0);

    // Same CSV identity on a recreated sheet falls back to row number, with a warning.
    const sameCsvRecreated = { ...first, id: "recreated", sheetId: "new-sheet-same-csv" };
    const warning = "These runs used different sheet instances. Their row identities are not shared, so rows are matched by row number even though the CSV data matches.";
    expect(compareRuns(first, sameCsvRecreated)).toMatchObject({ compared: 2, changes: [], warnings: [warning] });
    const saved = (await readRun(firstId))!;
    if (saved.head.kind !== "csv") throw new Error("Expected CSV run");
    const recreated = { ...saved, head: { ...saved.head, run: { ...saved.head.run, sheetId: "new-sheet-same-csv", urlTemplate: "https://other.test/{{item}}" } } };
    const compared = compareAnyRuns(saved, recreated);
    expect(compared.compared).toBe(2);
    expect(compared.warnings).toContain(warning);
    expect(compared.warnings).toContain("The runs were made with different request URLs or methods, so differences may come from the request itself.");
  });

  it("does not write old-run rerun results into a recreated sheet with recycled row IDs", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();

    editSheet("r", fill(["item"], [["alice"], ["bob"]], { fileName: "people.csv", csvId: "v1:people" }));
    await sheetsSaved();
    server.status = () => 500;
    const oldRunId = await sendSheet("r");
    const oldSaved = (await readRun(oldRunId))!;
    const oldRun = (await getRun(oldRunId))!;

    // Permanently delete and recreate the same request id with unrelated rows.
    libraryStore.update((now) => ({ ...now, collections: remove(now.collections, "r") }));
    await restartSheets();
    vi.setSystemTime(start + 31 * DAY);
    await restartSheets();
    setLibrary("r");
    const landed = await landSheets(new Map([["r", fill(["item"], [["order-100"], ["order-200"]], { fileName: "orders.csv", csvId: "v1:orders" })]]));
    expect(await landed.stored).toBe(true);
    resetResultsForTests();
    resetRunsForTests();

    const plan = planRerun(oldSaved, libraryStore.get(), [], null);
    expect(plan.canRun).toBe(true);
    server.status = () => 200;
    startRun(plan.buildJob!(), { ask: false });
    const rerunId = await vi.waitFor(() => view("r").savedRunId ?? expect.fail(view("r").saveError ?? "not saved yet"), { timeout: 4000 });
    const rerun = (await getRun(rerunId))!;

    // The rerun itself still belongs to the old sheet instance and compares cleanly with the old run,
    // but must NOT populate the recreated sheet's live results map.
    expect(rerun.sheetId).toBe(oldRun.sheetId);
    expect(compareRuns(oldRun, rerun).compared).toBe(2);
    expect(resultsOf("r").size).toBe(0);
  });

  it("does not restore old sheet results onto a recreated sheet via loadLastResults", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();

    editSheet("r", fill(["item"], [["alice"], ["bob"]], { fileName: "people.csv", csvId: "v1:people" }));
    await sheetsSaved();
    server.status = () => 200;
    await sendSheet("r");

    // Delete, expire, and recreate with unrelated rows.
    libraryStore.update((now) => ({ ...now, collections: remove(now.collections, "r") }));
    await restartSheets();
    vi.setSystemTime(start + 31 * DAY);
    await restartSheets();
    setLibrary("r");
    const landed = await landSheets(new Map([["r", fill(["item"], [["order-100"], ["order-200"]], { fileName: "orders.csv", csvId: "v1:orders" })]]));
    expect(await landed.stored).toBe(true);
    const recreated = (await openSheet("r"))!;
    resetResultsForTests();

    const restored = await loadLastResults("r", 2, recreated.sheetId);
    expect(restored).toBeNull();
    expect(resultsOf("r").size).toBe(0);
  });

  it("restores saved results for the same sheet instance via loadLastResults and deletes only matching sheetId in IndexedDB", async () => {
    editSheet("r", fill(["item"], [["alice"], ["bob"]], { fileName: "people.csv", csvId: "v1:people" }));
    await sheetsSaved();
    const sheet = (await openSheet("r"))!;
    const runId = await sendSheet("r");
    resetResultsForTests();

    const restored = await loadLastResults("r", 2, sheet.sheetId);
    expect(restored?.runId).toBe(runId);
    expect(resultsOf("r").size).toBe(2);

    const db = await openSheets(() => {});
    try {
      expect(await deleteSheetIfMatches(db, "r", "different-sheet-id")).toBe(false);
      expect(await deleteSheetIfMatches(db, "r", undefined)).toBe(false);
      expect((await openSheet("r"))?.sheetId).toBe(sheet.sheetId);
      expect(await deleteSheetIfMatches(db, "r", sheet.sheetId)).toBe(true);
    } finally {
      db.close();
    }
    await restartSheets();
    expect(await openSheet("r")).toBeNull();
  });

  it("does not let an in-flight run write late results into a recreated sheet", async () => {
    const landed = await landSheets(new Map([["r", fill(["item"], [["alice"]], { fileName: "people.csv", csvId: "v1:people" })]]));
    expect(await landed.stored).toBe(true);

    let release!: () => void;
    const wait = new Promise<void>((resolve) => (release = resolve));
    server.gate = () => wait;
    const oldSheet = (await openSheet("r"))!;
    const { job } = sheetRun(oldSheet, "all", resultsOf("r"), { def: reqDef("r"), env: null, scriptVars: {} });
    startRun(job!, { ask: false });

    // Remove the first sheet via import Undo and recreate a brand new sheet with the same request id.
    landed.undo(() => false);
    const recreated = await landSheets(new Map([["r", fill(["item"], [["order-100"]], { fileName: "orders.csv", csvId: "v1:orders" })]]));
    expect(await recreated.stored).toBe(true);
    const newSheet = (await openSheet("r"))!;
    expect(newSheet.sheetId).not.toBe(oldSheet.sheetId);

    // Let the old in-flight run finish and save.
    release();
    await vi.waitFor(() => view("r").savedRunId ?? expect.fail(view("r").saveError ?? "not saved yet"), { timeout: 4000 });
    expect(resultsOf("r").size).toBe(0);
  });

  it("does not lose a newly recreated sheet when an earlier import Undo removal runs concurrently", async () => {
    const landed = await landSheets(new Map([["r", fill(["item"], [["alice"]], { fileName: "people.csv", csvId: "v1:people" })]]));
    expect(await landed.stored).toBe(true);
    const oldSheet = (await openSheet("r"))!;

    // Trigger Undo removal (fire-and-forget async delete) and immediately recreate the sheet for the same request id.
    landed.undo(() => false);
    const recreated = await landSheets(new Map([["r", fill(["item"], [["order-100"]], { fileName: "orders.csv", csvId: "v1:orders" })]]));
    expect(await recreated.stored).toBe(true);
    const newSheet = (await openSheet("r"))!;
    expect(newSheet.sheetId).not.toBe(oldSheet.sheetId);

    // Flush and restart: the recreated sheet must still exist in IndexedDB.
    await new Promise((resolve) => setTimeout(resolve, 25));
    await sheetsSaved();
    await restartSheets();
    const after = await openSheet("r");
    expect(after?.sheetId).toBe(newSheet.sheetId);
    expect(after?.order).toEqual([1]);
  });
});
