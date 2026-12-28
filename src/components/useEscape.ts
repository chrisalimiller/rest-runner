import { useEffect, useRef } from "react";
import { usePageActive } from "./pageActive";
import { keepFocus } from "./shell/focusHome";

/** Open overlays, oldest first. Only the last one reacts to Escape. */
const stack: { order: number }[] = [];
let nextOrder = 0;

const isVisibleFocus = (el: HTMLElement | null | undefined): el is HTMLElement =>
  !!el && el.isConnected && el.getClientRects().length > 0 && !el.closest("[inert]");

/**
 * Closes an overlay (modal, sheet or side panel) with Escape.
 * Only the most recently opened overlay on the visible page responds, and a key press
 * already handled by something inside it (an editor's autocomplete, an inline rename)
 * is left alone. When the overlay closes, focus goes back to where it was before it opened
 * if that element is still visible, or to the active page's focus home.
 */
export function useEscape(onEscape: () => void, active = true): void {
  const pageActive = usePageActive();
  const pageActiveRef = useRef(pageActive);
  pageActiveRef.current = pageActive;
  const live = active && pageActive;
  const callback = useRef(onEscape);
  callback.current = onEscape;
  const entry = useRef<{ order: number } | null>(null);
  useEffect(() => {
    if (!active) entry.current = null;
  }, [active]);
  // Taken while rendering: an `autoFocus` inside the overlay moves focus during the commit, before any effect runs.
  const opener = useRef<HTMLElement | null>(null);
  const wasActive = useRef(false);
  if (active && !wasActive.current) {
    const el = typeof document === "undefined" || typeof HTMLElement === "undefined" ? null : document.activeElement;
    opener.current = el && el instanceof HTMLElement && el !== document.body ? el : null;
  }
  wasActive.current = active;

  useEffect(() => {
    if (!live) return;
    const overlay = entry.current ??= { order: nextOrder++ };
    stack.push(overlay);
    stack.sort((a, b) => a.order - b.order);
    const before = opener.current;

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (stack[stack.length - 1] !== overlay) return;
      e.preventDefault();
      callback.current();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
      const i = stack.lastIndexOf(overlay);
      if (i >= 0) stack.splice(i, 1);
      // Switching to another page hides this subtree without closing its overlay: do not pull focus back here.
      if (!pageActiveRef.current) return;
      if (isVisibleFocus(before)) before.focus();
      else if (!document.activeElement || document.activeElement === document.body || !isVisibleFocus(document.activeElement as HTMLElement)) {
        keepFocus();
      }
    };
  }, [live]);
}
