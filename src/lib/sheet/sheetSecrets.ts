import { knownSecrets, withEncodedForms } from "../redactStorage";
import { freeName, maskSecrets } from "../secrets";
import { WITHHELD, type Chunk, type SavedCell, type SheetColumn, type SheetHead, type SheetRow } from "./sheet";

/** What a sheet may write: to its database, a workspace file or a CSV. Made from the secrets known at that moment. */
export interface Withholder {
  /** The same rows when they hold nothing to withhold. */
  rows(rows: readonly SheetRow[], columns: readonly SheetColumn[]): readonly SheetRow[];
  /** Column and file names with a secret masked. Two names that become the same stay two. */
  head<T extends Pick<SheetHead, "columns" | "source">>(head: T): T;
}

export function withholder(secrets: readonly string[] = knownSecrets()): Withholder {
  const needles = withEncodedForms(secrets);
  const holds = (text: string) => maskSecrets(text, needles) !== text;
  return {
    rows(rows, columns) {
      const unsaved = new Set(columns.flatMap((c, i) => (c.saved ? [] : [i])));
      // Nearly always nothing is found, and one long text is searched much faster than thousands of short ones.
      const suspect = needles.length > 0 && holds(rows.map((r) => r.cells.filter((c) => typeof c === "string").join("\n")).join("\n"));
      if (!suspect && unsaved.size === 0) return rows;
      const hide = (cell: SavedCell, i: number) => typeof cell === "string" && cell !== "" && (unsaved.has(i) || (suspect && holds(cell)));
      return rows.map((row) => (row.cells.some(hide) ? { id: row.id, cells: row.cells.map((c, i) => (hide(c, i) ? WITHHELD : c)) } : row));
    },
    head(head) {
      const names = head.columns.map((c) => c.name);
      const fileName = head.source?.fileName ?? "";
      if (!needles.length || !holds([fileName, ...names].join("\n"))) return head;
      const taken = new Set<string>();
      const columns = head.columns.map((c) => {
        const name = freeName(maskSecrets(c.name, needles), (n) => taken.has(n));
        taken.add(name);
        return { ...c, name };
      });
      return { ...head, columns, source: head.source && { ...head.source, fileName: maskSecrets(fileName, needles) } };
    },
  };
}

export const rowsIn = (chunk: Chunk): SheetRow[] => chunk.filter((r) => r !== undefined);
