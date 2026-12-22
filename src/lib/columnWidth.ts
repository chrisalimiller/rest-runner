/** Fit a column to a measured layout while leaving its preferred width intact. */
export function fittedColumnWidth(preferred: number, total: number, reserved: number, min: number, max: number): number {
  const limit = total > 0 ? Math.min(max, total - reserved) : max;
  return Math.round(Math.max(min, Math.min(preferred, Math.max(min, Math.floor(limit)))));
}
