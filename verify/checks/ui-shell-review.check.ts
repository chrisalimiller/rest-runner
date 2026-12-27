// The review of the shell and dialogs pull request: every dialog in the desktop window, at both sizes and all four
// densities, with a notice up. The keychain, native windows and the macOS menu bar are stubbed.
import type { Page } from "@playwright/test";
import { expect, test } from "../check";
import { asWindows, everySection, holdNotices } from "../desktop";

type App = Parameters<Parameters<typeof test>[2]>[0]["app"];

async function showSidebar(app: App) {
  const foot = app.page.locator(".side-foot:not([inert] *)");
  await expect(app.page.locator(".library-sidebar[inert], [inert] .library-sidebar")).toHaveCount(0);
  if (!(await foot.isVisible())) await app.page.locator(".sb-sidebar").click();
  await expect(foot).toBeVisible();
}
async function treeMenu(app: App, name: string, item: RegExp) {
  await showSidebar(app);
  await app.page.locator(".library-sidebar").getByText(name, { exact: true }).hover();
  await app.page.getByRole("button", { name: `Actions for ${name}` }).click();
  // By key: at the Larger density the notice lies on the end of a menu that opens low in the sidebar.
  await app.page.getByRole("menuitem", { name: item }).press("Enter");
}
/** Leaves a notice with Undo on screen for the rest of the check. */
async function leaveNotice(app: App) {
  await treeMenu(app, "Spare request", /^Delete/);
  await expect(app.page.locator(".toast")).toBeVisible();
  await holdNotices(app.page);
}
const production = (app: App) => app.command("Environment: Production");
const local = (app: App) => app.command("Environment: Local");

