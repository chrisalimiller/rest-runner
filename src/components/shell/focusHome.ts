import { useEffect, useRef } from "react";

/** Where the focus belongs on each page when what had it is gone. */
const HOMES = [
  '.library-main [role="tab"][aria-selected="true"]',
  '.library-sidebar [role="treeitem"][aria-current]',
  '.library-sidebar [role="treeitem"][tabindex="0"]',
  "#item-panel",
  "#request-panel",
  '.runs-mode [role="option"][tabindex="0"], .runs-mode [role="row"][tabindex="0"]',
  ".runs-filters button",
];

const page = () => document.querySelector<HTMLElement>(".root-section:not([hidden])");
const isLost = () => {
  const el = document.activeElement;
  return !el || el === document.body || (el instanceof HTMLElement && (el.getClientRects().length === 0 || !!el.closest("[inert]")));
};

/** What had the focus on a page when it was left, so coming back continues there. */
const left = new WeakMap<HTMLElement, HTMLElement>();
export function rememberFocus(): void {
  const from = page();
  const el = document.activeElement;
  if (from && el instanceof HTMLElement && from.contains(el)) left.set(from, el);
}

/** For an effect that runs when a tab or a page changes: what is there at the start took nothing's place. */
export function useKeepFocus(shown: string): void {
  const was = useRef(shown);
  useEffect(() => {
    if (was.current === shown) return;
    was.current = shown;
    keepFocus();
  }, [shown]);
}

/** Puts the focus back on the page when what had it was removed or hidden. A dialog, and focus that is somewhere, are left alone. */
export function keepFocus(): void {
  window.setTimeout(() => {
    const root = page();
    if (!root || !isLost() || [...document.querySelectorAll('[aria-modal="true"]')].some((el) => el.getClientRects().length > 0)) return;
    const was = left.get(root);
    const candidates = [was, ...HOMES.map((home) => root.querySelector<HTMLElement>(home))];
    candidates.find((el) => el?.isConnected && el.getClientRects().length > 0 && !el.closest("[inert]"))?.focus({ preventScroll: true });
  }, 0);
}
