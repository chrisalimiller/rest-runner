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

/** What the URL column shows for each row of a run, by row index. */
export function runUrlLabels(run: LabelledRun, mask: (text: string) => string): Map<number, UrlLabel> {
  // Columns the request reads anywhere (URL, headers, body, auth) whose value differs between rows.
  const substituted = findPlaceholders(JSON.stringify(run.request)).filter(
    (name) => run.columns.includes(name) && new Set(run.entries.map((e) => e.vars[name])).size > 1,
  );
  const rows = run.entries.map((e) => {
    const url = mask(e.outcome.request.url);
    const values = substituted.map((name): [string, string] => [name, mask(e.vars[name] ?? "")]);
    return { index: e.index, url, path: urlPathAndQuery(url), values };
  });

  const valuesByVisible = new Map<string, string>();
  const alike = rows.some((r) => {
    const visible = r.path.slice(0, VISIBLE_URL_CHARS);
    const values = JSON.stringify(r.values);
    const earlier = valuesByVisible.get(visible);
    valuesByVisible.set(visible, values);
    return earlier !== undefined && earlier !== values;
  });

  return new Map(rows.map(({ index, url, path, values }) => [index, { url, path, values: alike ? values : null }]));
}
