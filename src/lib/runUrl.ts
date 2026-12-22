import type { Run } from "./run";
import { findPlaceholders, type Vars } from "./template";

/** Characters of a URL label that stay visible at the narrowest URL column (170px, see runExplorer.css). */
export const VISIBLE_URL_CHARS = 20;

export interface UrlLabel {
  /** The full URL, masked. */
  url: string;
  /** Path and query of `url`. */
  path: string;
  /** The CSV values this row substituted, set only when the paths alone would not tell rows apart. */
  values: [string, string][] | null;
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
 * The CSV columns to show instead of each row's URL, or null when the URLs tell rows apart.
 * Reads every row and masks nothing, so work it out once per loaded run. Never display its input.
 */
export function urlValueColumns(run: LabelledRun): string[] | null {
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
  return alike ? substituted : null;
}

/** What the URL column shows for one row, masked. */
export function urlLabel(entry: LabelledRun["entries"][number], valueColumns: string[] | null, mask: (text: string) => string): UrlLabel {
  const url = mask(entry.outcome.request.url);
  const values = valueColumns?.map((name): [string, string] => [name, mask(entry.vars[name] ?? "")]) ?? null;
  return { url, path: urlPathAndQuery(url), values };
}
