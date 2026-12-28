export interface CsvData {
  headers: string[];
  rows: Record<string, string>[];
  delimiter: string;
  warnings: string[];
}

const DELIMITERS = [",", ";", "\t", "|"];

export function detectDelimiter(text: string): string {
  const firstLine: string[] = [];
  let inQuotes = false;
  for (const ch of text.replace(/^(?:[ \t]*(?:\r\n|\n|\r))+/, "")) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === "\n" || ch === "\r")) break;
    else if (!inQuotes) firstLine.push(ch);
  }
  let best = ",";
  let bestCount = 0;
  for (const d of DELIMITERS) {
    const count = firstLine.filter((c) => c === d).length;
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

/** Splits CSV text into records of fields (RFC 4180: quoted fields, "" escapes, newlines inside quotes). */
export function parseRecords(text: string, delimiter: string): string[][] {
  return scanRecords(text, delimiter).records;
}

function scanRecords(text: string, delimiter: string): { records: string[][]; unclosed: boolean } {
  const scan = startScan(text, delimiter);
  scan.step(Infinity);
  return scan;
}

export interface CsvScan {
  /** The records read so far. */
  readonly records: string[][];
  readonly unclosed: boolean;
  /** Reads up to `count` more records. True at the end of the text. */
  step(count: number): boolean;
}

/** Records of one empty value in quotes. A blank line gives the same record, and is none. */
const quotedEmpty = new WeakSet<string[]>();

/** Reads text in parts, so that a large file can let the window draw in between. */
export function startScan(text: string, delimiter: string): CsvScan {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;
  /** The record has a quoted value. An empty one is a value, and not a blank line. */
  let hadQuotes = false;
  let i = 0;

  const endField = () => {
    record.push(field);
    field = "";
  };
  const endRecord = () => {
    endField();
    if (hadQuotes && record.length === 1 && record[0].trim() === "") quotedEmpty.add(record);
    records.push(record);
    record = [];
    hadQuotes = false;
  };

  const step = (count: number): boolean => {
    const enough = records.length + count;
    while (i < text.length) {
      if (records.length >= enough) return false;
      readNext();
    }
    if (field !== "" || record.length > 0 || hadQuotes) endRecord();
    return true;
  };

  const readNext = () => {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          return;
        }
        inQuotes = false;
        i += 1;
        return;
      }
      const quote = text.indexOf('"', i);
      const end = quote < 0 ? text.length : quote;
      field += text.slice(i, end);
      i = end;
      return;
    }
    if (ch === '"' && field === "") {
      inQuotes = hadQuotes = true;
    } else if (ch === delimiter) {
      endField();
    } else if (ch === "\r") {
      endRecord();
      if (text[i + 1] === "\n") i += 1;
    } else if (ch === "\n") {
      endRecord();
    } else {
      let end = i + 1;
      while (end < text.length && text[end] !== delimiter && text[end] !== "\n" && text[end] !== "\r") end += 1;
      field += text.slice(i, end);
      i = end;
      return;
    }
    i += 1;
  };

  return {
    records,
    get unclosed() {
      return inQuotes;
    },
    step,
  };
}

