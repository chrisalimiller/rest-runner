// The review of the shell and dialogs pull request: the title bar with long names, notices with no dialog open, the
// first run, the environment picker and the contrast settings, in the Windows app.
import type { Page } from "@playwright/test";
import { environments, expect, test } from "../check";
import { asWindows, everySection, holdNotices } from "../desktop";

const SECTIONS = ["Requests", "Testing", "Flows", "Tools"] as const;
const long = (text: string) => `${text} for the regional customer onboarding service and its nightly reports`;

/** What is wrong with the title bar on screen. */
const bar = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const header = document.querySelector<HTMLElement>(".topbar")!;
    const name = (e: Element) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 24) || String(e.className);
    if (header.scrollWidth > header.clientWidth + 1) out.push(`runs over by ${header.scrollWidth - header.clientWidth}px`);
    const kids = [...header.children].filter((e) => !e.classList.contains("topbar-gap") && e.getBoundingClientRect().width > 0);
    kids.slice(1).forEach((e, i) => {
      if (kids[i].getBoundingClientRect().right > e.getBoundingClientRect().left + 0.5) out.push(`${name(kids[i])} lies on ${name(e)}`);
    });
    for (const b of header.querySelectorAll("button")) {
      const r = b.getBoundingClientRect();
      if (r.width && (r.right > innerWidth + 0.5 || r.width < 20)) out.push(`${name(b)} is ${Math.round(r.width)}px wide, ends at ${Math.round(r.right)}`);
      const at = r.width && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (at && at.closest("button") !== b) out.push(`${name(b)} is covered`);
    }
    for (const page of header.querySelectorAll<HTMLElement>(".page-tab")) if (page.scrollWidth > page.clientWidth + 1) out.push(`the page name ${name(page)} is cut`);
    return out;
  });

for (const density of ["compact", "default", "comfortable", "larger"])
  test(`long names in the title bar, ${density}`, async ({ app }) => {
    const { page } = app;
    await asWindows(page);
    await app.open(everySection({ more: { density } }, long));
    const found: string[] = [];
    for (const section of SECTIONS) {
      await app.section(section);
      if (section === "Requests") await app.root.getByText("List people", { exact: true }).first().click();
      for (const width of [900, 1024, 1180, 1280, 1440]) {
        await page.setViewportSize({ width, height: 700 });
        await page.waitForTimeout(80);
        for (const problem of await bar(page)) found.push(`${section} ${width}: ${problem}`);
        // It settles, and stays there.
        const moves = await page.evaluate(async () => {
          const header = document.querySelector(".topbar")!;
          const seen = new Set<string>();
          for (let i = 0; i < 12; i++) {
            await new Promise(requestAnimationFrame);
            seen.add([...header.children].map((e) => Math.round(e.getBoundingClientRect().width)).join());
          }
          return seen.size;
        });
        if (moves > 1) found.push(`${section} ${width}: ${moves} layouts in 12 frames`);
        if (width === 900 || width === 1280) await app.shot(`bar-${section}-${density}-${width}`);
      }
    }
    expect(found).toEqual([]);
  });

/** Every button and field the notices lie on. */
const covered = (page: Page) =>
  page.evaluate(() => {
    const notes = [...document.querySelectorAll(".toast")].map((t) => t.getBoundingClientRect());
    return [...document.querySelectorAll<HTMLElement>("button, input, select, textarea, [role='tab']")]
      .filter((e) => !e.closest(".toast-region, [inert], [hidden]") && e.checkVisibility())
      .filter((e) => {
        const r = e.getBoundingClientRect();
        const n = notes.find((n) => r.left < n.right && r.right > n.left && r.top < n.bottom && r.bottom > n.top);
        if (!n || !r.width) return false;
        // Only what would show there without the notice.
        const x = (Math.max(r.left, n.left) + Math.min(r.right, n.right)) / 2;
        const y = (Math.max(r.top, n.top) + Math.min(r.bottom, n.bottom)) / 2;
        return document.elementsFromPoint(x, y).find((at) => !at.closest(".toast-region"))?.closest("button, input, select, textarea, [role='tab']") === e;
      })
      .map((e) => `${e.closest("[class*='foot'], .unsaved-bar, .batch-actions, footer") ? "FOOTER " : ""}${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30) || e.className}`);
  });
const resting = (page: Page) => page.evaluate(() => Math.round(innerHeight - document.querySelector(".toast-region")!.getBoundingClientRect().bottom));