/** Every dialog and sheet, each opened from wherever the one before left the app. `after` undoes what opening it changed. */
function everyDialog(app: App): Record<"shell" | "requests" | "sections", { name: string; open: () => Promise<unknown>; after?: () => Promise<unknown> }[]> {
  const { page, root } = app;
  const dialog = (name: string | RegExp) => page.getByRole("dialog", { name });
  const requests = async () => {
    await app.section("Requests");
    await root.getByText("List people", { exact: true }).first().click();
  };
  return {
    shell: [
    { name: "quick-open", open: () => page.keyboard.press("Control+k") },
    { name: "shortcuts", open: () => app.command("Keyboard shortcuts") },
    { name: "settings", open: () => page.keyboard.press("Control+Comma") },
    { name: "settings-shortcuts", open: async () => (await page.keyboard.press("Control+Comma"), await dialog("Settings").getByRole("button", { name: "Keyboard shortcuts" }).click()) },
    { name: "settings-about", open: async () => (await page.keyboard.press("Control+Comma"), await dialog("Settings").getByRole("button", { name: "About & updates" }).click()) },
    { name: "environments", open: () => root.getByRole("button", { name: "Edit environments" }).click() },
    { name: "curl", open: () => app.command("Import from cURL…") },
    { name: "curl-filled", open: async () => (await app.command("Import from cURL…"), await page.getByRole("textbox", { name: "cURL command" }).fill("curl http://api.example.test/local/people -H 'Authorization: Bearer demo-token'"), await page.getByRole("button", { name: "Create request" }).hover()) },
    { name: "environments-compare", open: async () => (await root.getByRole("button", { name: "Edit environments" }).click(), await dialog("Environments").getByText("Compare", { exact: true }).click()) },
    { name: "import", open: () => app.command("Import…") },
    {
      name: "import-review",
      open: async () => {
        await app.command("Import…");
        await dialog("Import").getByRole("button", { name: "Paste text…" }).click();
        await dialog("Import").getByRole("textbox", { name: "Pasted text" }).fill("region=eu-demo\n");
        await dialog("Import").getByRole("button", { name: "Add pasted text" }).press("Enter");
        await dialog("Import").getByRole("button", { name: "Review" }).click();
      },
    },
    {
      name: "import-finished",
      open: async () => {
        await app.command("Import…");
        await dialog("Import").getByRole("button", { name: "Paste text…" }).click();
        await dialog("Import").getByRole("textbox", { name: "Pasted text" }).fill("region=eu-demo\n");
        await dialog("Import").getByRole("button", { name: "Add pasted text" }).press("Enter");
        await dialog("Import").getByRole("button", { name: "Review" }).click();
        await dialog("Import").getByRole("button", { name: /^Import \d/ }).click();
        await expect(dialog("Import").getByRole("heading", { name: "Import finished" })).toBeVisible();
      },
    },
    ],
    requests: [
    { name: "export", open: () => app.command("Export workspace…") },
    { name: "move", open: async () => (await requests(), await treeMenu(app, "Get person", /^Move to/)) },
    { name: "example", open: () => treeMenu(app, "Get person", /^Add example/) },
    { name: "delete-used", open: () => treeMenu(app, "Get person", /^Delete/) },
    { name: "delete-many", open: () => treeMenu(app, "My project", /^Delete the collection/) },
    { name: "save", open: async () => (await app.command("New request"), await root.getByRole("textbox", { name: "URL" }).fill("http://api.example.test/new"), await page.keyboard.press("Control+s")) },
    { name: "production-send", open: async () => (await requests(), await production(app), await root.getByRole("button", { name: /^Send/ }).first().click()), after: () => local(app) },
    {
      name: "production-batch",
      open: async () => {
        await requests();
        await app.command("Run with CSV");
        await root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2") });
        await production(app);
        await root.getByRole("button", { name: "Run 2 requests" }).click();
      },
    },
    ],
    sections: [
    { name: "production-suite", open: async () => (await app.section("Testing"), await production(app), await root.getByRole("button", { name: /^Run suite/ }).click()), after: () => local(app) },
    { name: "run-settings", open: () => root.getByRole("button", { name: /Run settings/ }).click() },
    { name: "production-flow", open: async () => (await app.section("Flows"), await production(app), await root.getByRole("button", { name: /^Run( |$)/ }).first().click()), after: () => local(app) },
    { name: "tool-settings", open: async () => (await app.section("Tools"), await root.getByRole("button", { name: "Edit", exact: true }).click(), await root.getByRole("button", { name: "Settings", exact: true }).click()) },
    {
      name: "tool-connect",
      open: async () => {
        const pageTab = root.getByRole("tab", { name: "Page", exact: true });
        if (await pageTab.isVisible()) await pageTab.click();
        await root.locator(".build-block").first().click();
        await page.getByRole("button", { name: "More", exact: true }).click();
      },
    },
    { name: "production-sample", open: async () => (await production(app), await root.getByRole("button", { name: /^Look up( on Production)?$/ }).click()), after: () => local(app) },
    { name: "tool-action", open: async () => (await root.getByRole("button", { name: "Save and finish" }).click(), await root.getByRole("button", { name: /^Add person/ }).first().click()) },
    {
      name: "tool-unsaved",
      open: async () => {
        await root.getByRole("button", { name: "Edit", exact: true }).click();
        await root.getByRole("button", { name: "Settings", exact: true }).click();
        await dialog("Tool settings").getByRole("textbox").first().fill("Look up someone");
        await page.keyboard.press("Escape");
        await page.locator(".rtab-wrap.on .rtab-x").click();
      },
    },
    ],
  };
}

