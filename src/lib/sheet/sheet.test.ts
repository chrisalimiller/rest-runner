import { describe, expect, it } from "vitest";
import { DEFAULT_BATCH_OPTIONS } from "../batch";
import { parseCsv } from "../csv";
import { SECRET_MASK } from "../secrets";
import { addColumn, addRows, appendTable, blockHasHeader, clearSheet, columnNameProblem, deleteColumn, deleteRows, emptySheet, moveRows, parseBlock, pasteBlock, renameColumn, replaceRows, rowOf, rowsOf, setCell, type RowId, type Sheet } from "./sheet";

const table = (columns: string[], rows: string[][]) => ({ columns, rows, source: { fileName: "people.csv", csvId: "v1" } });
const people = () => replaceRows(emptySheet("r", DEFAULT_BATCH_OPTIONS), table(["name", "city"], [["Ann", "Oslo"], ["Bo", "Rome"], ["Cy", "Lima"]]));
const cells = (s: Sheet) => rowsOf(s).map((r) => s.columns.map((_, i) => r.cells[i] ?? ""));
const ids = (s: Sheet) => [...s.order] as number[];
const id = (n: number) => n as RowId;

describe("an edit changes only its own rows", () => {
  it("a cell gives one row a new identity, and the same value none", () => {
    const before = people();
    const after = setCell(before, id(2), 1, "Bern");
    expect(cells(after)).toEqual([["Ann", "Oslo"], ["Bo", "Bern"], ["Cy", "Lima"]]);
    expect([1, 2, 3].map((n) => rowOf(after, id(n)) === rowOf(before, id(n)))).toEqual([true, false, true]);
    expect(cells(before)[1][1]).toBe("Rome");
    expect(setCell(after, id(2), 1, "Bern")).toBe(after);
    expect(setCell(after, id(9), 1, "x")).toBe(after);
  });

  it("a column at the end leaves every row alone, and one in between does not", () => {
    const before = people();
    expect(addColumn(before, "zip").chunks).toBe(before.chunks);
    const between = addColumn(before, "zip", 1);
    expect(between.columns.map((c) => c.name)).toEqual(["name", "zip", "city"]);
    expect(cells(between)[0]).toEqual(["Ann", "", "Oslo"]);
    expect(cells(deleteColumn(between, 0))[0]).toEqual(["", "Oslo"]);
  });
});

describe("row ids", () => {
  it("are not used again after a delete, a clear or a new file", () => {
    let s = deleteRows(people(), [id(3)]);
    s = addRows(s, [["Di"]]);
    expect(ids(s)).toEqual([1, 2, 4]);
    s = addRows(clearSheet(s), [[]]);
    expect(ids(s)).toEqual([5]);
    expect(ids(replaceRows(s, table(["a"], [["1"], ["2"]])))).toEqual([6, 7]);
  });

  it("move with their rows", () => {
    const s = people();
    expect(ids(moveRows(s, [id(3)], id(1)))).toEqual([3, 1, 2]);
    expect(ids(moveRows(s, [id(1), id(2)], null))).toEqual([3, 1, 2]);
    expect(moveRows(s, [id(2)], id(2))).toBe(s);
    expect(moveRows(s, [id(2)], id(3))).toBe(s);
    expect(ids(addRows(s, [["x"]], id(2)))).toEqual([1, 4, 2, 3]);
  });
});

describe("columns", () => {
  it("are named like those of a CSV, also when a name repeats or is empty", () => {
    const names = ["id", " id ", "", "id_2", "__proto__"];
    expect(replaceRows(people(), table(names, [])).columns.map((c) => c.name)).toEqual(parseCsv(names.join(",")).headers);
  });

  it("with the name of a credential are not saved, also after a rename", () => {
    let s = addColumn(people(), "apiKey");
    expect(s.columns.map((c) => c.saved)).toEqual([true, true, false]);
    s = renameColumn(s, 0, "password");
    expect(s.columns[0]).toEqual({ name: "password", saved: false });
    expect(renameColumn(s, 0, "nick").columns[0].saved).toBe(false);
  });

  it("cannot get an empty or taken name", () => {
    const s = people();
    expect(columnNameProblem(s, 0, " ")).toBe("Give the column a name.");
    expect(columnNameProblem(s, 0, " city ")).toBe('There is already a column "city".');
    expect(renameColumn(s, 0, "city")).toBe(s);
    expect(columnNameProblem(s, 0, "name")).toBeNull();
  });
});

describe("a pasted block", () => {
  it("is read as a spreadsheet copies it", () => {
    expect(parseBlock("a\tb\r\nc\td\r\n")).toEqual([["a", "b"], ["c", "d"]]);
    expect(parseBlock('"two\nlines"\t"say ""hi"""\n')).toEqual([["two\nlines", 'say "hi"']]);
    expect(parseBlock('"quoted" word\t"open\nnext')).toEqual([['"quoted" word', '"open'], ["next"]]);
    expect(parseBlock("a\n\nb")).toEqual([["a"], [""], ["b"]]);
    expect(parseBlock("a\t\n\t")).toEqual([["a", ""], ["", ""]]);
    expect(parseBlock("Oslo, Norway")).toEqual([["Oslo, Norway"]]);
    expect(parseBlock("")).toEqual([]);
  });

  it("fills cells and adds the rows and columns it needs", () => {
    const before = people();
    const s = pasteBlock(before, { row: id(3), column: 1 }, [["Paris", "1"], ["Kyiv", "2"]]);
    expect(s.columns.map((c) => c.name)).toEqual(["name", "city", "column3"]);
    expect(cells(s)).toEqual([["Ann", "Oslo", ""], ["Bo", "Rome", ""], ["Cy", "Paris", "1"], ["", "Kyiv", "2"]]);
    expect(rowOf(s, id(1))).toBe(rowOf(before, id(1)));
  });

  it("names the columns of a request without rows from its first row", () => {
    const block = parseBlock("name\tcity\nAnn\tOslo");
    expect(blockHasHeader(block, ["city"])).toBe(true);
    expect(blockHasHeader(block, ["zip"])).toBe(false);
    const s = pasteBlock(emptySheet("r", DEFAULT_BATCH_OPTIONS), { row: null, column: 0, header: true }, block);
    expect([s.columns.map((c) => c.name), ...cells(s)]).toEqual([["name", "city"], ["Ann", "Oslo"]]);
  });

  it("goes down the rows as they are shown, not over hidden ones", () => {
    const s = pasteBlock(people(), { row: id(3), column: 0, shown: [id(3), id(1)] }, [["x"], ["y"], ["z"]]);
    expect(cells(s).map((r) => r[0])).toEqual(["y", "Bo", "x", "z"]);
  });

  it("never brings in a mask as a value", () => {
    const s = pasteBlock(people(), { row: id(1), column: 0 }, [[`Bearer ${SECRET_MASK}`]]);
    expect(rowOf(s, id(1))!.cells[0]).toEqual({ withheld: true });
    expect(setCell(s, id(1), 0, "typed").chunks.get(0)![1]!.cells[0]).toBe("typed");
  });
});

it("a CSV that is added goes to the columns with the same name, and keeps duplicate new columns", () => {
  const s = appendTable(people(), table(["zip", "name", "zip"], [["0150", "Di", "0151"]]));
  expect(s.columns.map((c) => c.name)).toEqual(["name", "city", "zip", "zip_2"]);
  expect(cells(s)[3]).toEqual(["Di", "", "0150", "0151"]);
});