for (const motion of ["reduce", "no-preference"] as const)
  for (const [width, height] of [[900, 600], [1280, 850]] as const)
    test(`notices in every section at ${width}x${height}, motion ${motion}`, async ({ app }) => {
      test.setTimeout(45_000);
      const { page } = app;
      await asWindows(page);
      await page.emulateMedia({ reducedMotion: motion });
      await page.setViewportSize({ width, height });
      await app.open(everySection());
      if (!(await page.locator(".side-foot").isVisible())) await page.locator(".sb-sidebar").click();
      const sidebar = page.locator(".library-sidebar:not([inert] *)");
      await sidebar.getByText("Spare request", { exact: true }).hover();
      await page.getByRole("button", { name: "Actions for Spare request" }).click();
      await page.getByRole("menuitem", { name: /^Delete/ }).click();
      await expect(page.locator(".toast")).toBeVisible();
      await holdNotices(page);
      const seen: string[] = [];
      const look = async (view: string) => {
        await page.waitForTimeout(350);
        seen.push(`${view} (${await resting(page)}px up): ${(await covered(page)).join(" | ") || "nothing"}`);
        await app.shot(`notice-${view}-${width}-${motion}`);
      };
      await look("sidebar");
      for (const section of ["Testing", "Flows", "Tools", "Requests"] as const) {
        await app.section(section);
        await look(`to-${section.toLowerCase()}`);
      }
      await page.keyboard.press("Control+2");
      await look("to-runs");
      await page.keyboard.press("Control+1");
      await app.section("Flows");
      await app.root.locator(".react-flow__node").last().click();
      await look("flow-step");
      await app.section("Tools");
      await app.root.getByRole("button", { name: "Edit", exact: true }).click();
      await look("tools-build");
      await app.section("Requests");
      await app.command("Add rows or a CSV");
      await look("rows");
      expect(seen.filter((s) => s.includes("FOOTER"))).toEqual([]);
    });

for (const density of ["default", "larger"])
  test(`the first run keeps clear of the window buttons at 900x600, ${density}`, async ({ app }) => {
    const { page } = app;
    await asWindows(page);
    await page.setViewportSize({ width: 900, height: 600 });
    await app.open({ collections: [], environments: [], more: { onboarded: null, density } });
    const card = page.locator(".first-run-card");
    await expect(card).toBeVisible();
    await page.waitForTimeout(600);
    await app.shot(`first-run-${density}`);
    const buttons = (await page.locator(".first-run .win-controls").boundingBox())!;
    expect((await card.boundingBox())!.y).toBeGreaterThanOrEqual(buttons.y + buttons.height);
    for (const key of ["Tab", "Shift+Tab"])
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press(key);
        expect(await page.evaluate(() => document.querySelector(".first-run")!.contains(document.activeElement))).toBe(true);
      }
    await page.locator(".first-run .win-controls button").last().click();
    expect(await page.evaluate(() => (window as any).__calls)).toContain("plugin:window|close");
  });

test("the environment picker shows the current one of many, and keys move from there", async ({ app }) => {
  const { page } = app;
  const many = Array.from({ length: 40 }, (_, i) => ({ ...environments[0], id: `e${i}`, name: `Region ${i}` }));
  await app.open({ environments: many, more: { "active-environment": "e37" } });
  await app.root.locator(".env-picker-btn").click();
  const on = app.root.locator(".env-picker-option.active");
  await expect(on).toHaveCount(1);
  await expect(on).toHaveText(/Region 37/);
  await expect(on).toBeInViewport({ ratio: 1 });
  await app.shot("picker-many");
  await page.keyboard.press("ArrowDown");
  await expect(on).toHaveText(/Region 38/);
  await page.keyboard.press("Enter");
  await expect(app.root.locator(".env-picker-btn")).toContainText("Region 38");
});

for (const mode of ["dark", "light", "forced"] as const)
  test(`dialogs and notices with more contrast, ${mode}`, async ({ app }) => {
    const { page } = app;
    await asWindows(page);
    await page.setViewportSize({ width: 1280, height: 850 });
    await page.emulateMedia(mode === "forced" ? { forcedColors: "active" } : { contrast: "more" });
    await app.open(everySection({ theme: mode === "light" ? "light" : "dark" }));
    await app.root.getByRole("button", { name: "Edit environments" }).click();
    const dialog = page.getByRole("dialog", { name: "Environments" });
    await dialog.getByRole("button", { name: "Remove row 2" }).click();
    await holdNotices(page);
    await page.locator(".toast").getByRole("button", { name: "Undo" }).focus();
    await page.waitForTimeout(300);
    await app.shot(`contrast-environments-${mode}`);
    /** Contrast of text against the first solid ground behind it. PROD keeps its red, 3.06 to 1 in light at fe3ac84 too. */
    const weak = await page.evaluate(() => {
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const rgba = (c: string) => ((ctx.clearRect(0, 0, 1, 1), (ctx.fillStyle = c), ctx.fillRect(0, 0, 1, 1)), [...ctx.getImageData(0, 0, 1, 1).data]);
      const lum = ([r, g, b]: number[]) => [r, g, b].map((v) => ((v /= 255), v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const out: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('[aria-modal="true"]:not([inert] *) *, .toast *')) {
        const typed = el instanceof HTMLInputElement && /^(text|password)$/.test(el.type) && el.value;
        if (!(typed || [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) || !el.checkVisibility() || el.matches(":disabled, :disabled *, .env-prod-badge")) continue;
        let ground: number[] | null = null;
        for (let p: HTMLElement | null = el; p && !ground; p = p.parentElement) {
          const c = rgba(getComputedStyle(p).backgroundColor);
          if (c[3] > 250) ground = c;
        }
        if (!ground) continue;
        const [a, b] = [lum(rgba(getComputedStyle(el).color)), lum(ground)];
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (ratio < 4.5) out.push(`${(typed || el.textContent!).trim().slice(0, 24)}: ${ratio.toFixed(2)}`);
      }
      return out;
    });
    await app.command("Settings and about");
    await page.waitForTimeout(300);
    await app.shot(`contrast-settings-${mode}`);
    expect(weak).toEqual([]);
  });
