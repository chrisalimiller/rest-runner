import type { Flow } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { expect, suite, test, testCase } from "../check";

// T00146, T00147: Requests inspector single row when one column is hidden (side-by-side and stacked).
test("Requests inspector uses a single row when request is folded or response is hidden, side-by-side and stacked", async ({ app, api }) => {
  api.on("GET /local/people", { status: 200, json: [{ id: 1, name: "Ada" }] });
  await app.open({ section: "requests" });
  const inspector = app.page.locator(".inspector").first();

  for (const width of [1280, 640]) {
    await app.page.setViewportSize({ width, height: 800 });
    await expect(inspector).toBeVisible();
    const both = await inspector.evaluate((el) => {
      const cs = getComputedStyle(el);
      return cs.gridTemplateRows.trim().split(/\s+/).length;
    });
    expect(both, `rows with both panes at ${width}px (stacked at 640px)`).toBe(width === 640 ? 3 : 1); // request, splitter, response

    // Fold the request pane (if button available) or toggle class to measure the computed rule at this container width.
    const foldedRows = await inspector.evaluate((el) => {
      const prev = el.getAttribute("class") ?? "";
      el.classList.add("request-folded");
      el.classList.remove("response-hidden");
      const rows = getComputedStyle(el).gridTemplateRows.trim().split(/\s+/);
      // The one row takes the whole height, not a part of it.
      const unused = el.clientHeight - parseFloat(rows[0]);
      el.setAttribute("class", prev);
      return { count: rows.length, unused };
    });
    expect(foldedRows.count, `request-folded at ${width}px`).toBe(1);
    expect(foldedRows.unused, `request-folded at ${width}px`).toBeLessThanOrEqual(1);

    const hiddenRows = await inspector.evaluate((el) => {
      const prev = el.getAttribute("class") ?? "";
      el.classList.add("response-hidden");
      el.classList.remove("request-folded");
      const rows = getComputedStyle(el).gridTemplateRows.trim().split(/\s+/);
      // The one row takes the whole height, not a part of it.
      const unused = el.clientHeight - parseFloat(rows[0]);
      el.setAttribute("class", prev);
      return { count: rows.length, unused };
    });
    expect(hiddenRows.count, `response-hidden at ${width}px`).toBe(1);
    expect(hiddenRows.unused, `response-hidden at ${width}px`).toBeLessThanOrEqual(1);
  }
});

// T01102: Copy caret is at least 24px wide at every density.
test("Copy caret is at least 24px wide at every density", async ({ app, api }) => {
  api.on("GET /local/people", { status: 200, json: [{ id: 1, name: "Ada" }] });
  await app.open({ section: "requests" });
  await app.openItem("List people");
  await app.root.getByRole("button", { name: /^Send/ }).click();
  const caret = app.page.locator(".copy-split-caret").first();
  await expect(caret).toBeVisible();

  for (const density of ["compact", "default", "comfortable", "larger"] as const) {
    await app.page.evaluate((d) => {
      if (d === "default") delete document.documentElement.dataset.density;
      else document.documentElement.dataset.density = d;
    }, density);
    const width = await caret.evaluate((el) => el.getBoundingClientRect().width);
    expect(width, `density=${density}`).toBeGreaterThanOrEqual(24);
  }
});

// T02194: CopyMenu in a narrow editor strip hides only the text label, keeping the icon visible.
test("CopyMenu in a narrow editor strip hides the text label and keeps the icon visible", async ({ app }) => {
  await app.open({ section: "requests" });
  await app.openItem("Add person");
  await app.page.setViewportSize({ width: 420, height: 800 });
  const strip = app.page.locator(".editor-strip").first();
  await app.root.getByRole("tab", { name: /^Body/ }).first().click();
  await expect(strip).toBeVisible();
  const label = strip.locator(".copy-split-label").first();
  const icon = strip.locator(".copy-split-main svg").first();
  await expect(label).toBeHidden();
  await expect(icon).toBeVisible();
  const box = await icon.boundingBox();
  expect(box && box.width > 0 && box.height > 0).toBe(true);
});

