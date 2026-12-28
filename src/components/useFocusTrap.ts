import { useEffect, type RefObject } from "react";
import { usePageActive } from "./pageActive";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The id of the stack of notices (Toast.tsx). It sits outside every dialog but belongs to the one on top. */
export const NOTICES_ID = "notices";

/** Open traps, oldest first. Only the last one acts, and it owns the notices. */
const traps: HTMLElement[] = [];
const isVisible = (el: HTMLElement) => el.isConnected && el.getClientRects().length > 0 && !el.closest("[inert]");
function topTrap(): HTMLElement | undefined {
  for (let i = traps.length - 1; i >= 0; i--) {
    if (isVisible(traps[i])) return traps[i];
  }
}

/** `aria-modal` hides everything outside a dialog from a screen reader, so the top one has to own the notices. */
function ownNotices() {
  for (const trap of traps) trap.removeAttribute("aria-owns");
  topTrap()?.setAttribute("aria-owns", NOTICES_ID);
}

/** Where Tab or Shift+Tab goes next in a list of `count` focusable things, wrapping at the ends. -1 means leave it to the browser. */
export function nextFocusIndex(count: number, current: number, shift: boolean): number {
  if (count === 0) return -1;
  if (current === -1) return shift ? count - 1 : 0;
  const next = current + (shift ? -1 : 1);
  return next < 0 ? count - 1 : next >= count ? 0 : next;
}

function visibleFocusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.matches('[tabindex="-1"]') && !el.closest("[inert]") && (el.offsetParent !== null || el === document.activeElement));
}

const entryOf = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-autofocus]") ?? visibleFocusables(root)[0] ?? root;

/** Sends focus from a notice back to where it came from, or into the dialog on top when that is gone. */
export function leaveNotices(cameFrom: HTMLElement | null): void {
  const top = topTrap();
  const back = cameFrom && isVisible(cameFrom) && (!top || top.contains(cameFrom)) ? cameFrom : top && entryOf(top);
  if (back) back.focus({ preventScroll: true });
  else (document.activeElement as HTMLElement | null)?.blur();
}

/**
 * Keeps Tab and Shift+Tab inside a modal and the notices while it is open. Focus moves in when the modal opens
 * (to the element marked `data-autofocus`, or the first focusable thing) unless it is already inside.
 * Mark it rather than relying on `autoFocus`: a menu or sidebar that closes as the modal opens takes focus back
 * after `autoFocus` has run.
 * Pair it with `useEscape`, which puts focus back where it was when the modal closes.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active = true): void {
  const pageActive = usePageActive();
  useEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    traps.push(root);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.defaultPrevented || topTrap() !== root) return;
      const notices = document.getElementById(NOTICES_ID);
      const items = [...visibleFocusables(root), ...(notices ? visibleFocusables(notices) : [])];
      const next = nextFocusIndex(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
      const atEdge = e.shiftKey ? items.indexOf(document.activeElement as HTMLElement) <= 0 : items.indexOf(document.activeElement as HTMLElement) === items.length - 1;
      if (next === -1) {
        e.preventDefault();
        return;
      }
      // The browser's own order only holds inside the dialog: the notices are elsewhere in the document.
      if (atEdge || !root.contains(document.activeElement) || !root.contains(items[next])) {
        e.preventDefault();
        items[next].focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      traps.splice(traps.lastIndexOf(root), 1);
      root.removeAttribute("aria-owns");
      ownNotices();
    };
  }, [ref, active]);

  useEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    ownNotices();
    if (topTrap() === root && !root.contains(document.activeElement)) {
      entryOf(root).focus({ preventScroll: true });
    }
  }, [ref, active, pageActive]);
}
