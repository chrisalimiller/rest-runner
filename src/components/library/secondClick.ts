/** How soon after the first click a press belongs to the same double click. Only for events that carry no click count. */
const SOON_MS = 500;
let stop: (() => void) | null = null;

/**
 * After a click that takes away what was clicked: the second click of a double click would land on what lies under it.
 * It does nothing there, and `then` runs instead. The next first click ends the wait.
 */
export function catchSecondClick(then?: () => void): void {
  stop?.();
  const since = performance.now();
  const types = ["pointerdown", "mousedown", "mouseup", "click", "dblclick"] as const;
  const drop = (e: Event) => {
    // Without a default pointerdown there would be no mousedown, which says that this is a second click.
    if (e.type !== "pointerdown") e.preventDefault();
    e.stopImmediatePropagation();
  };
  const onEvent = (e: MouseEvent) => {
    if (e.type === "pointerdown") return performance.now() - since < SOON_MS ? drop(e) : undefined;
    if (e.detail > 1) {
      drop(e);
      if (e.type === "mousedown" && e.detail === 2) then?.();
    } else if (e.type === "mousedown") stop?.();
  };
  for (const type of types) window.addEventListener(type, onEvent, true);
  stop = () => {
    for (const type of types) window.removeEventListener(type, onEvent, true);
    stop = null;
  };
}
