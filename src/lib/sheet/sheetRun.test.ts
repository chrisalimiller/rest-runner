import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BATCH_OPTIONS } from "../batch";
import { parseCsv } from "../csv";
import { csvIdentity } from "../csvIdentity";
import { newRequest } from "../defaults";
import { newEnvironment, type Environment } from "../environments";
import { compareAnyRuns, compareRuns } from "../runCompare";
import type { Run, RunEntry } from "../run";
import { getRun } from "../runStore";
import { csvItem, csvJob, type CsvView } from "../runs/jobs/csv";
import { resetRunsForTests, watch } from "../runs/registry";
import { closeRunsForTests, readRun } from "../runs/runStore";
import { startRun } from "../runs/startRun";
import { PIECES, RUNS_DB } from "../runs/trim";
import { executeScript } from "../testing/sandbox";
import { installFakeIndexedDb } from "../tools/fakeIndexedDbHelper";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import { readRows } from "./readRows";
import { pickFromResults, resetResultsForTests, resultsOf, rowAnswer, showSavedRun, verdictOf } from "./results";
import { addRows, deleteRows, emptySheet, moveRows, replaceRows, setCell, setColumnSaved, WITHHELD, type RowId, type Sheet } from "./sheet";
import { blockedText, rowsToSend, sheetRun, type Which } from "./sheetRun";
import { filterIds, sortIds } from "./view";

const server = vi.hoisted(() => ({ calls: [] as unknown[], status: (_path: string): number => 200, gate: undefined as (() => Promise<void>) | undefined, size: 0 }));
vi.mock("../http", async (original) => ({
  ...(await original<object>()),
  sendRequest: async (request: PreparedRequest): Promise<SendOutcome> => {
    server.calls.push(structuredClone(request));
    const sentAt = "2026-01-01T00:00:00.000Z";
    const path = decodeURIComponent(new URL(request.url).pathname);
    await server.gate?.();
    const status = server.status(path);
    if (status === 0) return { ok: false, request, sentAt, error: "Synthetic network failure", kind: "connection", durationMs: 1 };
    const body = JSON.stringify({ id: `id of ${path}`, pad: "x".repeat(server.size) });
    return { ok: true, request, sentAt, response: { status, statusText: "", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 1 } };
  },
}));

/** Scripts run here at once: node has no Worker. */
class InlineWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  postMessage({ code, ctx, timeoutMs }: { code: string; ctx: never; timeoutMs: number }) {
    void Promise.resolve(executeScript(code, ctx, timeoutMs)).then((output) => this.onmessage?.({ data: { output } }));
  }
  terminate() {}
}

const id = (n: number) => n as RowId;
const def: RequestDef = { ...newRequest(), id: "r", name: "Person", url: "https://api.test/{{name}}" };
const sheetOf = (columns: string[], rows: string[][], options = DEFAULT_BATCH_OPTIONS) => replaceRows(emptySheet("r", options), { columns, rows, source: null });
const people = () => sheetOf(["name", "age"], [["ann", "9"], ["bo", "10"], ["cy", ""], ["di", "x"]]);
const ctx = (over: Partial<Parameters<typeof sheetRun>[3]> = {}) => ({ def, env: null as Environment | null, scriptVars: {}, ...over });
const view = () => watch(csvItem("r"))!.view as CsvView;
/** Starts it, and resolves with the run's id once it is saved. */
async function run(sheet: Sheet, which: Which = "all", context = ctx()): Promise<string> {
  const { job } = sheetRun(sheet, which, resultsOf("r"), context);
  startRun(job!, { ask: false });
  return ended();
}
const ended = () => vi.waitFor(() => view().savedRunId ?? expect.fail(view().saveError ?? "not saved yet"), { timeout: 4000 });

