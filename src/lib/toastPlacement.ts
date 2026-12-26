/** A rectangle in window coordinates, as `getBoundingClientRect` gives it. */
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface ToastSpace {
  viewportHeight: number;
  /** The stack of notices: where it sits sideways and how tall it is. */
  left: number;
  right: number;
  height: number;
  /** Its distance from the window's bottom when nothing is in the way. */
  resting: number;
  /** It never rises past this far from the window's top. */
  ceiling: number;
}

/** Room left between a notice and what it was lifted above. */
export const TOAST_GAP_PX = 8;

/**
 * The distance from the window's bottom at which the notices cover none of the footers. They start at `resting` and
 * rise above each footer they would lie on, until they clear them all or reach the ceiling.
 */
export function toastBottom(space: ToastSpace, footers: readonly Box[]): number {
  const highest = Math.max(space.resting, space.viewportHeight - space.ceiling - space.height);
  const beside = footers.filter((f) => f.left < space.right && f.right > space.left);
  let bottom = space.resting;
  // Lowest first: clearing one footer can put the notices on the next one up.
  for (const footer of [...beside].sort((a, b) => b.bottom - a.bottom)) {
    const lower = space.viewportHeight - bottom;
    if (footer.top < lower && footer.bottom > lower - space.height) bottom = space.viewportHeight - footer.top + TOAST_GAP_PX;
  }
  return Math.min(bottom, highest);
}
