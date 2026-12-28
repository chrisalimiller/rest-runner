import type { CsvData } from "./csv";

/** A hash of text that comes in parts. */
function startHash() {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  const add = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
  };
  return { add, end: () => finish(a, b) };
}

function finish(a: number, b: number): string {
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16);
}

/**
 * What a parsed CSV holds: its headers and row values, in order and exactly. The same data saved with other
 * quoting or line endings gives the same identity. Saved with runs and selections, so a change to what goes
 * into it needs a new version prefix.
 */
export function csvIdentity({ headers, rows }: Pick<CsvData, "headers" | "rows">): string {
  const identity = startIdentity(headers);
  for (const row of rows) identity.add(headers.map((h) => row[h]));
  return identity.end();
}

/** The same for rows that come one by one, their cells in the order of the headers. */
export function startIdentity(headers: readonly string[]) {
  const hash = startHash();
  let count = 0;
  hash.add(`[${JSON.stringify(headers)},[`);
  return {
    add(cells: readonly string[]) {
      hash.add(`${count++ ? "," : ""}${JSON.stringify(cells)}`);
    },
    end() {
      hash.add("]]");
      return `v1:${count}:${hash.end()}`;
    },
  };
}
