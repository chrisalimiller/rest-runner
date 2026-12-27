import { useLayoutEffect, type RefObject } from "react";

const kept = new Map<string, number>();

/** An editor that comes back on screen is scrolled to where it was left. `key` names the editor and its item. */
export function useKeptScroll(key: string, ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const top = kept.get(key);
    if (top) el.scrollTop = top;
    return () => void kept.set(key, el.scrollTop);
  }, [key, ref]);
}