// T02208: Save shortcut hint in the unsaved bar is not faded.
test("shortcut hint on Save in the unsaved bar is not faded", async ({ app }) => {
  await app.open({ section: "requests" });
  // Edit the URL so the unsaved bar appears.
  const url = app.root.getByRole("textbox", { name: "URL" }).first();
  await url.fill("http://api.example.test/local/people?changed=1");
  const hint = app.page.locator(".unsaved-bar .kbd-hint").first();
  await expect(hint).toBeVisible();
  const style = await hint.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { opacity: cs.opacity, color: cs.color };
  });
  expect(Number(style.opacity)).toBe(1);
  const rgba = style.color.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)$/);
  if (rgba) expect(Number(rgba[1])).toBe(1);
});

// T02214: Use mode layout stacks under 720px, avoids horizontal overflow, and respects reduced motion.
test("Tools Use mode stacks under 720px, prevents horizontal overflow, and honors reduced motion", async ({ app }) => {
  const tool: Tool = {
    id: "layout-tool",
    name: "Layout",
    description: "",
    inputs: [],
    calls: [],
    layout: { sections: [{ id: "s1", title: "Overview" }] },
    blocks: [
      { id: "b1", type: "note", title: "Left", text: "One", fields: [], row: 0, span: 6, sectionId: "s1" },
      { id: "b2", type: "note", title: "Right", text: "Two", fields: [], row: 0, span: 6, sectionId: "s1" },
    ],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
  };
  await app.page.emulateMedia({ reducedMotion: "reduce" });
  await app.open({ section: "tools", tools: [tool], more: { "tool-open": "layout-tool" } });
  await app.page.setViewportSize({ width: 640, height: 800 });

  const left = app.page.locator("section").filter({ hasText: "Left" }).first();
  const right = app.page.locator("section").filter({ hasText: "Right" }).first();
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();

  const layout = await app.page.evaluate(() => {
    const pane = document.querySelector(".tool-pane, .tools-layout") as HTMLElement | null;
    const cards = [...document.querySelectorAll(".tool-block")].map((el) => el.getBoundingClientRect());
    const chev = document.querySelector(".tool-section-chev");
    const chevTransition = chev ? getComputedStyle(chev).transitionDuration : "missing";
    return {
      overflow: pane ? pane.scrollWidth - pane.clientWidth : 0,
      firstBottom: cards[0]?.bottom ?? 0,
      secondTop: cards[1]?.top ?? 0,
      firstLeft: cards[0]?.left ?? 0,
      secondLeft: cards[1]?.left ?? 0,
      chevTransition,
    };
  });
  expect(layout.overflow).toBeLessThanOrEqual(1);
  expect(layout.secondTop).toBeGreaterThanOrEqual(layout.firstBottom - 1);
  expect(Math.abs(layout.firstLeft - layout.secondLeft)).toBeLessThanOrEqual(1);
  expect(layout.chevTransition).toBe("0s");
  await expect(app.page.locator(".tool-scroll").first()).toHaveCSS("overflow-x", "hidden");

  // The tool's own width decides, not the window's: a wide window with a narrow tool stacks too.
  await app.page.setViewportSize({ width: 1280, height: 800 });
  const pane = app.page.locator(".tool-pane").first();
  const stackedAt = async (paneWidth: number) => {
    await pane.evaluate((el, w) => Object.assign((el as HTMLElement).style, { width: `${w}px`, flex: "none" }), paneWidth);
    const [a, b] = await Promise.all([left.boundingBox(), right.boundingBox()]);
    return Math.abs(a!.x - b!.x) <= 1;
  };
  expect(await stackedAt(719)).toBe(true);
  expect(await stackedAt(720)).toBe(false);
});

