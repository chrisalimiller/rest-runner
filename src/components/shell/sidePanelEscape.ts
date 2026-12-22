import { useEffect } from "react";
import { closeSidePanel, getSidePanels } from "../../lib/sidePanels";
import { isEditableTarget } from "../../lib/shortcuts";

export interface EscapePress {
  key: string;
  defaultPrevented: boolean;
  isComposing: boolean;
  /** Typed into a field, select or editor. */
  inField: boolean;
  /** From inside a dialog, menu or list, which close themselves. */
  inPopup: boolean;
  modalOpen: boolean;
}

/** Whether an Escape that nothing else wanted should close the Variables or Certificates panel. */
export function escapeClosesPanel(press: EscapePress): boolean {
  return press.key === "Escape" && !press.defaultPrevented && !press.isComposing && !press.inField && !press.inPopup && !press.modalOpen;
}

const POPUP = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/** Escape with focus on the page closes the open side panel. With focus inside it, the panel handles the key itself. */
export function useSidePanelEscape(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const inPopup = !!target?.closest(POPUP);
      const modalOpen = [...document.querySelectorAll('[aria-modal="true"]')].some((el) => el.getClientRects().length > 0);
      // Decided after every other listener has run, whatever order they were added in, so that theirs win.
      setTimeout(() => {
        const { key, defaultPrevented, isComposing } = e;
        if (!escapeClosesPanel({ key, defaultPrevented, isComposing, inField: isEditableTarget(target), inPopup, modalOpen })) return;
        const open = getSidePanels();
        if (open.variables) closeSidePanel("variables");
        if (open.certificates) closeSidePanel("certificates");
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
