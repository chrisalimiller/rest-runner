import { beforeEach, describe, expect, it, vi } from "vitest";
import { dropdownOptions, filterRows, fromRanges, isContiguous, loadSelection, matchingRuns, NO_FILTERS, latestOnly, marksFor, marksKey, saveSelection, rangeIndices, selectionChangeNotice, selectionSpan, toRanges, type RowStatus } from "./rowSelection";

const rows = [
  { name: "Ada", plan: "Pro" },
  { name: "Grace", plan: "Free" },
  { name: "Linus", plan: "Pro" },
  { name: "ada2", plan: "Team" },
];
const statuses = new Map<number, RowStatus>([
  [0, "passed"],
  [1, "failed"],
]);

describe("filterRows", () => {
  it("returns every row with no filters", () => {
    expect(filterRows(rows, NO_FILTERS, new Set(), statuses)).toEqual([0, 1, 2, 3]);
  });
  it("matches text by contains, ignoring case", () => {
    expect(filterRows(rows, { columns: { name: "ADA" }, last: "" }, new Set(), statuses)).toEqual([0, 3]);
  });
  it("matches dropdown columns exactly", () => {
    expect(filterRows(rows, { columns: { plan: "Pro" }, last: "" }, new Set(["plan"]), statuses)).toEqual([0, 2]);
  });
  it("filters by last run, treating unrecorded rows as not run", () => {
    expect(filterRows(rows, { columns: {}, last: "none" }, new Set(), statuses)).toEqual([2, 3]);
    expect(filterRows(rows, { columns: {}, last: "failed" }, new Set(), statuses)).toEqual([1]);
  });
  it("combines filters", () => {
    expect(filterRows(rows, { columns: { plan: "Pro" }, last: "none" }, new Set(["plan"]), statuses)).toEqual([2]);
  });
});

describe("rangeIndices", () => {
  it("is 1-based and inclusive", () => expect(rangeIndices("2", "4", 10)).toEqual([1, 2, 3]));
  it("swaps a backwards range and clamps to the file", () => expect(rangeIndices("12", "0", 10)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]));
  it("is empty for blanks and junk", () => {
    expect(rangeIndices("", "3", 10)).toEqual([]);
    expect(rangeIndices("a", "3", 10)).toEqual([]);
    expect(rangeIndices("15", "20", 10)).toEqual([]);
  });
});

describe("ranges", () => {
  it("round-trips a selection", () => {
    const sel = new Set([0, 1, 2, 7, 9, 10]);
    expect(toRanges(sel)).toEqual([[0, 2], [7, 7], [9, 10]]);
    expect([...fromRanges(toRanges(sel), 11)]).toEqual([0, 1, 2, 7, 9, 10]);
  });
  it("drops rows beyond the file", () => expect([...fromRanges([[3, 99]], 5)]).toEqual([3, 4]));
});

describe("dropdownOptions", () => {
  it("offers a dropdown only for few distinct values", () => {
    expect(dropdownOptions(rows, "plan")).toEqual(["Free", "Pro", "Team"]);
    expect(dropdownOptions(rows, "name", 2)).toBeNull();
  });
});

describe("matchingRuns", () => {
  const run = (csvId: string | undefined, requestId: string | undefined, startedAt: string, csvName = "a.csv") => ({ csvId, csvName, requestId, startedAt });
  it("keeps runs of the same data and request, whatever the file was called, oldest first", () => {
    const got = matchingRuns([run("v1:a", "r1", "2", "renamed.csv"), run("v1:b", "r1", "1"), run("v1:a", "r2", "1"), run("v1:a", "r1", "0")], "v1:a", "r1");
    expect(got.map((r) => r.startedAt)).toEqual(["0", "2"]);
  });
  it("gives no marks from a run saved without an identity", () => {
    expect(matchingRuns([run(undefined, "r1", "1")], "v1:a", "r1")).toEqual([]);
  });
});

it("updates the change notice after the user deselects rows", () => {
  const picker = { name: "data.csv", rowCount: 5 };
  expect(selectionChangeNotice({ ...picker, selectedCount: 5 })).toContain("all rows are selected");
  expect(selectionChangeNotice({ ...picker, selectedCount: 2 })).not.toContain("all rows are selected");
});

