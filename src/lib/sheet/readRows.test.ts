import { describe, expect, it } from "vitest";
import { checkCsvFile, isBlank, parseCsv, parseRecords, readCsv, writeRecords } from "../csv";
import { csvIdentity } from "../csvIdentity";
import { readRows, type RowFile } from "./readRows";
import { MAX_BYTES } from "./sheet";

const file = (text: string, name = "people.csv", size = text.length): RowFile => ({ name, size, text: async () => text });

/** Small numbers from a seed, the same each time. */
function rng(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((s / 0x80000000) * n);
  };
}

/** The reader as it was: one character at a time. */
function slowRecords(text: string, delimiter: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  const endRecord = () => {
    records.push([...record, field]);
    record = [];
    field = "";
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') field += text[++i];
      else quoted = false;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) {
      record.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      endRecord();
      if (ch === "\r" && text[i + 1] === "\n") i++;
    } else field += ch;
  }
  if (field !== "" || record.length) endRecord();
  return records;
}

const PARTS = ["a", "bc", '"', '""', ",", ";", "\n", "\r\n", "\r", " ", "é", "0", "\t"];

describe("reading a CSV", () => {
  it("gives what reading one character at a time gave, for 20,000 made-up texts, but for one empty value in quotes", () => {
    const pick = rng(7);
    const empty = (r: string[]) => r.length === 1 && r[0].trim() === "";
    let quoted = 0;
    for (let n = 0; n < 20_000; n++) {
      const text = Array.from({ length: pick(14) }, () => PARTS[pick(PARTS.length)]).join("");
      const [got, was] = [parseRecords(text, ","), slowRecords(text, ",")];
      const rows = got.filter((r) => !isBlank(r));
      if (rows.some(empty)) {
        quoted++;
        expect(text).toMatch(/(^|[\r\n]) *"/);
        expect(rows.filter((r) => !empty(r)), JSON.stringify(text)).toEqual(was.filter((r) => !empty(r)));
      } else {
        if (JSON.stringify(got) !== JSON.stringify(was)) expect(got, JSON.stringify(text)).toEqual(was);
        expect(rows, JSON.stringify(text)).toEqual(was.filter((r) => !empty(r)));
      }
    }
    expect(quoted).toBeGreaterThan(100);
  });

  it("keeps one empty value in quotes as a row, and a blank line as none", async () => {
    const text = 'item\n"first"\n""\n\n   \n"third"\r\n" "\n""';
    const rows = [["first"], [""], ["third"], [" "], [""]];
    expect(await readRows(file(text))).toMatchObject({ ok: true, warnings: [], table: { columns: ["item"], rows } });
    expect(parseCsv(text).rows.map((r) => [r.item])).toEqual(rows);
    const written = writeRecords([["item"], ...rows], ",");
    expect(written).toBe('item\nfirst\n""\nthird\n" "\n""');
    expect(readCsv(written).records.slice(1)).toEqual(rows);
    // Read and written again it is the same.
    expect(writeRecords(readCsv(written).records, ",")).toBe(written);
    expect(writeRecords([["a", ""], ["", ""]], ",")).toBe("a,\n,");
  });

  it("into a sheet refuses, warns and names columns as today's reader does", async () => {
    const pick = rng(11);
    let read = 0;
    for (let n = 0; n < 1_500; n++) {
      const text = `id,name${n % 3 ? "" : ",name"}\n${Array.from({ length: pick(30) }, () => PARTS[pick(PARTS.length)]).join("")}`;
      const got = await readRows(file(text));
      const problem = checkCsvFile("people.csv", text);
      if (problem) expect(got, JSON.stringify(text)).toEqual({ ok: false, reason: problem });
      else {
        const was = parseCsv(text);
        const rows = was.rows.map((r) => was.headers.map((h) => r[h]));
        expect(got, JSON.stringify(text)).toEqual({ ok: true, warnings: was.warnings, table: { columns: was.headers, rows, source: { fileName: "people.csv", csvId: csvIdentity(was) } } });
        read++;
      }
    }
    expect(read).toBeGreaterThan(300);
  });

  it("above the limits says why, before it reads a file that is too large", async () => {
    const never: RowFile = { name: "big.csv", size: MAX_BYTES + 1, text: () => Promise.reject(new Error("read")) };
    expect(await readRows(never)).toEqual({ ok: false, reason: "big.csv is 51 MB. A sheet takes files up to 50 MB. Split it into smaller files." });
    const rows = (n: number) => `id\n${"1\n".repeat(n)}`;
    expect(await readRows(file(rows(100_001)))).toEqual({ ok: false, reason: "people.csv has more than 100,000 rows, which is the most a sheet can hold. Split it into smaller files." });
    const most = await readRows(file(rows(100_000)));
    expect(most.ok && most.table.rows.length).toBe(100_000);
  });

  it("does not take a large JSON file, or one that cannot be read", async () => {
    const json = JSON.stringify(Array.from({ length: 60_000 }, (_, i) => ({ id: i, name: "someone" })));
    expect(json.length).toBeGreaterThan(1024 * 1024);
    expect(await readRows(file(json, "a.csv"))).toMatchObject({ ok: false, reason: expect.stringContaining("JSON") });
    expect(await readRows({ name: "a.csv", size: 3, text: () => Promise.reject(new Error("gone")) })).toEqual({ ok: false, reason: "a.csv could not be read: gone" });
  });
});
