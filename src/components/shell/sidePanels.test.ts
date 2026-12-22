import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { escapeClosesPanel } from "./sidePanelEscape";

const press = { key: "Escape", defaultPrevented: false, isComposing: false, inField: false, inPopup: false, modalOpen: false };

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
  ])("leaves %s alone", (_name, change) => {
    expect(escapeClosesPanel({ ...press, ...change })).toBe(false);
  });
});

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const panels = read("src/components/panelsSidebarMotion.css");
const zIndexes = (css: string, selector: string) =>
  [...css.matchAll(/(?:^|\n)\s*([^{}\n]+?)\s*\{([^}]*)\}/g)].filter((m) => m[1] === selector).flatMap((m) => [...m[2].matchAll(/z-index: (\d+)/g)].map((z) => Number(z[1])));

describe("side panel layering", () => {
  const overlay = panels.slice(panels.indexOf("@media (max-width: 1099.98px)"), panels.indexOf("/* Flows:"));

  it("floats over the content only below 1100px, and takes its own space above that", () => {
    expect(overlay).toContain(".app-body > .side-panel-slot {");
    expect(panels.slice(0, panels.indexOf("@media (max-width: 1099.98px)"))).not.toContain("position: absolute");
  });

  it("keeps dialogs and sheets above a floating panel", () => {
    const slot = Math.max(...zIndexes(overlay, ".app-body > .side-panel-slot"));
    for (const [css, selector] of [[read("src/styles.css"), ".modal-backdrop"], [read("src/layout.css"), ".sheet-backdrop"]]) {
      expect(Math.max(...zIndexes(css, selector))).toBeGreaterThan(slot);
    }
  });
});