beforeAll(installFakeIndexedDb);
beforeEach(() => {
  vi.stubGlobal("Worker", InlineWorker);
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
  server.calls = [];
  server.status = () => 200;
  server.gate = undefined;
  server.size = 0;
});
afterEach(async () => {
  vi.restoreAllMocks();
  resetRunsForTests();
  resetResultsForTests();
  await closeRunsForTests();
  await new Promise((resolve) => (indexedDB.deleteDatabase(RUNS_DB).onsuccess = resolve));
});

describe("which rows are sent", () => {
  it("one, some, the failed ones or all, each with its place in the sheet", () => {
    const sheet = moveRows(people(), [id(4)], id(1));
    const failed = new Map([[id(2), { failed: true }], [id(4), { failed: true }], [id(1), { failed: false }], [id(9), { failed: true }]]);
    const sent = (which: Which) => rowsToSend(sheet, which, failed).ids.map((x, i) => [x, rowsToSend(sheet, which, failed).indices[i]]);
    expect(sent("all")).toEqual([[4, 0], [1, 1], [2, 2], [3, 3]]);
    expect(sent("failed")).toEqual([[4, 0], [2, 2]]);
    expect(sent([id(3), id(1), id(3), id(9)])).toEqual([[3, 3], [1, 1]]);
  });

  it("not one with a withheld value: it says which column needs it", () => {
    const sheet = addRows(sheetOf(["name", "apiKey"], [["ann", "k"]]), [["bo", WITHHELD], ["cy", WITHHELD]]);
    const plan = rowsToSend(sheet, "all", new Map());
    expect(plan.rows).toEqual([{ name: "ann", apiKey: "k" }]);
    expect(blockedText(plan.blocked)).toBe("Row 2 needs apiKey again, and 1 more row needs a value.");
    expect(blockedText(plan.blocked.slice(1))).toBe("Row 3 needs apiKey again.");
    expect(sheetRun(sheet, [id(2)], new Map(), ctx()).job).toBeNull();
  });
});

it("a sheet sends exactly what its CSV sent in Batch run, with scripts, an environment and odd names", async () => {
  const csv = '\ufeffname, city ,name,,__proto__\r\nann,"Oslo, N",a2,1,p\r\n"b ""o""",,b2,,z\n\ncy,Rome,c2,3,q,extra\n';
  const odd: RequestDef = {
    ...def,
    method: "POST",
    url: "https://api.test/{{name}}/{{base}}",
    params: [{ id: "p", key: "two", value: "{{name_2}}", enabled: true }],
    headers: [{ id: "h", key: "X-Row", value: "{{row}} {{__proto__}} {{nothing}}", enabled: true }],
    bodyMode: "json",
    body: '{"city":"{{city}}","four":"{{column4}}"}',
    preScript: 'rr.vars.set("row", String(rr.iteration));',
  };
  const env: Environment = { ...newEnvironment("Local"), vars: [{ id: "v", key: "base", value: "v1", enabled: true }, { id: "w", key: "city", value: "not this", enabled: true }] };
  const options = { ...DEFAULT_BATCH_OPTIONS, concurrency: 1 };
  const data = parseCsv(csv);
  startRun(csvJob({ def: odd, options, rules: [], file: { name: "p.csv", data, id: csvIdentity(data) }, rows: data.rows, missing: [] }, env, { left: "over" }), { ask: false });
  const old = await getRun(await ended());
  const was = server.calls;
  expect(was.map((c) => (c as PreparedRequest).headers.find(([k]) => k === "X-Row")![1])).toEqual(["0 p {{nothing}}", "1 z {{nothing}}", "2 q {{nothing}}"]);

  server.calls = [];
  const read = await readRows({ name: "p.csv", size: csv.length, text: async () => csv });
  if (!read.ok) throw new Error(read.reason);
  const now = await getRun(await run(replaceRows(emptySheet("r", options), read.table), "all", { def: odd, env, scriptVars: { left: "over" } }));
  expect(server.calls).toEqual(was);
  // The old run and the new one count as the same data.
  expect([now!.csvId, now!.columns, now!.totalRows]).toEqual([old!.csvId, old!.columns, old!.totalRows]);
  const saved = (r: Run) => r.entries.map(({ rowId: _id, preScript, ...e }) => ({ ...e, preScript: { ...preScript, durationMs: 0 } }));
  expect(saved(now!)).toEqual(saved(old!));
});