// T02214: Build mode has a resize handle on a block, and none in a tool narrower than 720px.
test("Tools Build mode drops the resize handle under 720px and keeps it still with reduced motion", async ({ app }) => {
  const tool: Tool = {
    id: "build-tool",
    name: "Build",
    description: "",
    inputs: [],
    calls: [],
    blocks: [{ id: "b1", type: "note", title: "Left", text: "One", fields: [], row: 0, span: 6 }],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
  };
  await app.page.emulateMedia({ reducedMotion: "reduce" });
  await app.open({ section: "tools", tools: [tool], more: { "tool-open": "build-tool" } });
  await app.page.setViewportSize({ width: 1280, height: 800 });
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  const handle = app.page.locator(".build-resize-handle").first();
  await expect(handle).toBeVisible();
  const grip = await handle.evaluate((el) => {
    const cs = getComputedStyle(el, "::after");
    return { content: cs.content, transition: cs.transitionDuration };
  });
  expect(grip).toEqual({ content: '""', transition: "0s" });
  await app.page.locator(".tool-pane").first().evaluate((el) => Object.assign((el as HTMLElement).style, { width: "700px", flex: "none" }));
  await expect(handle).toBeHidden();
});

// T02755: ConfirmProductionDialog draws focus ring on Cancel whenever it has focus (not only focus-visible).
test("ConfirmProductionDialog draws a focus ring on Cancel when focused programmatically", async ({ app, api }) => {
  api.on("GET /production/people", { status: 200, json: [] });
  await app.open({ section: "requests", environment: "production" });
  await app.openItem("List people");
  await app.root.getByRole("button", { name: /^Send/ }).click();
  const dialog = app.page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  // The dialog opened after a click, so Cancel has focus without being :focus-visible.
  await expect(cancel).toBeFocused();
  expect(await cancel.evaluate((el) => el.matches(":focus-visible"))).toBe(false);
  const shadow = () => cancel.evaluate((el) => getComputedStyle(el).boxShadow);
  const ring = await cancel.evaluate((el) => {
    const probe = el.parentElement!.appendChild(document.createElement("div"));
    probe.style.boxShadow = "var(--focus-ring)";
    const value = getComputedStyle(probe).boxShadow;
    probe.remove();
    return value;
  });
  expect(ring).not.toBe("none");
  await expect.poll(shadow).toBe(ring);
  await cancel.evaluate((el) => (el as HTMLElement).blur());
  await expect.poll(shadow).not.toBe(ring);
  await cancel.click();
});

// T02765-T02767: every full-window backdrop is on the one dialog layer, above the side panels and the top bar.
test("dialog backdrops share one layer above the top bar and side panels", async ({ app }) => {
  await app.open({ section: "requests" });
  await app.page.setViewportSize({ width: 1280, height: 800 });

  const { layers, topbarZ, slotZ } = await app.page.evaluate(() => {
    // Every class any stylesheet names, so a new backdrop is found without being listed here.
    const names = new Set<string>();
    const walk = (rules: CSSRuleList) => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule) for (const m of rule.selectorText.matchAll(/\.([a-zA-Z][\w-]*)/g)) names.add(m[1]);
        if ("cssRules" in rule) walk(rule.cssRules as CSSRuleList);
      }
    };
    for (const sheet of document.styleSheets) walk(sheet.cssRules);
    const layers: Record<string, string> = {};
    for (const name of names) {
      for (const className of name.endsWith("-backdrop") ? [name, `modal-backdrop ${name}`] : [name]) {
        const el = document.body.appendChild(Object.assign(document.createElement("div"), { className }));
        const cs = getComputedStyle(el);
        const covers = cs.position === "fixed" && [cs.top, cs.right, cs.bottom, cs.left].every((v) => v === "0px");
        if ((covers || className.includes("-backdrop")) && cs.zIndex !== "auto") layers[className] = cs.zIndex;
        el.remove();
      }
    }
    const z = (selector: string) => Number(getComputedStyle(document.querySelector(selector)!).zIndex);
    return { layers, topbarZ: z(".topbar"), slotZ: z(".app-body > .side-panel-slot") };
  });

  const dialogZ = layers["modal-backdrop"];
  expect(Object.keys(layers)).toEqual(expect.arrayContaining(["modal-backdrop", "sheet-backdrop", "modal-backdrop quick-open-backdrop", "first-run"]));
  expect(Object.entries(layers).filter(([, z]) => z !== dialogZ)).toEqual([]);
  expect(Number(dialogZ)).toBeGreaterThan(slotZ);
  expect(topbarZ).toBeGreaterThan(slotZ);
  expect(topbarZ).toBeLessThan(Number(dialogZ));
});

