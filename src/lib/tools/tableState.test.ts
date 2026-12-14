import { describe, expect, it } from "vitest";
import { parseRecords } from "../csv";
import { ariaSort, cycleSort, FILTER_ROWS_ABOVE, hasFilter, initialTableState, moreLabel, orderRows, ROW_WINDOW, setQuery, showMore, tableText, windowRows, type SortKey, type TableUiState } from "./tableState";
import { sortKey } from "./view";

const ui = (over: Partial<TableUiState> = {}): TableUiState => ({ ...initialTableState(), ...over });

function column(values: unknown[], format: Parameters<typeof sortKey>[1] = "text") {
  return { rows: values.map((v) => [v === null || v === undefined || v === "" ? "—" : String(v)]), keys: values.map((v): SortKey[] => [sortKey(v, format)]) };
}

function sorted(values: unknown[], dir: "asc" | "desc", format: Parameters<typeof sortKey>[1] = "text"): string[] {
  const { rows, keys } = column(values, format);
  return orderRows(rows, keys, { query: "", sort: { column: 0, dir } }).map((i) => rows[i][0]);
}

describe("sorting by a heading", () => {
  it("goes ascending, then descending, then back to response order", () => {
    let s = ui();
    s = cycleSort(s, 1);
    expect(s.sort).toEqual({ column: 1, dir: "asc" });
    s = cycleSort(s, 1);
    expect(s.sort).toEqual({ column: 1, dir: "desc" });
    s = cycleSort(s, 1);
    expect(s.sort).toBeUndefined();
    expect("sort" in s).toBe(false);
  });

  it("starts another column at ascending, and goes back to the first window", () => {
    const s = cycleSort(ui({ shown: 300, sort: { column: 0, dir: "desc" } }), 2);
    expect(s).toEqual({ sort: { column: 2, dir: "asc" }, shown: ROW_WINDOW, query: "" });
  });

  it("sets aria-sort on the sorted heading only", () => {
    const s = ui({ sort: { column: 1, dir: "desc" } });
    expect([0, 1, 2].map((c) => ariaSort(s, c))).toEqual(["none", "descending", "none"]);
    expect(ariaSort(cycleSort(ui(), 0), 0)).toBe("ascending");
    expect(ariaSort(ui(), 0)).toBe("none");
  });

  it("keeps response order with no sort", () => {
    const { rows, keys } = column([3, 1, 2]);
    expect(orderRows(rows, keys, { query: "" })).toEqual([0, 1, 2]);
  });
});

describe("how cells compare", () => {
  it("sorts numbers by value, not as text", () => {
    expect(sorted([10, 9, 100, 1], "asc")).toEqual(["1", "9", "10", "100"]);
    expect(sorted([10, 9, 100, 1], "desc")).toEqual(["100", "10", "9", "1"]);
  });

  it("sorts numeric-looking strings as numbers", () => {
    expect(sorted(["10", "9", "100.5", "-2", " 3 "], "asc")).toEqual(["-2", " 3 ", "9", "10", "100.5"]);
  });

  it("sorts ISO dates and date-times by time, whatever the zone", () => {
    const iso = ["2024-03-01", "2023-12-31T23:30:00Z", "2024-01-15T08:00:00+05:00", "2023-12-31"];
    expect(sorted(iso, "asc")).toEqual(["2023-12-31", "2023-12-31T23:30:00Z", "2024-01-15T08:00:00+05:00", "2024-03-01"]);
  });

  it("sorts a date column that holds epoch seconds and milliseconds by time", () => {
    expect(sorted([1609459200, 1577836800000], "asc", "date")).toEqual(["1577836800000", "1609459200"]);
  });

  it("sorts text without regard to case, and item 2 before item 10", () => {
    expect(sorted(["banana", "Apple", "cherry"], "asc")).toEqual(["Apple", "banana", "cherry"]);
    expect(sorted(["item 10", "item 2", "Item 1"], "asc")).toEqual(["Item 1", "item 2", "item 10"]);
  });

  it("puts numbers before text in a mixed column", () => {
    expect(sorted(["n/a", 5, "abc", 2], "asc")).toEqual(["2", "5", "abc", "n/a"]);
  });

  it("keeps empty cells last whichever way it sorts", () => {
    expect(sorted([2, null, 1, "", 3], "asc")).toEqual(["1", "2", "3", "—", "—"]);
    expect(sorted([2, null, 1, "", 3], "desc")).toEqual(["3", "2", "1", "—", "—"]);
  });

  it("keeps equal cells in response order", () => {
    const rows = [["a", "1"], ["b", "1"], ["c", "0"]];
    const keys = rows.map((r) => r.map((c) => sortKey(c)));
    expect(orderRows(rows, keys, { query: "", sort: { column: 1, dir: "asc" } })).toEqual([2, 0, 1]);
    expect(orderRows(rows, keys, { query: "", sort: { column: 1, dir: "desc" } })).toEqual([0, 1, 2]);
  });
});

describe("sort keys", () => {
  it("reads a cell by what it is", () => {
    expect(sortKey(null)).toBeNull();
    expect(sortKey("")).toBeNull();
    expect(sortKey(7)).toBe(7);
    expect(sortKey("7.5")).toBe(7.5);
    expect(sortKey("2024-01-02")).toBe(new Date(2024, 0, 2).getTime());
    expect(sortKey("abc")).toBe("abc");
    expect(sortKey("0x10")).toBe("0x10");
    expect(sortKey("1e3")).toBe("1e3");
    expect(sortKey(true)).toBe("true");
    expect(sortKey({ a: 1 })).toBe('{"a":1}');
  });
});