describe("a run", () => {
  it("sends the rows as they were when it started, while they are edited", async () => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    server.gate = () => gate;
    let sheet = sheetOf(["name"], [["ann"], ["bo"], ["cy"]], { ...DEFAULT_BATCH_OPTIONS, concurrency: 1 });
    const { job } = sheetRun(sheet, "all", resultsOf("r"), ctx());
    startRun(job!, { ask: false });
    sheet = deleteRows(setCell(sheet, id(2), 0, "changed"), [id(3)]);
    open();
    await ended();
    expect(server.calls.map((c) => (c as PreparedRequest).url)).toEqual(["https://api.test/ann", "https://api.test/bo", "https://api.test/cy"]);
    expect([...resultsOf("r").keys()].sort()).toEqual([1, 2, 3]);
  });

  it("changes only the results of its own rows, and fails a row by HTTP status and transport", async () => {
    server.status = (p) => (p === "/bo" ? 500 : p === "/cy" ? 0 : 200);
    const sheet = people();
    const first = await run(sheet);
    const before = resultsOf("r");
    expect([...before.values()].sort((a, b) => a.index - b.index).map((r) => [r.rowId, r.status, r.failed, verdictOf(r)])).toEqual([[1, "200", false, "Passed"], [2, "500", true, "Expected a status below 400"], [3, "Error", true, "Synthetic network failure"], [4, "200", false, "Passed"]]);
    server.status = () => 200;
    server.calls = [];
    const second = await run(sheet, "failed");
    expect(server.calls).toHaveLength(2);
    const after = resultsOf("r");
    expect([1, 2, 3, 4].map((n) => [after.get(id(n))!.runId === second, after.get(id(n)) === before.get(id(n))])).toEqual([[false, true], [true, false], [true, false], [false, true]]);
    expect(first).not.toBe(second);
  });

  it("holds no answer once it is stored, and reads it from the run", async () => {
    server.size = 5000;
    const runId = await run(people());
    expect(JSON.stringify([view().results, [...resultsOf("r").values()]])).not.toContain("xxxx");
    const answer = await rowAnswer(resultsOf("r").get(id(2))!);
    expect(answer).toMatchObject({ rowId: 2, vars: { name: "bo" } });
    expect(answer!.outcome.ok && answer!.outcome.response.body).toContain("id of /bo");
    expect(await rowAnswer({ runId, index: 99 })).toBeUndefined();
  });

  it("that cannot be stored keeps its answers in memory", async () => {
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value) {
      if (this.name === PIECES) throw new DOMException("full", "QuotaExceededError");
      return put.call(this, value);
    });
    startRun(sheetRun(people(), "all", resultsOf("r"), ctx()).job!, { ask: false });
    await vi.waitFor(() => expect(view().saveError).toContain("could not be saved"), { timeout: 4000 });
    const answer = await rowAnswer(resultsOf("r").get(id(1))!);
    expect(answer!.outcome.ok && answer!.outcome.response.body).toContain("id of /ann");
  });

  it("gets a column that was picked during it and one picked after it, also in the saved run", async () => {
    const rule = (name: string) => ({ id: name, label: name, path: "$.id" });
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    server.gate = async () => void (server.calls.length > 2 && (await gate));
    const sheet: Sheet = { ...people(), captures: [rule("first")], options: { ...DEFAULT_BATCH_OPTIONS, concurrency: 1 } };
    startRun(sheetRun(sheet, "all", resultsOf("r"), ctx()).job!, { ask: false });
    await vi.waitFor(() => expect(server.calls).toHaveLength(3));
    view().addColumn(rule("during"));
    open();
    const runId = await ended();
    await pickFromResults("r", rule("after"));
    const value = { status: "ok", value: "id of /bo" };
    expect(resultsOf("r").get(id(2))!.cells).toMatchObject({ first: value, during: value, after: value });
    const saved = (await getRun(runId))!;
    expect(saved.capture!.columns.map((c) => c.ruleId)).toEqual(["first", "during", "after"]);
    expect(saved.entries[1].captures).toMatchObject([value, value, value]);
    const live = new Map(resultsOf("r"));
    resetResultsForTests();
    showSavedRun("r", (await readRun(runId))!);
    expect(resultsOf("r")).toEqual(live);
  });

  it("withholds unsaved sheet columns (by name or toggled off) from saved runs", async () => {
    const ROW_KEY = "row-only-key-9876";
    const SSN = "999-88-7777";
    const sheet = setColumnSaved(sheetOf(["name", "apiKey", "ssn"], [["ann", ROW_KEY, SSN]]), 2, false);
    const bodyDef: RequestDef = { ...def, method: "POST", url: "https://api.test/{{name}}", bodyMode: "json", body: '{"k":"{{apiKey}}","s":"{{ssn}}"}' };
    const runId = await run(sheet, "all", ctx({ def: bodyDef }));
    const saved = (await getRun(runId))!;
    const serialized = JSON.stringify(saved);
    expect(serialized).not.toContain(ROW_KEY);
    expect(serialized).not.toContain(SSN);
    expect(saved.entries[0].withheld).toEqual(expect.arrayContaining(["apiKey", "ssn"]));
    expect((server.calls[0] as PreparedRequest).body).toBe(`{"k":"${ROW_KEY}","s":"${SSN}"}`);
  });
});

