import { useSyncExternalStore } from "react";

/** Whether the Import dialog is open. Shared by the collections sidebar, the environment manager and Quick open. */
let open = false;
const listeners = new Set<() => void>();

function set(next: boolean) {
  open = next;
  listeners.forEach((l) => l());
}

/** Files the dialog should read as soon as it opens (a file chosen somewhere else, such as the Tools sidebar's Import). */
let pending: File[] = [];

export const openImportDialog = (): void => set(true);
/** Opens the Import dialog with these files already added. */
export const openImportDialogWith = (files: File[]): void => {
  pending = files;
  set(true);
};
/** The files waiting for the dialog, once: a second call gets none. */
export function takePendingImportFiles(): File[] {
  const files = pending;
  pending = [];
  return files;
}
export const closeImportDialog = (): void => set(false);

export function useImportDialog(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
  );
}
