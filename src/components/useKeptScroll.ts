import { useLayoutEffect, type RefObject } from "react";

const kept = new Map<string, number>();

/** Once its tab is closed, an item opens at the top. */
export function forgetScroll(itemId: string): void {
  for (const key of kept.keys()) if (key.startsWith(`${itemId} `)) kept.delete(key);
}

/** An editor that comes back on screen is scrolled to where it was left. `part` tells the scrolling parts of one item apart. */
export function useKeptScroll(itemId: string, part: string, ref: RefObject<HTMLElement | null>): void {
  const key = `${itemId} ${part}`;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const top = kept.get(key);
    if (top) el.scrollTop = top;
    return () => void kept.set(key, el.scrollTop);
  }, [key, ref]);
}