describe("the filter box", () => {
  it("shows whenever there are more than 10 rows", () => {
    expect(FILTER_ROWS_ABOVE).toBe(10);
    expect(hasFilter(10)).toBe(false);
    expect(hasFilter(11)).toBe(true);
  });

  it("filters every row, not only the window, and keeps the numbers of the whole list", () => {
    const rows = Array.from({ length: 300 }, (_, i) => [`row ${i}`, i % 50 === 0 ? "special" : "plain"]);
    const keys = rows.map((r) => r.map((c) => sortKey(c)));
    expect(orderRows(rows, keys, { query: "SPECIAL" })).toEqual([0, 50, 100, 150, 200, 250]);
  });

  it("ignores the query when the table is too small for a filter box", () => {
    const { rows, keys } = column([1, 2, 3]);
    expect(orderRows(rows, keys, { query: "zzz" })).toEqual([0, 1, 2]);
  });

  it("sorts what is left after filtering", () => {
    const rows = Array.from({ length: 20 }, (_, i) => [i % 2 === 0 ? "even" : "odd", String(i)]);
    const keys = rows.map((r) => r.map((c) => sortKey(c)));
    const order = orderRows(rows, keys, { query: "even", sort: { column: 1, dir: "desc" } });
    expect(order).toEqual([18, 16, 14, 12, 10, 8, 6, 4, 2, 0]);
  });

  it("goes back to the first window when the text changes", () => {
    expect(setQuery(ui({ shown: 400 }), "ab")).toEqual({ shown: ROW_WINDOW, query: "ab" });
  });
});

describe("the window", () => {
  const order = Array.from({ length: 250 }, (_, i) => i);

  it("draws 100 rows at first and says how many are left", () => {
    expect(initialTableState().shown).toBe(100);
    const w = windowRows(order, initialTableState().shown);
    expect(w.ids).toHaveLength(100);
    expect(w.ids[99]).toBe(99);
    expect(w.left).toBe(150);
    expect(moreLabel(w.left)).toBe("Show 100 more (150 left)");
  });

  it("grows the window to the picked row, so a pick past the first 100 is still drawn", () => {
    const w = windowRows(order, 100, 180);
    expect(w.ids).toHaveLength(181);
    expect(w.ids.at(-1)).toBe(180);
    expect(w.left).toBe(69);
    expect(windowRows(order, 100, 5).ids).toHaveLength(100);
    expect(windowRows(order, 100, null).ids).toHaveLength(100);
  });

  it("adds 100 at a time and ends with what is left", () => {
    const w2 = windowRows(order, showMore(showMore(initialTableState().shown)));
    expect(w2.ids).toHaveLength(250);
    expect(w2.left).toBe(0);
    expect(moreLabel(50)).toBe("Show 50 more (50 left)");
  });

  it("applies after filtering and sorting", () => {
    const rows = Array.from({ length: 500 }, (_, i) => [String(i)]);
    const keys = rows.map((r) => r.map((c) => sortKey(c)));
    const all = orderRows(rows, keys, { query: "", sort: { column: 0, dir: "desc" } });
    const w = windowRows(all, 100);
    expect(w.ids[0]).toBe(499);
    expect(w.ids[99]).toBe(400);
    expect(w.left).toBe(400);
  });

  it("is whole for a short list", () => {
    expect(windowRows([0, 1, 2], 100)).toEqual({ ids: [0, 1, 2], left: 0 });
  });
});

describe("Copy as CSV and TSV", () => {
  const table = {
    columns: ["Name", "Note"],
    rows: [["Bob", 'say "hi"'], ["Ann", "—"], ["Cy", "a, b"]],
    sortKeys: [["Bob", "x"], ["Ann", null], ["Cy", "z"]] as SortKey[][],
  };

  it("writes every row in response order, a dash as empty, with quoting", () => {
    expect(tableText(table, ui(), ",")).toBe('Name,Note\nBob,"say ""hi"""\nAnn,\nCy,"a, b"');
  });

  it("follows the sort, and takes the tab as the separator for TSV", () => {
    expect(tableText(table, ui({ sort: { column: 0, dir: "asc" } }), "\t")).toBe('Name\tNote\nAnn\t\nBob\t"say ""hi"""\nCy\ta, b');
  });

  it("is every filtered and sorted row, not just the window", () => {
    const rows = Array.from({ length: 250 }, (_, i) => [`n${i}`, String(i)]);
    const keys = rows.map((r) => r.map((c) => sortKey(c)));
    const text = tableText({ columns: ["a", "b"], rows, sortKeys: keys }, ui({ shown: 100, sort: { column: 1, dir: "desc" } }), ",");
    const records = parseRecords(text, ",");
    expect(records).toHaveLength(251);
    expect(records[1]).toEqual(["n249", "249"]);
    const filtered = parseRecords(tableText({ columns: ["a", "b"], rows, sortKeys: keys }, ui({ query: "n24" }), ","), ",");
    expect(filtered.map((r) => r[0])).toEqual(["a", "n24", ...Array.from({ length: 10 }, (_, i) => `n24${i}`)]);
  });

  it("is only the headings for no rows", () => {
    expect(tableText({ columns: ["a", "b"], rows: [], sortKeys: [] }, ui(), ",")).toBe("a,b");
  });

  it("guards a cell or heading a spreadsheet would run as a formula, as saved reports do", () => {
    const cells = ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "plain", "a=b"];
    const text = tableText({ columns: ["@status", "ok"], rows: cells.map((c) => [c, "—"]), sortKeys: cells.map(() => [null]) }, ui(), ",");
    expect(parseRecords(text, ",").map((r) => r[0])).toEqual(["'@status", "'=1+1", "'+1", "'-1", "'@SUM(A1)", "'\t=1", "plain", "a=b"]);
  });
});
