import { useSyncExternalStore } from "react";
import { getIndentRainbow, subscribeIndentRainbow } from "../lib/indentRainbow";

/** Whether indent rainbow is on (Settings > General). Code views re-render the moment it changes. */
export function useIndentRainbow(): boolean {
  return useSyncExternalStore(subscribeIndentRainbow, getIndentRainbow, () => true);
}
