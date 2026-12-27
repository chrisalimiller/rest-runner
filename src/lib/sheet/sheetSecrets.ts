import { knownSecrets, withEncodedForms } from "../redactStorage";
import { freeName, maskSecrets, SECRET_MASK } from "../secrets";
import { WITHHELD, type Chunk, type SavedCell, type SheetColumn, type SheetHead, type SheetRow } from "./sheet";

/** Shorter secrets (4-7 chars, like "test" or "1234") match only as the whole cell value, never as a substring of normal text. */
const MIN_SUBSTRING_SECRET = 8;
const SCHEME = /^\s*(?:bearer|basic|token|digest|apikey)\s+/i;

/** What a sheet may write: to its database, a workspace file or a CSV. Made from the secrets known at that moment. */
export interface Withholder {
  /** The same rows when they hold nothing to withhold. */
  rows(rows: readonly SheetRow[], columns: readonly SheetColumn[]): readonly SheetRow[];
  /** Column and file names with a secret masked. Two names that become the same stay two. */
  head<T extends Pick<SheetHead, "columns" | "source">>(head: T): T;
  /** One name with a secret masked. */
  name(name: string): string;
}

export function withholder(secrets: readonly string[] = knownSecrets()): Withholder {
  const longNeedles = withEncodedForms(secrets.filter((s) => s.length >= MIN_SUBSTRING_SECRET));
  const shortExact = new Set(withEncodedForms(secrets.filter((s) => s.length < MIN_SUBSTRING_SECRET)));
  const holdsLong = (text: string) => longNeedles.length > 0 && maskSecrets(text, longNeedles) !== text;
  const holdsShort = (text: string) =>
    shortExact.size > 0 && (shortExact.has(text) || shortExact.has(text.trim()) || shortExact.has(text.replace(SCHEME, "").trim()));
  const maskName = (text: string) => (shortExact.has(text) ? SECRET_MASK : maskSecrets(text, longNeedles));
  return {
    name: maskName,
    rows(rows, columns) {
      const unsaved = new Set(columns.flatMap((c, i) => (c.saved ? [] : [i])));
      if (longNeedles.length === 0 && shortExact.size === 0 && unsaved.size === 0) return rows;
      // Nearly always nothing is found, and one long text is searched much faster than thousands of short ones.
      const suspectLong = longNeedles.length > 0 && holdsLong(rows.map((r) => r.cells.filter((c) => typeof c === "string").join("\n")).join("\n"));
      if (!suspectLong && shortExact.size === 0 && unsaved.size === 0) return rows;
      const hide = (cell: SavedCell, i: number) => typeof cell === "string" && cell !== "" && (unsaved.has(i) || holdsShort(cell) || (suspectLong && holdsLong(cell)));
      return rows.map((row) => (row.cells.some(hide) ? { id: row.id, cells: row.cells.map((c, i) => (hide(c, i) ? WITHHELD : c)) } : row));
    },
    head(head) {
      const names = head.columns.map((c) => c.name);
      const fileName = head.source?.fileName ?? "";
      const hasShort = shortExact.size > 0 && (shortExact.has(fileName) || names.some((n) => shortExact.has(n)));
      if (!hasShort && !holdsLong([fileName, ...names].join("\n"))) return head;
      const taken = new Set<string>();
      const columns = head.columns.map((c) => {
        const name = freeName(maskName(c.name), (n) => taken.has(n));
        taken.add(name);
        return { ...c, name };
      });
      return { ...head, columns, source: head.source && { ...head.source, fileName: maskName(fileName) } };
    },
  };
}

/**
 * The names of columns as a person reads them: a known secret in a name is masked, and two names that become the same
 * stay two. The name itself stays the key for placeholders, filters and results.
 */
export const shownNames = (names: readonly string[], hide = withholder()): string[] => hide.head({ columns: names.map((name) => ({ name, saved: true })), source: null }).columns.map((c) => c.name);

/** A sentence with the names of columns or files in it, each in quotes when it is a column. */
export function shownText(text: string, hide = withholder()): string {
  return hide.name(text.replace(/"([^"]*)"/g, (_, name: string) => `"${hide.name(name)}"`));
}

export const rowsIn = (chunk: Chunk): SheetRow[] => chunk.filter((r) => r !== undefined);
