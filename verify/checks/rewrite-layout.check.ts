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

    // Fold the request pane (if button available) or toggle class to measure the computed rule at this container width.
    const foldedRows = await inspector.evaluate((el) => {
      const prev = el.getAttribute("class") ?? "";
      el.classList.add("request-folded");
      el.classList.remove("response-hidden");
      const rows = getComputedStyle(el).gridTemplateRows.trim().split(/\s+/).length;
      el.setAttribute("class", prev);
      return rows;
    });
    expect(foldedRows, `request-folded at ${width}px`).toBe(1);

    const hiddenRows = await inspector.evaluate((el) => {
      const prev = el.getAttribute("class") ?? "";
      el.classList.add("response-hidden");
      el.classList.remove("request-folded");
      const rows = getComputedStyle(el).gridTemplateRows.trim().split(/\s+/).length;
      el.setAttribute("class", prev);
      return rows;
    });
    expect(hiddenRows, `response-hidden at ${width}px`).toBe(1);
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
      { id: "b1", type: "note", title: "Left", text: "One", fields: [], row: 0, span: 9, sectionId: "s1" },
      { id: "b2", type: "note", title: "Right", text: "Two", fields: [], row: 0, span: 3, sectionId: "s1" },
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
    const chevTransition = chev ? getComputedStyle(chev).transitionDuration : "0s";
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
  expect(parseFloat(layout.chevTransition)).toBe(0);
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
  await cancel.focus();
  const shadow = await cancel.evaluate((el) => getComputedStyle(el).boxShadow);
  expect(shadow).not.toBe("none");
  await cancel.click();
});

// T02765-T02769: Dialog/backdrop stacking and side panel placement below topbar and docked >= 1100px.
test("dialog backdrops share one layer above topbar and side panels, and side panel sits below topbar", async ({ app }) => {
  await app.open({ section: "requests" });
  await app.page.setViewportSize({ width: 1280, height: 800 });

  const metrics = await app.page.evaluate(() => {
    const zOf = (el: Element | null) => (el ? Number(getComputedStyle(el).zIndex) || 0 : 0);
    const topbar = document.querySelector(".topbar");
    const body = document.querySelector(".app-body");
    const slot = body?.querySelector(".side-panel-slot") ?? null;
    const probe = (cls: string) => {
      const el = document.createElement("div");
      el.className = cls;
      document.body.appendChild(el);
      const z = zOf(el);
      el.remove();
      return z;
    };
    const modalZ = probe("modal-backdrop");
    const sheetZ = probe("sheet-backdrop");
    const quickZ = probe("modal-backdrop quick-open-backdrop");
    const firstRunZ = probe("first-run");
    const topbarZ = zOf(topbar);
    const topbarBottom = topbar?.getBoundingClientRect().bottom ?? 0;
    let slotTop = 0;
    let slotZ = 0;
    if (body) {
      const temp = slot ?? document.createElement("div");
      if (!slot) {
        temp.className = "side-panel-slot";
        body.appendChild(temp);
      }
      slotZ = zOf(temp);
      slotTop = temp.getBoundingClientRect().top;
      if (!slot) temp.remove();
    } else {
      slotZ = probe("side-panel-slot");
    }
    const mode = document.querySelector(".mode");
    const modePadding = mode ? parseFloat(getComputedStyle(mode).paddingRight) : 0;
    return { modalZ, sheetZ, quickZ, firstRunZ, slotZ, topbarZ, topbarBottom, slotTop, modePadding };
  });

  expect(metrics.modalZ).toBeGreaterThan(0);
  expect(metrics.sheetZ).toBe(metrics.modalZ);
  expect(metrics.quickZ).toBe(metrics.modalZ);
  expect(metrics.firstRunZ).toBe(metrics.modalZ);
  expect(metrics.modalZ).toBeGreaterThan(metrics.slotZ);
  expect(metrics.topbarZ).toBeGreaterThan(metrics.slotZ);
  expect(metrics.topbarZ).toBeLessThan(metrics.modalZ);
  expect(metrics.slotTop).toBeGreaterThanOrEqual(metrics.topbarBottom - 1);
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
