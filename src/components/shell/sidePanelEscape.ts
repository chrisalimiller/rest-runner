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
  /** A pointer button is held: a case, splitter or block is being dragged. */
  dragging: boolean;
  /** The open panel is drawn: a section can leave it open without showing it. */
  panelOnScreen: boolean;
}

/** Whether an Escape that nothing else wanted should close the Variables or Certificates panel. */
export function escapeClosesPanel(press: EscapePress): boolean {
  return press.key === "Escape" && !press.defaultPrevented && !press.isComposing && !press.inField && !press.inPopup && !press.modalOpen && !press.dragging && press.panelOnScreen;
}

const POPUP = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/** Escape with focus on the page closes the open side panel. With focus inside it, the panel handles the key itself. */
export function useSidePanelEscape(): void {
  useEffect(() => {
    let dragging = false;
    const press = () => (dragging = true);
    const release = () => (dragging = false);
    const releases = ["pointerup", "pointercancel", "dragend"];
    // Capture phase: some drag handlers stop the event from bubbling.
    window.addEventListener("pointerdown", press, true);
    releases.forEach((type) => window.addEventListener(type, release, true));
    // Not in the capture phase, which would also hear every element losing focus: the release can be missed
    // only when the whole window does.
    window.addEventListener("blur", release);
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const inPopup = !!target?.closest(POPUP);
      const modalOpen = [...document.querySelectorAll('[aria-modal="true"]')].some((el) => el.getClientRects().length > 0);
      // Decided after every other listener has run, whatever order they were added in, so that theirs win.
      const panelOnScreen = [...document.querySelectorAll("#variables-panel, #certificates-panel")].some((el) => el.getClientRects().length > 0);
      const held = dragging;
      setTimeout(() => {
        const { key, defaultPrevented, isComposing } = e;
        if (!escapeClosesPanel({ key, defaultPrevented, isComposing, inField: isEditableTarget(target), inPopup, modalOpen, dragging: held, panelOnScreen })) return;
        const open = getSidePanels();
        if (open.variables) closeSidePanel("variables");
        if (open.certificates) closeSidePanel("certificates");
      });
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", press, true);
      releases.forEach((type) => window.removeEventListener(type, release, true));
      window.removeEventListener("blur", release);
    };
  }, []);
}
