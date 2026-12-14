export interface CsvData {
  headers: string[];
  rows: Record<string, string>[];
  delimiter: string;
  warnings: string[];
}

const DELIMITERS = [",", ";", "\t", "|"];

/** Picks the delimiter that appears most often in the first line (blank lines before it do not count), ignoring quoted text. */
function detectDelimiter(text: string): string {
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

/** The records of `text`, and whether it ends inside a quote that was never closed (the rest was then read as one value). */
function scanRecords(text: string, delimiter: string): { records: string[][]; unclosed: boolean } {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  const endField = () => {
    record.push(field);
    field = "";
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
  };

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
      } else {
        field += ch;
      }
      i += 1;
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
    } else if (ch === delimiter) {
      endField();
    } else if (ch === "\r") {
      endRecord();
      if (text[i + 1] === "\n") i += 1;
    } else if (ch === "\n") {
      endRecord();
    } else {
      field += ch;
    }
    i += 1;
  }
  if (field !== "" || record.length > 0) endRecord();
  return { records, unclosed: inQuotes };
}

/** Records as text, one per line: a value holding the delimiter, a quote or a line break is quoted, with `"` doubled (RFC 4180). The reverse of `parseRecords`. */
export function writeRecords(records: string[][], delimiter: string): string {
  const cell = (v: string) => (v.includes(delimiter) || /["\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return records.map((r) => r.map(cell).join(delimiter)).join("\n");
}

const isBlank = (record: string[]) => record.length === 1 && record[0].trim() === "";

/** A quote opened and never closed. Said as a reason a response cannot be read, and as a warning for a file. */
export const UNCLOSED_QUOTE = "a quoted value is never closed";

export interface CsvRecords {
  /** Every record that is not a blank line. The first is the header unless `header` is false. */
  records: string[][];
  delimiter: string;
  /** False when the Content-Type says `header=absent` (RFC 4180): every record is data. */
  header: boolean;
  /** Set when the text is not well-formed CSV. `records` is then what could be read. */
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

/** Sets a key as an own property, so a header such as `__proto__` is a column and not the row's prototype. */
function put(row: Record<string, string>, key: string, value: string): void {
  Object.defineProperty(row, key, { value, enumerable: true, writable: true, configurable: true });
}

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
    warnings.push(`${ragged} row(s) have a different number of values than the header. Missing values are left empty and extra values are ignored.`);
  }
  return { headers, rows, warnings };
}

/** Parses CSV text with a header row. Blank lines are skipped; header names are trimmed and made unique. */
export function parseCsv(input: string): CsvData {
  const { records, delimiter, error } = readCsv(input);
  const table = csvTable(records);
  if (error) table.warnings.push(`${error[0].toUpperCase()}${error.slice(1)}; everything after the opening quote was read as one value.`);
  return { ...table, delimiter };
}

const CSV_EXTENSIONS = [".csv", ".tsv", ".txt"];

/**
 * Checks that a picked file looks like CSV text. Returns a message saying why not, or null when it is fine.
 * A small mismatch of row lengths is left to parseCsv's warning; only a mostly ragged file is rejected here.
 */
export function checkCsvFile(name: string, input: string): string | null {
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
  const { records } = readCsv(text);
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
