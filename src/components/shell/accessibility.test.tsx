import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { nameFromVisible } from "./accessibleName";
import { QuickOpen } from "./QuickOpen";

const noop = () => {};
const layout = readFileSync("src/layout.css", "utf8");

describe("nameFromVisible", () => {
  it("starts with the visible text and adds the rest once", () => {
    expect(nameFromVisible("Variables", "Variables")).toBe("Variables");
    expect(nameFromVisible("3 unfilled", "Variables")).toBe("3 unfilled, Variables");
    expect(nameFromVisible("Acme", "Certificates in use", "a certificate has expired")).toBe("Acme, Certificates in use, a certificate has expired");
    expect(nameFromVisible("Certificates", "Certificates", "")).toBe("Certificates");
  });
});

describe("quick open listbox", () => {
  const ctx = { section: "requests", environments: [], activeEnvId: null, theme: "system", density: "default", actions: {} } as never;
  const commands = [{ id: "c", title: "A command", keywords: "", group: "View", enabled: () => true, run: noop }] as never;
  const html = renderToStaticMarkup(<QuickOpen mode="requests" commands={commands} ctx={ctx} onClose={noop} onPick={noop} onClearHistory={noop} />);
  const list = html.slice(html.indexOf('role="listbox"'), html.indexOf('class="quick-open-foot'));

  it("holds only groups of options; headings are hidden from assistive tech", () => {
    expect(list).toContain('role="group"');
    expect(list).toMatch(/<div class="quick-open-group-head" aria-hidden="true">/);
    expect(list).not.toMatch(/<p[ >]/);
    for (const button of list.match(/<button[^>]*>/g)!) expect(button).toContain('role="option"');
  });
});

describe("Copy caret", () => {
  it("is at least 24px wide at every density", () => {
    expect(layout).toMatch(/\.copy-split-caret \{[^}]*width: max\(24px, calc\(24px \* var\(--ui-scale\)\)\);/);
  });
});