/** One empty value alone is written as `""`: without the quotes it would read as a blank line. */
export function writeRecords(records: string[][], delimiter: string): string {
  const cell = (v: string) => (v.includes(delimiter) || /["\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return records.map((r) => (r.length === 1 && r[0].trim() === "" ? `"${r[0]}"` : r.map(cell).join(delimiter))).join("\n");
}

/** A line with nothing on it. */
export const isBlank = (record: string[]) => record.length === 1 && record[0].trim() === "" && !quotedEmpty.has(record);

export const UNCLOSED_QUOTE = "a quoted value is never closed";

export interface CsvRecords {
  records: string[][];
  delimiter: string;
  header: boolean;
  error?: string;
}

/**
 * Reads CSV text into records: BOM dropped, blank lines skipped. A `contentType` can make it a response's reading:
 * `text/tab-separated-values` forces tab, and `header=absent` says there is no header row.
 */
export function readCsv(input: string, contentType = ""): CsvRecords {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const tsv = contentType.split(";")[0].trim().toLowerCase() === "text/tab-separated-values";
  const delimiter = tsv ? "\t" : detectDelimiter(text);
  const { records, unclosed } = scanRecords(text, delimiter);
  return {
    records: records.filter((r) => !isBlank(r)),
    delimiter,
    header: !/;\s*header\s*=\s*"?absent/i.test(contentType),
    ...(unclosed ? { error: UNCLOSED_QUOTE } : {}),
  };
}

/** Sets a key as an own property, so a name such as `__proto__` is data and not the object's prototype. */
export function put<V>(record: Record<string, V>, key: string, value: V): void {
  Object.defineProperty(record, key, { value, enumerable: true, writable: true, configurable: true });
}

export const raggedRows = (count: number) => `${count} row(s) have a different number of values than the header. Missing values are left empty and extra values are ignored.`;
export const unclosedWarning = `${UNCLOSED_QUOTE[0].toUpperCase()}${UNCLOSED_QUOTE.slice(1)}; everything after the opening quote was read as one value.`;

/** Rows keyed by the first record's header names (trimmed, an empty one named by its column, a repeated one numbered). Short rows are padded. */
export function csvTable(records: string[][]): Pick<CsvData, "headers" | "rows" | "warnings"> {
  const warnings: string[] = [];
  if (records.length === 0) return { headers: [], rows: [], warnings: ["The file is empty."] };

  const seen = new Set<string>();
  const headers = records[0].map((raw, i) => {
    const base = raw.trim() || `column${i + 1}`;
    let name = base;
    for (let n = 2; seen.has(name); n++) name = `${base}_${n}`;
    if (name !== base) warnings.push(`Column "${base}" appears more than once; the copy is named "${name}".`);
    seen.add(name);
    return name;
  });

  let ragged = 0;
  const rows = records.slice(1).map((rec) => {
    if (rec.length !== headers.length) ragged += 1;
    const row: Record<string, string> = {};
    headers.forEach((h, i) => put(row, h, rec[i] ?? ""));
    return row;
  });
  if (ragged > 0) {
    warnings.push(raggedRows(ragged));
  }
  return { headers, rows, warnings };
}

export function parseCsv(input: string): CsvData {
  const { records, delimiter, error } = readCsv(input);
  const table = csvTable(records);
  if (error) table.warnings.push(unclosedWarning);
  return { ...table, delimiter };
}

const CSV_EXTENSIONS = [".csv", ".tsv", ".txt"];

/**
 * Checks that a picked file looks like CSV text. Returns a message saying why not, or null when it is fine.
 * A small mismatch of row lengths is left to parseCsv's warning; only a mostly ragged file is rejected here.
 */
export function checkCsvFile(name: string, input: string): string | null {
  return checkCsvText(name, input) ?? checkCsvRecords(readCsv(input).records);
}

/** The part of `checkCsvFile` that needs no records. */
export function checkCsvText(name: string, input: string): string | null {
  const lower = name.toLowerCase();
  if (!CSV_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return `${name} isn't a CSV file. Choose a .csv, .tsv or .txt file.`;
  }
  const sample = input.slice(0, 65536);
  let bad = 0;
  for (let i = 0; i < sample.length; i++) {
    const c = sample.charCodeAt(i);
    if (c === 0) {
      bad = sample.length;
      break;
    }
    if (c === 0xfffd || (c < 32 && c !== 9 && c !== 10 && c !== 13)) bad += 1;
  }
  if (bad > 0 && (sample.includes("\0") || bad / sample.length > 0.01)) {
    return `${name} looks like a binary file, not CSV text. If it came from Excel, use File › Save As › CSV.`;
  }
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const start = text.trimStart();
  if (start.startsWith("{") || start.startsWith("[")) {
    try {
      JSON.parse(text);
      return `${name} is a JSON file, not CSV. Choose a .csv, .tsv or .txt file with a header row.`;
    } catch {
      // Not JSON; a CSV can start with a bracket.
    }
  }
  if (start.startsWith("<")) {
    return `${name} looks like XML or HTML, not CSV. Choose a .csv, .tsv or .txt file with a header row.`;
  }
  return null;
}

/** The part of `checkCsvFile` that looks at how the rows line up. */
export function checkCsvRecords(records: readonly string[][]): string | null {
  if (records.length > 1 && records[0].length >= 2) {
    const width = records[0].length;
    const data = records.slice(1);
    const off = data.filter((r) => r.length !== width).length;
    if (off > data.length / 2) {
      return `Most rows don't match the header's ${width} columns. Check the file is a CSV with a header row.`;
    }
  }
  return null;
}
