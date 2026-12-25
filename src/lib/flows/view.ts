/** Where the canvas looks: when a flow opens, when its size changes, and when a step is picked. */

/** Below this zoom a flow doesn't fit readably, so it opens at zoom 1 on Start instead of shrinking to fit. */
export const READABLE_ZOOM = 0.45;
/** Manual zoom goes no lower than this. */
export const MIN_ZOOM = 0.3;
/** Below this zoom cards switch to a compact rendering. */
export const COMPACT_ZOOM = 0.6;
/** Padding around a fitted flow, as a share of the view. */
export const FIT_PADDING = 0.06;
/** A narrower canvas has no minimap: it would cover too much of it. */
export const MINIMAP_MIN_WIDTH = 600;
/** Room kept between a revealed step and the edge of the view. */
const REVEAL_MARGIN = 16;

/** Gap between the left edge of the view and Start when a big flow opens at zoom 1. */
export const START_LEFT_MARGIN = 48;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type InitialView = { kind: "fit" } | { kind: "centre"; x: number; y: number; zoom: 1 };

/** The zoom that would fit `bounds` into `view` with the standard padding. */
export function fitZoom(bounds: Box, view: { width: number; height: number }): number {
  if (bounds.width <= 0 || bounds.height <= 0 || view.width <= 0 || view.height <= 0) return 1;
  const usable = 1 - 2 * FIT_PADDING;
  return Math.min((view.width * usable) / bounds.width, (view.height * usable) / bounds.height);
}

/**
 * Fit the whole flow when it stays readable (zoom READABLE_ZOOM or more), otherwise zoom 1 with Start near the left edge,
 * vertically centred (or centred on the flow when it has no Start).
 */
export function chooseView(bounds: Box, view: { width: number; height: number }, start: Box | null): InitialView {
  if (fitZoom(bounds, view) >= READABLE_ZOOM) return { kind: "fit" };
  if (!start) return { kind: "centre", x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2, zoom: 1 };
  // Start sits near the left edge, so the flow runs to the right into view.
  return { kind: "centre", x: start.x + view.width / 2 - START_LEFT_MARGIN, y: start.y + start.height / 2, zoom: 1 };
}

/** How far to move one axis so that [from, from + length] lies inside [0, size]. The near edge wins when it can't. */
function shift(from: number, length: number, size: number): number {
  if (from < REVEAL_MARGIN) return REVEAL_MARGIN - from;
  const over = from + length - (size - REVEAL_MARGIN);
  return over > 0 ? -Math.min(over, from - REVEAL_MARGIN) : 0;
}

/** The smallest pan that brings `box` (in view pixels) into the view; zero when it is already there. */
export function revealPan(box: Box, view: { width: number; height: number }): { x: number; y: number } {
  return { x: shift(box.x, box.width, view.width), y: shift(box.y, box.height, view.height) };
}
