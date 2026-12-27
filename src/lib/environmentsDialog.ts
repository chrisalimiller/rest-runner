import { useSyncExternalStore } from "react";

/** Whether the environment editor is open, and the variable it starts on. Any page can open it. */
interface State {
  open: boolean;
  focusVarId?: string;
}

let state: State = { open: false };
const listeners = new Set<() => void>();
const set = (next: State) => {
  state = next;
  for (const l of [...listeners]) l();
};

export const openEnvironments = (focusVarId?: string): void => set({ open: true, focusVarId });
export const closeEnvironments = (): void => set({ open: false });

export function useEnvironmentsDialog(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => state,
  );
}