it("an answer that is cut when it is saved stays whole until the app closes, and then says so instead of a wrong value", async () => {
  server.size = 1024 * 1024;
  const runId = await run(people(), [id(1)]);
  await pickFromResults("r", { id: "late", label: "Id", path: "$.id" });
  expect(resultsOf("r").get(id(1))!.cells.late).toEqual({ status: "ok", value: "id of /ann" });
  const { outcome } = (await rowAnswer(resultsOf("r").get(id(1))!))!;
  expect(outcome.ok && outcome.response.body.length).toBeGreaterThan(1024 * 1024);

  resetResultsForTests();
  showSavedRun("r", (await readRun(runId))!);
  await pickFromResults("r", { id: "later", label: "Id", path: "$.id" });
  expect(resultsOf("r").get(id(1))!.cells).toMatchObject({ late: { status: "ok", value: "id of /ann" }, later: { status: "too-large" } });
});

describe("Compare", () => {
  it("finds a row by its id, wherever it is now, and says which were edited", async () => {
    server.status = (p) => (p === "/bo" ? 500 : 200);
    const sheet = people();
    const a = await run(sheet);
    server.status = () => 200;
    const b = await run(addRows(moveRows(deleteRows(setCell(sheet, id(4), 1, "11"), [id(1)]), [id(2)], null), [["ed"]]));
    const [base, current] = [(await getRun(a))!, (await getRun(b))!];
    const c = compareRuns(base, current);
    expect(c.changes.map((x) => [x.key, x.kind, x.index])).toEqual([["1", "missing", 0], ["2", "fix", 2], ["5", "new", 3]]);
    expect(c.warnings).toEqual(["1 row has other values than in the earlier run, so differences may come from those."]);
    const any = compareAnyRuns((await readRun(a))!, (await readRun(b))!);
    expect(any.changes.map((x) => [x.key, x.kind, x.label]).sort()).toEqual([["1", "missing", "Row 1"], ["2", "fix", "Row 3"], ["5", "new", "Row 4"]]);
    expect(any.warnings).toEqual(c.warnings);
  });

  it("goes by row number for an older run, and never pairs different sheet rows when ids do not overlap", async () => {
    const a = (await getRun(await run(people())))!;
    const old: Run = { ...a, entries: a.entries.map(({ rowId: _id, ...e }): RunEntry => e) };
    const replaced: Run = { ...a, csvId: "other", entries: a.entries.map((e) => ({ ...e, rowId: e.rowId! + 100 })) };
    expect(compareRuns(old, a)).toMatchObject({ compared: 4, changes: [], warnings: [] });
    const cmpReplaced = compareRuns(a, replaced);
    expect(cmpReplaced.compared).toBe(0);
    expect(cmpReplaced.changes.filter((c) => c.kind === "missing")).toHaveLength(4);
    expect(cmpReplaced.changes.filter((c) => c.kind === "new")).toHaveLength(4);

    // Deleting row 1 moves row 2 to index 0; comparing a run of row 1 with a run of row 2 must not pair them.
    server.status = () => 500;
    const runOne = await run(people(), [id(1)]);
    server.status = () => 200;
    const runTwo = await run(deleteRows(people(), [id(1)]), [id(2)]);
    const singleCmp = compareRuns((await getRun(runOne))!, (await getRun(runTwo))!);
    expect(singleCmp.compared).toBe(0);
    expect(singleCmp.changes.map((c) => [c.key, c.kind])).toEqual([["1", "missing"], ["2", "new"]]);
    const singleAny = compareAnyRuns((await readRun(runOne))!, (await readRun(runTwo))!);
    expect(singleAny.changes.map((c) => [c.key, c.kind]).sort()).toEqual([["1", "missing"], ["2", "new"]]);
  });
});

