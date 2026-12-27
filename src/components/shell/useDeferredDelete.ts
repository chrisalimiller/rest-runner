import { useCallback, useEffect, useSyncExternalStore } from "react";
import { onRunsRemoved } from "../../lib/runs/runStore";
import { useToast } from "./Toast";

/** The runs whose delete can still be undone. Outside React, so a page opened meanwhile leaves them out too. */
let hidden: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
function change(edit: (ids: Set<string>) => void) {
  const next = new Set(hidden);
  edit(next);
  hidden = next;
  for (const l of [...listeners]) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/**
 * Deleting a saved run (kept in IndexedDB) with Undo: the run is hidden at once and only
 * removed for good when the Undo toast goes away. `hidden` holds the ids to leave out of lists.
 * `refresh` also runs when saved runs were removed elsewhere, such as by Clear in Settings.
 */
export function useDeferredDelete(remove: (id: string) => Promise<void>, refresh: () => void) {
  const toast = useToast();
  const ids = useSyncExternalStore(subscribe, () => hidden);

  useEffect(() => onRunsRemoved(refresh), [refresh]);

  const request = useCallback(
    (id: string, message: string) => {
      change((s) => s.add(id));
      const settle = () => change((s) => s.delete(id));
      toast.show({
        message,
        onUndo: settle,
        onExpire: () =>
          void remove(id).finally(() => {
            refresh();
            settle();
          }),
      });
    },
    [toast, remove, refresh],
  );

  return { hidden: ids, request };
}
