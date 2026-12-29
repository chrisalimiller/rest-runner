import { useCallback, useEffect, useSyncExternalStore } from "react";
import { deferDeleteRuns, onRunsRemoved } from "../../lib/runs/runStore";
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
const deferRun = async (id: string) => {
  const deletion = await deferDeleteRuns([id]);
  return deletion.count > 0 ? deletion : undefined;
};

export function useDeferredDelete(refresh: () => void, defer: (id: string) => Promise<{ undo: () => Promise<void>; commit: () => Promise<void> } | undefined> = deferRun) {
  const toast = useToast();
  const ids = useSyncExternalStore(subscribe, () => hidden);

  useEffect(() => onRunsRemoved(refresh), [refresh]);

  const request = useCallback(
    (id: string, message: string) => {
      void defer(id).then(
        (deletion) => {
          if (!deletion) return;
          change((s) => s.add(id));
          const settle = () => change((s) => s.delete(id));
          const undoDelete = () =>
            void deletion.undo().then(
              () => {
                settle();
                refresh();
              },
              () =>
                toast.show({
                  message: "Could not undo deletion. The run is still hidden.",
                  action: { label: "Retry", onAction: undoDelete },
                }),
            );
          toast.show({
            message,
            onUndo: undoDelete,
            onExpire: () =>
              void deletion.commit().then(
                () => settle(),
                () => toast.show({ message: "Could not finish deleting the saved run. It stays hidden and will be retried on restart." }),
              ).finally(refresh),
          });
        },
        () => toast.show({ message: "Could not delete the saved run." }),
      );
    },
    [toast, defer, refresh],
  );

  return { hidden: ids, request };
}
