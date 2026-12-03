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
export function unfoldedRequestWidth(inspectorWidth: number, split: number, minColumn: number): number {
  const max = Math.max(minColumn, inspectorWidth - minColumn - 1);
  return Math.min(max, Math.max(minColumn, inspectorWidth * split));
}

/**
 * Whether the response column should be hidden. `hidden` is the current state, `neededPx` what the tab row needs,
 * `rowWidthPx` what it has now, and `requestWidthIfShownPx` what the request column would get with the response back.
 * Hidden stays hidden until the request column would fit its tab row with the response shown again, so it never flickers.
 */
export function nextResponseHidden(hidden: boolean, neededPx: number, rowWidthPx: number, requestWidthIfShownPx: number): boolean {
  if (!hidden) return neededPx > rowWidthPx + 0.5;
  return requestWidthIfShownPx < neededPx;
}
