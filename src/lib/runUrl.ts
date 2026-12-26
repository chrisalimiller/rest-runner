import type { Run } from "./run";
import { findPlaceholders, type Vars } from "./template";

/** Characters of a URL label that stay visible at the narrowest URL column (170px, see runExplorer.css). */
export const VISIBLE_URL_CHARS = 20;

/** A shared start longer than this is cut down, to the few characters before what differs. */
const LONG_START = 12;
const KEPT_START = 4;

export interface ValueColumn {
  name: string;
  /** The long start this column's values share, or "". Unmasked: never display it. */
  sharedStart: string;
}

export interface UrlLabel {
  /** The full URL, masked. */
  url: string;
  /** Path and query of `url`. */
  path: string;
  /** The CSV values this row substituted, set only when the paths alone would not tell rows apart. */
  values: { name: string; value: string; shown: string }[] | null;
}

interface LabelledRun {
  request: Run["request"];
  columns: string[];
  entries: { index: number; vars: Vars; outcome: { request: { url: string } } }[];
}

export function urlPathAndQuery(url: string): string {
  const rest = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(.*)$/i.exec(url)?.[1];
  if (rest === undefined) return url;
  return rest.startsWith("/") ? rest : `/${rest}`;
}

/**
 * Paths as a narrow list shows them, one to a line: a long start shared with another path is cut down,
 * so rows that differ only near the end can be told apart. Different paths always get different labels.
 */
export function pathLabels(paths: string[]): string[] {
  const distinct = [...new Set(paths)];
  const labels = distinct.map((path) => {
    if (path.length <= VISIBLE_URL_CHARS) return path;
    const shared = distinct.reduce((longest, other) => (other.startsWith(path) ? longest : Math.max(longest, commonLength(path, other))), 0);
    return shared > LONG_START ? shorten(path, path.slice(0, shared)) : path;
  });
  // Cutting each path for its nearest neighbour can leave two reading the same. Those are cut where the whole
  // group starts to differ, or not at all. A label only ever grows, so this ends.
  for (let changed = true; changed; ) {
    changed = false;
    const before = [...labels];
    distinct.forEach((path, i) => {
      const alike = distinct.filter((_, j) => before[j] === before[i]);
      if (alike.length === 1) return;
      const shared = alike.reduce((n, other) => Math.min(n, commonLength(path, other)), path.length);
      const next = shorten(path, path.slice(0, shared));
      labels[i] = next.length > before[i].length ? next : path;
      changed ||= labels[i] !== before[i];
    });
  }
  return paths.map((path) => labels[distinct.indexOf(path)]);
}

function commonLength(a: string, b: string): number {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return i;
}

/** `value` with all but the end of `sharedStart` replaced by an ellipsis. */
function shorten(value: string, sharedStart: string): string {
  let cut = commonLength(value, sharedStart) - KEPT_START;
  if (cut <= 1) return value;
  // Not between the two halves of a surrogate pair.
  if (/[\udc00-\udfff]/.test(value[cut])) cut--;
  return `…${value.slice(cut)}`;
}

/** The column with its long shared start, and how many different visible starts its cells then have. */
function measureColumn(name: string, values: string[]): ValueColumn & { told: number } {
  const distinct = [...new Set(values)];
  // An empty value shares nothing, and must not stop the others being shortened.
  const filled = distinct.filter((v) => v !== "");
  const length = filled.length > 1 ? filled.reduce((n, v) => Math.min(n, commonLength(filled[0], v)), Infinity) : 0;
  const sharedStart = length > LONG_START ? filled[0].slice(0, length) : "";
  const told = new Set(distinct.map((v) => shorten(v, sharedStart).slice(0, VISIBLE_URL_CHARS))).size;
  return { name, sharedStart, told };
}

/**
 * The CSV columns to show instead of each row's URL, or null when the URLs tell rows apart.
 * The column whose cells tell the most rows apart comes first; ties keep request order.
 * Reads every row and masks nothing, so work it out once per loaded run. Never display its input.
 */
export function urlValueColumns(run: LabelledRun): ValueColumn[] | null {
  // Columns the request reads anywhere (URL, headers, body, auth) whose value differs between rows.
  const substituted = findPlaceholders(JSON.stringify(run.request)).filter(
    (name) => run.columns.includes(name) && new Set(run.entries.map((e) => e.vars[name])).size > 1,
  );
  const valuesByVisible = new Map<string, string>();
  const alike = run.entries.some((e) => {
    const visible = urlPathAndQuery(e.outcome.request.url).slice(0, VISIBLE_URL_CHARS);
    const values = JSON.stringify(substituted.map((name) => e.vars[name] ?? ""));
    const earlier = valuesByVisible.get(visible);
    valuesByVisible.set(visible, values);
    return earlier !== undefined && earlier !== values;
  });
  if (!alike) return null;
  return substituted
    .map((name) => measureColumn(name, run.entries.map((e) => e.vars[name] ?? "")))
    .sort((a, b) => b.told - a.told)
    .map(({ name, sharedStart }) => ({ name, sharedStart }));
}

/** What the URL column shows for one row, masked. */
export function urlLabel(entry: LabelledRun["entries"][number], valueColumns: ValueColumn[] | null, mask: (text: string) => string): UrlLabel {
  const url = mask(entry.outcome.request.url);
  const values =
    valueColumns?.map(({ name, sharedStart }) => {
      // Mask the whole value before cutting it, so a cut can never leave part of a secret.
      const value = mask(entry.vars[name] ?? "");
      // When the mask changed the shared start, compare with the masked start instead.
      const start = value.startsWith(sharedStart) ? sharedStart : mask(sharedStart);
      return { name, value, shown: shorten(value, start) };
    }) ?? null;
  return { url, path: urlPathAndQuery(url), values };
}