describe("remembered selection", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  });
  const picked = (id: string, name: string, count = 5) => {
    const got = loadSelection(id, name, count);
    return [[...got.selected], got.changed];
  };
  const all = [0, 1, 2, 3, 4];

  it("selects every row of a file never seen, without saying it changed", () => {
    expect(picked("v1:a", "data.csv")).toEqual([all, false]);
  });
  it("is used when the contents match, whatever the file is called", () => {
    saveSelection("v1:a", "data.csv", new Set([1, 2]));
    expect(picked("v1:a", "data.csv")).toEqual([[1, 2], false]);
    expect(picked("v1:a", "copy of data.csv")).toEqual([[1, 2], false]);
  });
  it("selects every row and says so when a remembered file has other contents, and keeps the original's", () => {
    saveSelection("v1:a", "data.csv", new Set([1, 2]));
    expect(picked("v1:b", "data.csv")).toEqual([all, true]);
    expect(picked("v1:b", "data.csv")).toEqual([all, false]);
    saveSelection("v1:b", "data.csv", new Set([4]));
    expect(picked("v1:a", "data.csv")).toEqual([[1, 2], false]);
    expect(picked("v1:b", "data.csv")).toEqual([[4], false]);
  });
  it("treats an entry saved before identities existed as changed once, even without a selection edit", () => {
    store.set("rest-runner.batch-selection", JSON.stringify({ "data.csv": { rows: 5, ranges: [[1, 2]] } }));
    expect(picked("v1:a", "data.csv")).toEqual([all, true]);
    expect(picked("v1:a", "data.csv")).toEqual([all, false]);
    expect(picked("v1:a", "data.csv")).toEqual([all, false]);
    saveSelection("v1:a", "data.csv", new Set([3]));
    expect(Object.keys(JSON.parse(store.get("rest-runner.batch-selection")!))).toEqual(["v1:a"]);
    expect(picked("v1:a", "data.csv")).toEqual([[3], false]);
  });
  it("remembers the last 50 files", () => {
    for (let i = 0; i < 51; i++) saveSelection(`v1:${i}`, `${i}.csv`, new Set([0]));
    expect(picked("v1:0", "0.csv")).toEqual([all, false]);
    expect(picked("v1:50", "50.csv")).toEqual([[0], false]);
  });
});

describe("marksFor", () => {
  const loaded = { key: marksKey("v1:a", "r1"), statuses: new Map<number, RowStatus>([[0, "failed"]]) };
  it("shows marks only for the data and request they were read for", () => {
    expect(marksFor(loaded, marksKey("v1:a", "r1")).size).toBe(1);
    expect(marksFor(loaded, marksKey("v1:b", "r1")).size).toBe(0);
    expect(marksFor(loaded, marksKey("v1:a", "r2")).size).toBe(0);
    expect(marksFor(null, marksKey("v1:a", "r1")).size).toBe(0);
  });
});

describe("latestOnly", () => {
  it("lets only the last file picked through, whichever is read first", async () => {
    const pick = latestOnly();
    const applied: string[] = [];
    const read = async (name: string, ms: number) => {
      const isLatest = pick();
      await new Promise((r) => setTimeout(r, ms));
      if (isLatest()) applied.push(name);
    };
    await Promise.all([read("slow first", 20), read("second", 1)]);
    expect(applied).toEqual(["second"]);
  });
});

describe("selectionSpan", () => {
  it("is null for nothing selected", () => expect(selectionSpan(new Set())).toBeNull());
  it("gives 1-based first and last rows", () => expect(selectionSpan(new Set([15, 16, 39]))).toEqual({ lo: 16, hi: 40 }));
  it("knows whether the rows are one unbroken run", () => {
    expect(isContiguous(new Set([3, 4, 5]))).toBe(true);
    expect(isContiguous(new Set([3, 5]))).toBe(false);
    expect(isContiguous(new Set())).toBe(true);
  });
});