// T02768, T02769: a side panel sits between the top bar and the status bar. From 1100px the page makes room, a flow does not.
test("a side panel sits below the top bar and is docked from 1100px, except beside a flow", async ({ app }) => {
  const flow: Flow = { id: "f1", name: "Flow", description: "", nodes: [{ id: "start", type: "start", position: { x: 0, y: 0 } }], edges: [] };
  await app.open({ section: "requests", flows: [flow] });
  // Stands in for a panel: the layout rules only care that the slot has a child.
  const openPanel = () =>
    app.page.evaluate(() => {
      const panel = Object.assign(document.createElement("div"), { className: "probe-panel" });
      panel.style.cssText = "width: 320px; height: 100%";
      document.querySelector(".app-body > .side-panel-slot")!.appendChild(panel);
    });
  const padding = () => app.page.locator(".mode").filter({ visible: true }).first().evaluate((el) => getComputedStyle(el).paddingRight);

  await app.page.setViewportSize({ width: 1280, height: 800 });
  await openPanel();
  const box = (selector: string) => app.page.locator(selector).first().boundingBox();
  const [topbar, slot, status] = [await box(".topbar"), await box(".app-body > .side-panel-slot"), await box(".status-bar")];
  expect(Math.abs(slot!.y - (topbar!.y + topbar!.height))).toBeLessThanOrEqual(1);
  expect(slot!.y + slot!.height).toBeLessThanOrEqual(status!.y + 1);
  await expect.poll(padding).toBe("320px");

  await app.page.setViewportSize({ width: 1099, height: 800 });
  await expect.poll(padding).toBe("0px");

  await app.page.setViewportSize({ width: 1280, height: 800 });
  await app.section("Flows");
  await expect(app.page.locator(".flows-layout").first()).toBeVisible();
  await expect.poll(padding).toBe("0px");
});

// T03905: The Last run column of a suite stacks by the width of the editor container, not the window.
test("suite Last run column stacks when the editor narrows while the window stays wide", async ({ app }) => {
  const s = suite("s1", "Checks", [testCase("c1", "List", "http://api.example.test/local/people", [])]);
  await app.open({ section: "testing", suites: [s] });
  await app.page.setViewportSize({ width: 1280, height: 800 });

  const mode = app.page.locator(".testing-mode").first();
  await expect(mode).toBeVisible();

  const colsAt = async (editorWidth: number) =>
    mode.evaluate((el, w) => {
      const prev = (el as HTMLElement).style.width;
      (el as HTMLElement).style.width = `${w}px`;
      const runbook = el.querySelector(".runbook") ?? el.appendChild(Object.assign(document.createElement("div"), { className: "runbook" }));
      const added = !el.querySelector(".runbook") || runbook.textContent === "";
      const cols = getComputedStyle(runbook).gridTemplateColumns.trim().split(/\s+/).length;
      if (added && runbook.textContent === "") runbook.remove();
      (el as HTMLElement).style.width = prev;
      return cols;
    }, editorWidth);

  const wideCols = await colsAt(1200);
  const narrowCols = await colsAt(520);
  expect(wideCols).toBeGreaterThanOrEqual(2);
  expect(narrowCols).toBe(1);
});
