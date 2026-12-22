/** Fit a column to a measured layout while leaving its preferred width intact. */
export function fittedColumnWidth(preferred: number, total: number, reserved: number, min: number, max: number): number {
  const limit = total > 0 ? Math.min(max, total - reserved) : max;
  return Math.max(min, Math.min(Math.round(preferred), Math.floor(limit)));
}

export function draggedColumnWidth(_initial: number, fitted: number): number | undefined {
  return fitted;
}

export const FLOW_PALETTE_WIDTH = 148;
export const FLOW_CANVAS_MIN = 360;
export const FLOW_PANEL_MIN = 280;
export const FLOW_PANEL_DEFAULT = 320;
export const FLOW_PANEL_REPORT = 640;
export const FLOW_PANEL_MAX = 720;

export function flowPanelWidth(preferred: number, total: number, nav: number, palette: number): number {
  return fittedColumnWidth(preferred, total, nav + palette + FLOW_CANVAS_MIN, FLOW_PANEL_MIN, FLOW_PANEL_MAX);
}
