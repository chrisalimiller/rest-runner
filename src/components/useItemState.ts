import { useEffect, useSyncExternalStore } from "react";
import type { ItemState } from "../lib/itemState";

export function useItemState<T extends object>(state: ItemState<T>, id: string): T {
  return useSyncExternalStore(state.subscribe, () => state.get(id));
}

const NOTICE_MS = 6000;

/** A notice goes away after it was on screen for six seconds. One that came while another item was open waits for its own item. */
export function useNoticeTimer(state: ItemState<{ notice: string | null }>, id: string): void {
  const { notice } = useItemState(state, id);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => state.set(id, { notice: null }), NOTICE_MS);
    return () => clearTimeout(t);
  }, [state, id, notice]);
}