/** What is wrong with the dialog on top, in a few words each. */
const problems = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const box = (e: Element) => e.getBoundingClientRect();
    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
    const name = (e: Element) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30) || e.tagName;
    const modal = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].filter((e) => e.getClientRects().length && !e.closest("[inert]")).pop()!;
    const frame = box(modal);
    if (frame.left < -0.5 || frame.right > innerWidth + 0.5 || frame.bottom > innerHeight + 0.5 || frame.top < -0.5) out.push(`outside the window: ${JSON.stringify(frame)}`);
    const controls = [...document.querySelectorAll(".dialog-titlebar .win-controls")].filter((e) => !e.closest("[inert]")).pop();
    const seen = (e: Element) => {
      const r = box(e);
      if (!r.width || !r.height || getComputedStyle(e).visibility === "hidden") return false;
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowY !== "visible" && !hit(r, box(p))) return false;
      return true;
    };
    const items = [...modal.querySelectorAll<HTMLElement>("button, input, select, textarea, [tabindex='0']")].filter(seen);
    if (controls) {
      for (const e of items) if (hit(box(e), box(controls))) out.push(`under the window buttons: ${name(e)}`);
      for (const b of controls.querySelectorAll("button")) {
        const r = box(b);
        if (document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("button") !== b) out.push(`covered window button: ${name(b)}`);
      }
    } else out.push("no window buttons");
    const toast = document.querySelector(".toast");
    if (toast)
      for (const e of items.filter((e) => e.tagName === "BUTTON" && e.closest("[class*='foot'], [class*='actions']"))) if (hit(box(e), box(toast))) out.push(`footer button under the notice: ${name(e)}`);
    return out;
  });

const focusPlace = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    const top = [...document.querySelectorAll('[aria-modal="true"]')].filter((e) => e.getClientRects().length && !e.closest("[inert]")).pop();
    return el?.closest(".toast-region") ? "notice" : top?.contains(el) ? "dialog" : `outside: ${el?.tagName} ${el?.getAttribute("aria-label") ?? el?.textContent?.slice(0, 30)}`;
  });

test.use({ actionTimeout: 4000 });
for (const size of [{ width: 900, height: 600 }, { width: 1280, height: 850 }])
  for (const density of ["compact", "default", "comfortable", "larger"])
    for (const group of ["shell", "requests", "sections"] as const)
      test(`every dialog of ${group} at ${size.width}x${size.height}, ${density}`, async ({ app }) => {
        test.setTimeout(60_000);
        const { page } = app;
        await asWindows(page);
        await page.setViewportSize(size);
        await app.open(everySection({ more: { density } }));
        await leaveNotice(app);
        const found: string[] = [];
        const open = page.locator('[aria-modal="true"]:not([inert] *)');
        for (const dialog of everyDialog(app)[group]) {
          const { name } = dialog;
          await dialog.open();
          await expect(open.last(), name).toBeVisible();
          await page.waitForTimeout(250);
          await app.shot(`${name}-${density}-${size.width}`);
          for (const problem of await problems(page)) found.push(`${name}: ${problem}`);
          // The order of focus does not depend on the density.
          if (density === "default") {
            // Round with Tab and back: never behind the dialog, and past the notice both ways.
            for (const key of ["Tab", "Shift+Tab"]) {
              const places = new Set<string>();
              for (let i = 0; i < 70; i++) {
                await page.keyboard.press(key);
                const place = await focusPlace(page);
                places.add(place);
                if (place.startsWith("outside")) break;
                if (i > 5 && places.has("notice") && place === "dialog") break;
              }
              for (const place of places) if (place.startsWith("outside")) found.push(`${name}: ${key} went ${place}`);
              if (!places.has("notice")) found.push(`${name}: ${key} never reached the notice`);
            }
            // A window button works, and leaves the dialog open with focus in it.
            const calls = await page.evaluate(() => (window as any).__calls.length);
            await page.locator(".dialog-titlebar:not([inert] *) .win-controls button").last().click();
            if (!(await page.evaluate((n) => (window as any).__calls.slice(n).includes("plugin:window|close"), calls))) found.push(`${name}: Close did not reach the window`);
            const place = await focusPlace(page);
            if (place.startsWith("outside")) found.push(`${name}: after a window button focus is ${place}`);
          }
          await page.keyboard.press("Escape");
          // Escape in the notice only goes back to the dialog.
          if (await open.count()) await page.keyboard.press("Escape");
          await expect(page.locator('[aria-modal="true"]'), `${name} closed`).toHaveCount(0);
          await dialog.after?.();
        }
        expect(found).toEqual([]);
      });

