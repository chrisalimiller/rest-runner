import { useSyncExternalStore } from "react";

/**
 * The sidebar of the Library, as the status bar's toggle sees it. The sidebar's state lives in the Library;
 * the Library publishes whether it is open and how to flip it, and the status bar reads this to draw the button.
 */
export interface LibrarySidebarControl {
  open: boolean;
  /** Pushing the panes aside (wide window) rather than floating over them. */
  docked: boolean;
  toggle: () => void;
}

let control: LibrarySidebarControl | null = null;
const listeners = new Set<() => void>();

/** Called by the Library whenever the sidebar opens or closes. Pass null when it goes away. */
export function publishLibrarySidebar(next: LibrarySidebarControl | null): void {
  if (control === next || (control && next && control.open === next.open && control.docked === next.docked && control.toggle === next.toggle)) return;
  control = next;
  listeners.forEach((l) => l());
}

export function useLibrarySidebar(): LibrarySidebarControl | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => control,
  );
}
