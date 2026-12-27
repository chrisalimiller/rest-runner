/** Where a key takes the person in the grid. */

/** The names of the columns, your own row, and the line that adds a row. The rows between are 0 to `rows - 1`. */
export const HEAD = -2;
export const OWN = -1;

export interface Place {
  row: number;
  column: number;
}
export interface Size {
  /** The line that adds a row is at `rows`. */
  rows: number;
  columns: number;
  /** Rows that fit on screen. */
  page: number;
}

const between = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

/** The new place, or null when the key does not move. Ctrl goes to the edge. */
export function move({ row, column }: Place, key: string, ctrl: boolean, { rows, columns, page }: Size): Place | null {
  const last = columns - 1;
  const at = (r: number, c: number): Place => ({ row: between(r, HEAD, rows), column: between(c, 0, last) });
  switch (key) {
    case "ArrowUp":
      return at(ctrl ? (row > 0 ? 0 : HEAD) : row - 1, column);
    case "ArrowDown":
      return at(ctrl ? (row < rows - 1 ? rows - 1 : rows) : row + 1, column);
    case "ArrowLeft":
      return at(row, ctrl ? 0 : column - 1);
    case "ArrowRight":
      return at(row, ctrl ? last : column + 1);
    case "Home":
      return ctrl ? at(rows ? 0 : OWN, 0) : at(row, 0);
    case "End":
      return ctrl ? at(rows - 1, last) : at(row, last);
    case "PageUp":
      return at(Math.max(row < 0 ? HEAD : 0, row - page), column);
    case "PageDown":
      return at(row + page, column);
    default:
      return null;
  }
}

/** Tab goes through the cells from `first` to `last` of a row, then to the next row. Null at the end: the focus leaves the grid. */
export function tab({ row, column }: Place, back: boolean, first: number, last: number, rows: number): Place | null {
  if (back) {
    if (column > first) return { row, column: Math.min(column - 1, last) };
    return row > HEAD ? { row: row - 1, column: last } : null;
  }
  if (column < last) return { row, column: Math.max(column + 1, first) };
  return row < rows ? { row: row + 1, column: first } : null;
}

/** Cells as text for a spreadsheet. `parseBlock` reads it back. */
export const blockText = (rows: readonly (readonly string[])[]): string =>
  rows.map((row) => row.map((cell) => (/[\t\r\n"]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join("\t")).join("\n");