/** Fills the browser's storage, so every save from here on is refused. */
const fillStorage = (page: Page) =>
  page.evaluate(() => {
    let filler = "";
    for (let n = 4_000_000; n > 100; n = Math.floor(n / 2))
      for (;;) {
        try {
          localStorage.setItem("filler", filler + "x".repeat(n));
          filler += "x".repeat(n);
        } catch {
          break;
        }
      }
  });

/** What the notice about refused saves covers, or is covered by, while a dialog is open. */
const underRefused = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const box = (e: Element) => e.getBoundingClientRect();
    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
    const notice = document.querySelector(".save-failure")!;
    const modal = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].filter((e) => e.getClientRects().length && !e.closest("[inert]")).pop()!;
    const [n, m] = [box(notice), box(modal)];
    if (hit(n, m)) out.push(`the notice (${Math.round(n.top)}-${Math.round(n.bottom)}) lies over the dialog (${Math.round(m.top)}-${Math.round(m.bottom)})`);
    if (m.bottom > innerHeight + 0.5) out.push(`the dialog ends ${Math.round(m.bottom - innerHeight)} px below the window`);
    for (const b of document.querySelectorAll(".dialog-titlebar:not([inert] *) .win-controls button")) if (hit(n, box(b))) out.push("the notice lies on a window button");
    const last = [...modal.querySelectorAll("[class*='foot'] button, [class*='actions'] button")].filter((b) => box(b).width).pop();
    if (last && box(last).bottom > Math.min(m.bottom, innerHeight) + 0.5) out.push(`cut off: ${last.textContent}`);
    return out;
  });

for (const windows of [true, false])
  for (const [size, density] of [[{ width: 900, height: 600 }, "default"], [{ width: 900, height: 600 }, "larger"], [{ width: 1280, height: 850 }, "default"]] as const)
    for (const group of ["shell", "requests", "sections"] as const)
      test(`while storage is full, the notice about it and every dialog of ${group} keep apart at ${size.width}x${size.height}, ${density}, ${windows ? "Windows" : "browser"} title bar`, async ({ app }) => {
        test.setTimeout(60_000);
        const { page } = app;
        if (windows) await asWindows(page);
        await page.setViewportSize(size);
        await app.open(everySection({ more: { density } }));
        await showSidebar(app);
        await app.root.getByText("List people", { exact: true }).first().click();
        await fillStorage(page);
        await app.root.getByRole("textbox", { name: "URL" }).fill(`http://api.example.test/${"long/".repeat(300)}`);
        // Over the editor in a small window, which cannot be typed in then.
        await showSidebar(app);
        const notice = page.locator(".save-failure");
        await expect(notice).toBeVisible();
        const found: string[] = [];
        const open = page.locator('[aria-modal="true"]:not([inert] *)');
        // An import is refused while storage is full, so it never finishes.
        for (const dialog of everyDialog(app)[group].filter((d) => d.name !== "import-finished")) {
          await dialog.open();
          await expect(open.last(), dialog.name).toBeVisible();
          await page.waitForTimeout(300);
          await expect(notice, dialog.name).toBeVisible();
          await app.shot(`refused-${dialog.name}-${density}-${size.width}-${windows ? "windows" : "browser"}`);
          for (const problem of await underRefused(page)) found.push(`${dialog.name}: ${problem}`);
          for (let i = 0; i < 3 && (await open.count()); i++) await page.keyboard.press("Escape");
          await expect(page.locator('[aria-modal="true"]'), `${dialog.name} closed`).toHaveCount(0);
          await dialog.after?.();
        }
        expect(found).toEqual([]);
      });
