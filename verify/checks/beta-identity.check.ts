// The beta says which app it is, and never looks for updates.
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test, type App } from "../check";
import { asWindows, everySection } from "../desktop";

/** The desktop app, reporting the version this worktree builds (the beta), or 0.3.10 for a build from before it. */
async function open(app: App, theme: "light" | "dark", width: number, height: number) {
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
  await app.page.setViewportSize({ width, height });
  await app.page.emulateMedia({ colorScheme: theme });
  await asWindows(app.page);
  await app.page.addInitScript((beta) => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> } };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd, args) => (cmd === "plugin:app|version" && document.title.includes("Beta") ? beta : invoke(cmd, args));
  }, version);
  await app.open(everySection({ section: "requests", theme }));
}

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });

for (const theme of ["light", "dark"] as const)
  for (const [width, height] of [[1280, 820], [900, 600]] as const)
    test(`pictures of the top bar and Settings, ${theme} at ${width}x${height}`, async ({ app }) => {
      await open(app, theme, width, height);
      const id = `${theme}-${width}`;
      await expect(app.root.locator(".topbar")).toBeVisible();
      await app.shot(`topbar-${id}`);
      await app.page.keyboard.press("Control+,");
      await expect(settings(app.page)).toBeVisible();
      await app.page.waitForTimeout(900);
      await app.shot(`settings-${id}`);
      await settings(app.page).getByRole("button", { name: "About & updates" }).click();
      await expect(settings(app.page).getByText("Installed version")).toContainText(/v0\.\d/);
      await app.page.waitForTimeout(300);
      await app.shot(`about-${id}`);
    });

for (const [width, height] of [[1280, 820], [900, 600]] as const)
  test(`the top bar says Beta without taking room from the controls at ${width}x${height}`, async ({ app }) => {
    await open(app, "dark", width, height);
    await expect(app.page).toHaveTitle("REST Runner Beta");
    const brand = app.root.getByRole("img", { name: "REST Runner Beta" });
    await expect(brand.getByText("Beta", { exact: true })).toBeInViewport({ ratio: 1 });
    const boxes = () =>
      brand.evaluate((lockup) => {
        const box = (s: string) => lockup.querySelector(s)!.getBoundingClientRect().toJSON() as DOMRect;
        return { lockup: lockup.getBoundingClientRect().toJSON() as DOMRect, mark: box(".brand-mark"), name: box(".brand-name"), beta: box(".brand-beta"), bar: lockup.parentElement!.getBoundingClientRect().toJSON() as DOMRect };
      });
    const b = await boxes();
    // As wide as the mark, the gap and the wordmark alone, so what follows sits where it did.
    expect(b.lockup.width).toBeCloseTo(b.mark.width + 9 + b.name.width, 0);
    expect(b.beta.top).toBeGreaterThanOrEqual(b.name.bottom - 1);
    expect(b.beta.bottom).toBeLessThan(b.bar.bottom);
    // Where the bar is squeezed and drops the wordmark, the label moves under the mark.
    await app.root.locator(".topbar").evaluate((bar) => bar.setAttribute("data-fit-max", ""));
    const tight = await brand.evaluate((lockup) => ({ lockup: lockup.getBoundingClientRect().width, mark: lockup.querySelector(".brand-mark")!.getBoundingClientRect().width, beta: lockup.querySelector(".brand-beta")!.getBoundingClientRect().toJSON() as DOMRect, bar: lockup.parentElement!.getBoundingClientRect().bottom }));
    expect(tight.lockup - tight.mark).toBeLessThanOrEqual(2);
    expect(tight.beta.bottom).toBeLessThan(tight.bar);
    await expect(brand.getByText("Beta", { exact: true })).toBeVisible();
  });

test("Settings says beta builds are installed by hand and offers no update check", async ({ app }) => {
  await open(app, "dark", 1280, 820);
  await app.page.keyboard.press("Control+,");
  await expect(settings(app.page).getByRole("heading", { name: "Settings Beta" })).toBeVisible();
  await settings(app.page).getByRole("button", { name: "About & updates" }).click();
  await expect(settings(app.page).getByRole("heading", { name: "About REST Runner Beta" })).toBeVisible();
  await expect(settings(app.page).getByText("Beta builds are installed by hand.")).toBeVisible();
  await expect(settings(app.page).getByRole("button", { name: /Check for updates/ })).toHaveCount(0);
  expect(await app.page.evaluate(() => (window as unknown as { __calls: string[] }).__calls.filter((c) => c.includes("updater")))).toEqual([]);
});
