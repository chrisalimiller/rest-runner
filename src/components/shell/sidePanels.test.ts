import { describe, expect, it } from "vitest";
import { escapeClosesPanel } from "./sidePanelEscape";

const press = { key: "Escape", defaultPrevented: false, isComposing: false, inField: false, inPopup: false, modalOpen: false, dragging: false, panelOnScreen: true };

describe("Escape from the page", () => {
  it("closes the side panel", () => {
    expect(escapeClosesPanel(press)).toBe(true);
  });

  it.each([
    ["another key", { key: "Enter" }],
    ["a press something already handled", { defaultPrevented: true }],
    ["an IME composition", { isComposing: true }],
    ["a press in a text field or select", { inField: true }],
    ["a press inside a dialog, menu or list", { inPopup: true }],
    ["a press while a dialog is open", { modalOpen: true }],
    ["a press during a drag", { dragging: true }],
    ["a panel that is open but not on screen", { panelOnScreen: false }],
  ])("leaves %s alone", (_name, change) => {
    expect(escapeClosesPanel({ ...press, ...change })).toBe(false);
  });
});
