import { describe, expect, it } from "vitest";
import { checkCsvFile, parseCsv, parseRecords, readCsv, writeRecords } from "./csv";

describe("parseCsv", () => {
  it("parses a simple file", () => {
    const d = parseCsv("id,name\n1,Ann\n2,Bob\n");
    expect(d.headers).toEqual(["id", "name"]);
    expect(d.rows).toEqual([
      { id: "1", name: "Ann" },
      { id: "2", name: "Bob" },
    ]);
    expect(d.warnings).toEqual([]);
  });

  it("handles quotes, escaped quotes, delimiters and newlines inside quotes, CRLF and BOM", () => {
    const d = parseCsv('﻿id,note\r\n1,"a, b"\r\n2,"say ""hi"""\r\n3,"line1\nline2"\r\n');
    expect(d.rows.map((r) => r.note)).toEqual(["a, b", 'say "hi"', "line1\nline2"]);
    expect(d.headers).toEqual(["id", "note"]);
  });

  it("detects semicolon and tab delimiters", () => {
    expect(parseCsv("a;b\n1;2").rows).toEqual([{ a: "1", b: "2" }]);
    expect(parseCsv("a\tb\n1\t2").rows).toEqual([{ a: "1", b: "2" }]);
  });

  it("keeps empty values and skips blank lines", () => {
    const d = parseCsv("a,b\n1,\n\n,2\n");
    expect(d.rows).toEqual([
      { a: "1", b: "" },
      { a: "", b: "2" },
    ]);
  });

  it("warns on ragged rows and duplicate or blank headers", () => {
    const d = parseCsv("a,a,\n1,2,3,4\n5\n");
    expect(d.headers).toEqual(["a", "a_2", "column3"]);
    expect(d.rows[1]).toEqual({ a: "5", a_2: "", column3: "" });
    expect(d.warnings).toHaveLength(2);
  });

  it("handles an empty file", () => {
    expect(parseCsv("").rows).toEqual([]);
  });

  it("finds the delimiter after blank lines at the top", () => {
    expect(parseCsv("\n\nid;name\n1;Ada").rows).toEqual([{ id: "1", name: "Ada" }]);
    expect(parseCsv("\r\n  \r\na\tb\n1\t2").rows).toEqual([{ a: "1", b: "2" }]);
  });

  it("never gives two columns one name, even when a numbered copy is already a header", () => {
    const d = parseCsv("id,id,id_2\n1,2,3");
    expect(d.headers).toEqual(["id", "id_2", "id_2_2"]);
    expect(d.rows).toEqual([{ id: "1", id_2: "2", id_2_2: "3" }]);
  });

  it("keeps a header named __proto__ as a column", () => {
    const [row] = parseCsv("__proto__,b\nx,y").rows;
    expect(Object.keys(row)).toEqual(["__proto__", "b"]);
    expect(row.__proto__).toBe("x");
  });

  it("warns when a quote is never closed", () => {
    const d = parseCsv('a,b\n1,"2\n3,4');
    expect(d.rows).toEqual([{ a: "1", b: "2\n3,4" }]);
    expect(d.warnings).toEqual(["A quoted value is never closed; everything after the opening quote was read as one value."]);
  });
});

describe("readCsv", () => {
  it("gives every non-blank record with the BOM and blank lines gone", () => {
    expect(readCsv("﻿a,b\n\n1,2\n  \n")).toEqual({ records: [["a", "b"], ["1", "2"]], delimiter: ",", header: true });
  });

  it("forces tab for text/tab-separated-values, whatever the header holds", () => {
    expect(readCsv("a,b\tc\n1,2\t3", "text/tab-separated-values; charset=utf-8").records).toEqual([["a,b", "c"], ["1,2", "3"]]);
    expect(readCsv("a,b\tc\n1,2\t3", "text/csv").records).toEqual([["a", "b\tc"], ["1", "2\t3"]]);
  });

  it("says there is no header row when the Content-Type has header=absent", () => {
    expect(readCsv("1,Ada", "text/csv; header=absent").header).toBe(false);
    expect(readCsv("1,Ada", 'text/csv; header="absent"').header).toBe(false);
    expect(readCsv("1,Ada", "text/csv; header=present").header).toBe(true);
  });

  it("reports a quote that is never closed", () => {
    expect(readCsv('a,b\n"1,2\n3,4').error).toBe("a quoted value is never closed");
    expect(readCsv('a,b\n"1,2"\n').error).toBeUndefined();
  });
});

describe("checkCsvFile", () => {
  it("accepts csv, tsv, semicolon and one-column files", () => {
    expect(checkCsvFile("a.csv", "id,name\n1,Ann\n")).toBeNull();
    expect(checkCsvFile("A.TSV", "id\tname\n1\tAnn\n")).toBeNull();
    expect(checkCsvFile("a.txt", "id;name\n1;Ann\n")).toBeNull();
    expect(checkCsvFile("a.csv", "id\n1\n2\n")).toBeNull();
  });
  it("rejects a wrong extension", () => {
    expect(checkCsvFile("photo.png", "id,name\n1,Ann")).toMatch(/isn't a CSV file/);
  });
  it("rejects binary content", () => {
    expect(checkCsvFile("a.csv", "\u0089PNG\r\n\u001a\n\u0000\u0000\u0000IHDR")).toMatch(/binary/);
    expect(checkCsvFile("a.csv", "\ufffd".repeat(50) + "id,name")).toMatch(/binary/);
  });
  it("rejects JSON and XML", () => {
    expect(checkCsvFile("a.csv", '{"a":1}')).toMatch(/JSON/);
    expect(checkCsvFile("a.csv", '[{"a":1}]')).toMatch(/JSON/);
    expect(checkCsvFile("a.csv", "<?xml version='1.0'?><a/>")).toMatch(/XML or HTML/);
  });
  it("rejects mostly ragged rows but allows a few", () => {
    expect(checkCsvFile("a.csv", "a,b,c\n1\n2\n3,4,5\n")).toMatch(/Most rows don't match the header's 3 columns/);
    expect(checkCsvFile("a.csv", "a,b,c\n1,2,3\n4,5,6\n7\n")).toBeNull();
  });
});

describe("writeRecords", () => {
  it("writes plain values as they are, one record per line", () => {
    expect(writeRecords([["id", "name"], ["1", "Ann"]], ",")).toBe("id,name\n1,Ann");
    expect(writeRecords([["id", "name"], ["1", "Ann"]], "\t")).toBe("id\tname\n1\tAnn");
  });

  it("quotes only what needs it: the delimiter, a quote or a line break", () => {
    expect(writeRecords([["a, b", 'say "hi"', "x\ny", "plain"]], ",")).toBe('"a, b","say ""hi""","x\ny",plain');
    // A comma is no problem in a tab-separated file; a tab is.
    expect(writeRecords([["a, b", "c\td"]], "\t")).toBe('a, b\t"c\td"');
  });

  it("reads back to the same records", () => {
    const records = [["Name", "Note"], ["Ann", "a, b"], ["Bob", 'say "hi"'], ["Cy", "two\nlines"], ["", "x"]];
    for (const d of [",", "\t"]) expect(parseRecords(writeRecords(records, d), d)).toEqual(records);
  });

  it("writes nothing for no records", () => {
    expect(writeRecords([], ",")).toBe("");
  });
});
