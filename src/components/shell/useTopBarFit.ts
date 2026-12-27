import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { MAX_FIT_LEVEL, nextFitLevel } from "../../lib/topBar";

/** Width the header's content needs, ignoring the stretchy spacer: children, the gaps between them, and padding. */
function neededWidth(header: HTMLElement): number {
  const style = getComputedStyle(header);
  const gap = parseFloat(style.columnGap) || 0;
  const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  const kids = Array.from(header.children).filter((c) => !c.classList.contains("topbar-gap")) as HTMLElement[];
  return kids.reduce((sum, k) => sum + k.offsetWidth, 0) + gap * Math.max(0, kids.length) + pad;
}

/**
 * How far the top bar has had to collapse (0 to 3) to stay on one row. It measures the real header, so it
 * accounts for the text size and the window buttons, which a window width alone cannot. A new `resetKey` starts
 * the measuring over, such as when the number of environments changes.
 */
export function useTopBarFit(ref: RefObject<HTMLElement | null>, resetKey: string | number = ""): number {
  const [level, setLevel] = useState(0);
  // Content needed at each level the last time it was on screen; the difference is what a level gives back.
  const needs = useRef<number[]>([]);
  const lastKey = useRef("");
  const levelRef = useRef(0);
  levelRef.current = level;

  const measure = () => {
    const header = ref.current;
    if (!header || header.clientWidth === 0) return;
    const key = String(resetKey);
    if (key !== lastKey.current) {
      lastKey.current = key;
      needs.current = [];
      if (levelRef.current !== 0) {
        setLevel(0);
        return;
      }
    }
    const cur = levelRef.current;
    const need = neededWidth(header);
    needs.current[cur] = need;
    const overflow = header.scrollWidth - header.clientWidth;
    const spare = header.clientWidth - need;
    const below = needs.current[cur - 1];
    // Unknown until measured; a level never visited cannot be known to fit, so it is not tried.
    const nextNeeds = cur > 0 && below !== undefined ? Math.max(0, below - need) : Number.POSITIVE_INFINITY;
    const next = nextFitLevel(cur, overflow, spare, nextNeeds);
    if (next !== cur) setLevel(Math.min(MAX_FIT_LEVEL, next));
  };

  // After every render, so each new level is measured as soon as it lays out and before it paints.
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const header = ref.current;
    if (!header || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(header);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return level;
}
