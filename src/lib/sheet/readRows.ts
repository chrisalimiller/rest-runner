import { checkCsvRecords, checkCsvText, csvTable, detectDelimiter, isBlank, raggedRows, startScan, unclosedWarning } from "../csv";
import { startIdentity } from "../csvIdentity";
import { MAX_BYTES, MAX_ROWS, type RowTable } from "./sheet";

/** Reads a CSV file into rows for a sheet, with the same result as `parseCsv`, in parts that leave the window free. */

/** What a dropped or chosen `File` has. */
export type RowFile = Pick<File, "name" | "size" | "text">;

export type RowsRead = { ok: true; table: RowTable; warnings: string[] } | { ok: false; reason: string };

/** Work goes on for this long, and then the window gets a turn. */
const TURN_MS = 40;
const STEP = 200;
/** The first line is looked for in this much, and a larger text is not tried as JSON. */
const HEAD_CHARS = 1024 * 1024;

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Calls `step` until it says it is done. */
async function inTurns(step: () => boolean): Promise<void> {
  for (;;) {
    for (const end = performance.now() + TURN_MS; performance.now() < end; ) if (step()) return;
    await pause();
  }
}

const megabytes = (bytes: number) => `${Math.ceil(bytes / 1024 / 1024)} MB`;

export async function readRows(file: RowFile): Promise<RowsRead> {
  const refuse = (reason: string): RowsRead => ({ ok: false, reason });
  if (file.size > MAX_BYTES) return refuse(`${file.name} is ${megabytes(file.size)}. A sheet takes files up to ${megabytes(MAX_BYTES)}. Split it into smaller files.`);
  let text: string;
  try {
    text = await file.text();
  } catch (e) {
    return refuse(`${file.name} could not be read: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const start = text.slice(0, HEAD_CHARS);
  const problem = checkCsvText(file.name, start) ?? (text.length > HEAD_CHARS && /^\s*(\[\s*[[{"\]]|\{\s*["}])/.test(start) && /[\]}]\s*$/.test(text.slice(-HEAD_CHARS)) ? `${file.name} is a JSON file, not CSV. Choose a .csv, .tsv or .txt file with a header row.` : null);
  if (problem) return refuse(problem);

  const scan = startScan(text, detectDelimiter(start));
  let blank = 0;
  let seen = 0;
  const rowsSoFar = () => scan.records.length - blank - 1;
  await inTurns(() => {
    const over = scan.step(STEP);
    for (; seen < scan.records.length; seen++) if (isBlank(scan.records[seen])) blank++;
    return over || rowsSoFar() > MAX_ROWS;
  });
  if (rowsSoFar() > MAX_ROWS) return refuse(`${file.name} has more than ${MAX_ROWS.toLocaleString("en-US")} rows, which is the most a sheet can hold. Split it into smaller files.`);
  const records = scan.records.filter((r) => !isBlank(r));
  const uneven = checkCsvRecords(records);
  if (uneven) return refuse(uneven);

  const { headers, warnings } = csvTable(records.slice(0, 1));
  const identity = startIdentity(headers);
  const rows: string[][] = [];
  let ragged = 0;
  await inTurns(() => {
    for (const record of records.slice(rows.length + 1, rows.length + 1 + STEP)) {
      if (record.length !== headers.length) ragged++;
      const cells = headers.map((_, i) => record[i] ?? "");
      identity.add(cells);
      rows.push(cells);
    }
    return rows.length >= records.length - 1;
  });
  if (ragged > 0) warnings.push(raggedRows(ragged));
  if (scan.unclosed) warnings.push(unclosedWarning);
  return { ok: true, table: { columns: headers, rows, source: { fileName: file.name, csvId: identity.end() } }, warnings };
}
