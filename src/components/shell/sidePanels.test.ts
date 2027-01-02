import { readdirSync, readFileSync } from "node:fs";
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

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const files = (ext: string) => (readdirSync("src", { recursive: true }) as string[]).filter((f) => f.endsWith(ext) && !f.includes(".test.")).map((f) => read(`src/${f.replace(/\\/g, "/")}`));

/** Every innermost CSS rule as [selector, body]. */
const rules = files(".css").flatMap((css) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m) => m[1].split(",").map((selector) => [selector.trim(), m[2]] as const)),
);
const zIndexOf = (body: string) => body.match(/(?:^|;)\s*z-index:\s*(\d+)/)?.[1];
/** The classes of the element a selector styles (its last compound). */
const subject = (selector: string) => [...(selector.split(/[\s>+~]+/).pop() ?? "").matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
const zFor = (name: string) => rules.filter(([selector]) => subject(selector).includes(name)).flatMap(([, body]) => zIndexOf(body) ?? []).map(Number);

describe("stacking", () => {
  // A full-window backdrop is anything CSS pins over the whole window, any class named like one,
  // and every class an element carries along with either (quick open's own class).
  const pinned = rules.filter(([, body]) => /position:\s*fixed/.test(body) && /inset:\s*0\s*(;|$)/.test(body.trim())).flatMap(([selector]) => subject(selector));
  const classNames = files(".tsx").flatMap((tsx) => [...tsx.matchAll(/"([\w -]+)"/g)].map((m) => m[1].split(/\s+/)));
  const seeds = new Set([...pinned, ...classNames.flat().filter((c) => c.endsWith("-backdrop"))]);
  const backdrops = new Set(seeds);
  for (const list of classNames) if (list.some((c) => seeds.has(c))) list.forEach((c) => backdrops.add(c));
  const dialogLayer = Math.max(...zFor("modal-backdrop"));
  const slot = Math.max(...zFor("side-panel-slot"));

  it("finds the full-window backdrops", () => {
    expect([...backdrops]).toEqual(expect.arrayContaining(["modal-backdrop", "sheet-backdrop", "quick-open-backdrop", "first-run"]));
  });

  it("puts every full-window backdrop on the one dialog layer", () => {
    const off = [...backdrops].flatMap((name) => zFor(name).filter((z) => z !== dialogLayer).map((z) => `.${name}: ${z}`));
    expect(off).toEqual([]);
  });

  it("keeps dialogs above a side panel, and the top bar's popovers above it too", () => {
    expect(dialogLayer).toBeGreaterThan(slot);
    expect(Math.max(...zFor("topbar"))).toBeGreaterThan(slot);
    expect(Math.max(...zFor("topbar"))).toBeLessThan(dialogLayer);
  });
});

describe("side panel placement", () => {
  const panels = read("src/components/panelsSidebarMotion.css");
  const docked = panels.slice(panels.indexOf("@media (min-width: 1100px)"), panels.indexOf("/* Flows: NodeSettings"));

  it("starts every panel below the top bar", () => {
    const body = rules.find(([selector]) => selector === ".app-body > .side-panel-slot")?.[1];
    expect(body).toContain("top: var(--topbar-h);");
    // A height of its own would push the slot past `bottom` and over the status bar.
    for (const [selector, rule] of rules) if (selector.endsWith(".side-panel-slot")) expect(rule).not.toMatch(/(^|;)\s*height:/);
  });

  it("makes room under the top bar from 1100px, and leaves a flow floating", () => {
    expect(docked).toContain(".mode:not(:has(.flows-layout))");
    expect(docked).toContain("padding-right: 320px;");
    // The bar is not inside the page, so nothing has to pull it back out.
    expect(docked).not.toContain(".topbar");
  });
});
