/**
 * The request column's tab names (Params, Auth, Headers, Body, Scripts) need a minimum width. The body tools sit in the
 * editor's corner and the certificate chip gives way, so only the names count. When the column is narrower than that
 * (a very small window), the response column is hidden; it comes back as soon as the window allows.
 */

/** Width the tab names need, in px: the tabs and the row's padding. The right end (certificate chip) gives way instead. */
export function tabRowNeededWidth(row: HTMLElement): number {
  const tabs = row.querySelector<HTMLElement>(".tabs");
  const style = getComputedStyle(row);
  const pad = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  return Math.ceil(pad + (tabs?.scrollWidth ?? 0));
}

/** Width the request column gets next to the response column for a given inspector width and split (0..1). */
export function unfoldedRequestWidth(inspectorWidth: number, split: number, minColumn: number, stacked = false): number {
  if (stacked) return inspectorWidth;
  const available = inspectorWidth - 1;
  const max = Math.max(minColumn, available - minColumn);
  return Math.min(max, Math.max(minColumn, available * split));
}

/** Use the same unfolded column width even when a scrollbar narrows the tabs. */
export function nextResponseHidden(neededPx: number, requestWidthIfShownPx: number): boolean {
  return neededPx > requestWidthIfShownPx + 0.5;
}