it("Compare goes by row number when the same file was loaded again, and says when the rows were replaced by others", async () => {
  const a = (await getRun(await run(people())))!;
  const again: Run = { ...a, entries: a.entries.map((e) => ({ ...e, rowId: e.rowId! + 100 })) };
  const other: Run = { ...again, csvId: "other" };
  expect(compareRuns(a, again)).toMatchObject({ compared: 4, changes: [], warnings: [] });
  const text = "The rows were replaced between these runs, so they are not matched.";
  expect(compareRuns(a, other)).toMatchObject({ compared: 0, warnings: [text] });
  const saved = (await readRun(a.id))!;
  const savedOther = { ...saved, head: { kind: "csv", run: other }, items: other.entries } as unknown as typeof saved;
  expect(compareAnyRuns(saved, savedOther).warnings).toEqual([text]);
  // Two runs of other rows of one sheet: nothing was replaced.
  const [one, rest] = [{ ...a, entries: a.entries.slice(0, 1) }, { ...a, csvId: "edited", entries: a.entries.slice(1) }];
  expect(compareRuns(one, rest).warnings.join()).not.toContain("replaced");
});

describe("the rows shown", () => {
  const sheet = people();
  const results = new Map([[id(1), { failed: true, ms: 30, status: "500" }], [id(3), { failed: false, ms: 200, status: "200" }]]) as unknown as ReturnType<typeof resultsOf>;

  it("are filtered by column and by their last result", () => {
    const shown = (columns: Record<string, string>, last: "" | "failed" | "passed" | "none" = "", exact: string[] = []) => filterIds(sheet, { columns, last }, new Set(exact), results);
    expect(shown({})).toBe(sheet.order);
    expect(shown({ age: "1" })).toEqual([2]);
    expect(shown({ name: "NN" })).toEqual([1]);
    expect(shown({ name: "an" }, "", ["name"])).toEqual([]);
    expect([shown({}, "failed"), shown({}, "passed"), shown({}, "none")]).toEqual([[1], [3], [2, 4]]);
  });

  it("are sorted as numbers where they are, with the empty ones last either way", () => {
    expect(sortIds(sheet, sheet.order, { column: 1, down: false }, results)).toEqual([1, 2, 4, 3]);
    expect(sortIds(sheet, sheet.order, { column: 1, down: true }, results)).toEqual([4, 2, 1, 3]);
    expect(sortIds(sheet, sheet.order, { column: "ms", down: true }, results)).toEqual([3, 1, 2, 4]);
    expect(sortIds(sheet, sheet.order, null, results)).toBe(sheet.order);
  });
});
