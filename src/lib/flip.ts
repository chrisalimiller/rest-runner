/** Tiny FLIP helpers (WAAPI). Browser-only: call from event handlers or effects, never during render. */

export type Rects = Map<string, { left: number; top: number }>;

const EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Reads the viewport position of every `[attr]` element inside a container, keyed by the attribute's value. */
export function snapshotRects(container: HTMLElement | null, attr: string): Rects {
  const out: Rects = new Map();
  if (!container) return out;
  for (const el of container.querySelectorAll<HTMLElement>(`[${attr}]`)) {
    const r = el.getBoundingClientRect();
    out.set(el.getAttribute(attr) ?? "", { left: r.left, top: r.top });
  }
  return out;
}

/** Glides every element from where the snapshot saw it to where it is now. Interrupts earlier glides cleanly. */
export function playFlip(container: HTMLElement | null, attr: string, before: Rects, duration: number, axes: "y" | "xy" = "y") {
  if (!container || before.size === 0) return;
  const els = [...container.querySelectorAll<HTMLElement>(`[${attr}]`)];
  // Settle any running glide first, so the layout position is read without a leftover transform.
  for (const el of els) if (el.getAnimations) el.getAnimations().forEach((a) => a.cancel());
  if (prefersReducedMotion()) return;
  for (const el of els) {
    const prev = before.get(el.getAttribute(attr) ?? "");
    if (!prev || typeof el.animate !== "function") continue;
    const r = el.getBoundingClientRect();
    const dy = prev.top - r.top;
    const dx = axes === "xy" ? prev.left - r.left : 0;
    if (Math.abs(dy) < 1 && Math.abs(dx) < 1) continue;
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }], { duration, easing: EASE });
  }
}
