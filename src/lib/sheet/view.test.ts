import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BATCH_OPTIONS } from "../batch";
import { newRequest } from "../defaults";
import type { RowResult } from "./results";
import { isEdited } from "./results";
import { addRows, deleteRows, emptySheet, fillCells, replaceRows, rowOf, setCell, withColumns, WITHHELD, withheldRows, type RowId } from "./sheet";
import { toCsv } from "./sheetFile";
import { failedToOpen, firstColumns, OPEN_FAILED, optionsText } from "./sheetView";
import { fewValues, nextShown, sortIds } from "./view";

const id = (n: number) => n as RowId;
const people = replaceRows(emptySheet("r", DEFAULT_BATCH_OPTIONS), { columns: ["name", "city"], rows: [["ann", "Leeds"], ["bo", "York"], ["cy", "Leeds"]], source: null });
const result = (n: number, over: Partial<RowResult> = {}): RowResult => ({ rowId: id(n), runId: "a", index: n - 1, failed: false, status: "200", ms: 5, sentAt: "", vars: {}, cells: {}, ...over });
const results = (...list: RowResult[]) => new Map(list.map((r) => [r.rowId, r]));

beforeEach(() => vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} }));

describe("the rows on screen", () => {
  const leeds = () => [id(1), id(3)];
  it("does not take a row away when an edit makes it leave the filter", () => {
    const first = nextShown(null, people, "leeds", leeds);
    const edited = setCell(people, id(1), 1, "Bath");
    expect(nextShown(first, edited, "leeds", () => [id(3)])).toBe(first);
    expect(nextShown(first, edited, "leeds again", () => [id(3)]).ids).toEqual([3]);
  });
  it("shows an added row, and drops a deleted one", () => {
    const first = nextShown(null, people, "leeds", leeds);
    const next = nextShown(first, deleteRows(addRows(people, [["di", "Hull"]], id(1)), [id(3)]), "leeds", leeds);
    expect(next.ids).toEqual([1, 4]);
  });
  it("is the order of the sheet itself without a filter", () => {
    expect(nextShown(null, people, "", leeds).ids).toBe(people.order);
  });
  it("sorts by a picked value", () => {
    const by = (n: number, value: string) => result(n, { cells: { k: { status: "ok", value } } });
    expect(sortIds(people, people.order, { column: "pick:k", down: true }, results(by(1, "2"), by(2, "10")))).toEqual([2, 1, 3]);
  });
  it("offers the values of a column with few", () => {
    expect(fewValues(people, 1)).toEqual(["Leeds", "York"]);
    expect(fewValues(people, 0, 2)).toBeNull();
  });
});

describe("the failed rows that open", () => {
  it("are the first ten, with those still open and without those closed by hand", () => {
    const shown = Array.from({ length: 30 }, (_, i) => id(i + 1));
    const all = results(...shown.map((n) => result(n, { failed: true, runId: n <= 3 ? "old" : "new" })));
    expect([...failedToOpen(shown, all, new Set([id(2)]), "new")]).toEqual([2, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(OPEN_FAILED).toBe(10);
  });
});

describe("the first columns", () => {
  const def = { ...newRequest(), url: "{{baseUrl}}/people?name={{name}}&city={{city}}" };
  it("are the ones that nothing gives a value", () => expect(firstColumns(def, { baseUrl: "http://x" })).toEqual(["name", "city"]));
  it("are all but the address when everything has a value", () => expect(firstColumns(def, { baseUrl: "http://x", name: "a", city: "b" })).toEqual(["name", "city"]));
  it("join those of the sheet", () => {
    expect(withColumns(people, ["name", "age"]).columns.map((c) => c.name)).toEqual(["name", "city", "age"]);
    expect(withColumns(people, ["name"])).toBe(people);
  });
});

it("tells the options as one sentence", () => {
  expect(optionsText(DEFAULT_BATCH_OPTIONS)).toMatch(/^\d+ at a time · no delay · keep going after a failure$/);
  expect(optionsText({ concurrency: 1, delayMs: 1500, stopOnFailure: true, httpErrorsFail: false })).toBe("1 at a time · 1,500 ms between requests · stop at the first failure · 4xx and 5xx count as passed");
});

it("fills a block with one value, and finds the withheld rows", () => {
  const filled = fillCells(people, [id(1), id(2)], 0, 5, "x");
  expect([1, 2, 3].map((n) => rowOf(filled, id(n))!.cells)).toEqual([["x", "x"], ["x", "x"], ["cy", "Leeds"]]);
  expect(fillCells(filled, [id(1)], 0, 1, "x")).toBe(filled);
  const lacking = addRows(people, [["di", WITHHELD]]);
  expect(withheldRows(lacking)).toEqual([4]);
  expect(withheldRows(setCell(lacking, id(4), 1, "Hull"))).toEqual([]);
});

it("marks a row that was changed after it was sent, but not for a value that was never stored", () => {
  const row = rowOf(people, id(1))!;
  expect(isEdited(result(1, { vars: { name: "ann", city: "Leeds" } }), people, row)).toBe(false);
  expect(isEdited(result(1, { vars: { name: "ann", city: "Bath" } }), people, row)).toBe(true);
  expect(isEdited(result(1, { vars: { name: "ann", city: "" }, withheld: ["city"] }), people, row)).toBe(false);
});

it("exports results next to their rows", () => {
  const answered = results(
    result(1, { vars: { name: "ann", city: "Bath" }, cells: { k: { status: "ok", value: "7" } } }),
    result(2, { vars: { name: "bo", city: "York" }, failed: true, status: "404", why: "Expected a status below 400" }),
  );
  const { text } = toCsv(people, people.order, { results: answered, columns: [{ ruleId: "k", label: "id", path: "$.id" }] });
  expect(text.split("\n")).toEqual(["name,city,status,ms,id,result", "ann,Leeds,200,5,7,Passed · changed since it was sent", "bo,York,404,5,,Expected a status below 400", "cy,Leeds,,,,Not sent yet"]);
});
