import type { CsvData } from "./csv";

/** cyrb53: a plain, fast 53-bit hash. It guards against mistakes, not against someone forging a match. */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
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
  return `v1:${rows.length}:${hash(JSON.stringify([headers, rows.map((row) => headers.map((h) => row[h]))]))}`;
}
