import type { Page } from "@playwright/test";
import { expect, test } from "../check";

const pages = ["General", "Keyboard shortcuts", "About & updates"];
const ways = ["Close button", "×", "Escape", "backdrop"] as const;
const SIZE_ERROR = "Enter a whole number from 1 to 16,777,216.";
const TIME_ERROR = "Enter a whole number from 0 to 2,147,483.";

function dialog(page: Page) {
  const settings = page.getByRole("dialog", { name: "Settings" });
  return {
    settings,
    size: settings.getByLabel("Response size limit (bytes)"),
    time: settings.getByLabel("Request time limit (seconds)"),
    open: () => page.getByRole("button", { name: "Settings and about" }).click(),
    /** Goes to `from` and to its top, then closes. */
    async close(way: (typeof ways)[number], from = "General") {
      await settings.getByRole("button", { name: from, exact: true }).click();
      await settings.locator(".update-body").evaluate((e) => e.scrollTo(0, 0));
      if (way === "Close button") await settings.locator(".update-foot").getByRole("button", { name: "Close" }).click();
      else if (way === "×") await settings.locator(".modal-head").getByRole("button", { name: "Close" }).click();
      else if (way === "Escape") await page.keyboard.press("Escape");
      else await page.mouse.click(4, 4, { delay: 80 });
      // The focus is set twice. Look once both are done.
      await page.waitForTimeout(200);
    },
  };
}

for (const from of pages) {
  test(`each way to close from ${from} leads to the first invalid limit, then the next, then closes`, async ({ app }) => {
    await app.page.setViewportSize({ width: 900, height: 600 });
    await app.open();
    const { settings, size, time, open, close } = dialog(app.page);
    const shown = async (field: typeof size, reason: string, step: string) => {
      const error = settings.getByRole("alert").filter({ hasText: reason });
      await expect.soft(field, step).toBeFocused({ timeout: 500 });
      await expect.soft(field, step).toBeInViewport({ ratio: 1, timeout: 500 });
      await expect.soft(error, step).toBeInViewport({ ratio: 1, timeout: 500 });
      await expect.soft(field, step).toHaveAccessibleDescription(new RegExp(reason), { timeout: 500 });
      await expect.soft(settings.locator(".modal-head"), step).toBeInViewport({ ratio: 1, timeout: 500 });
      await expect.soft(settings.locator(".update-foot"), step).toBeInViewport({ ratio: 1, timeout: 500 });
    };
    for (const [i, way] of ways.entries()) {
      await open();
      await size.fill(["", "0", "1.5", "99999999"][i]);
      await close(way, from);
      await shown(size, SIZE_ERROR, `${way}: only the size limit`);

      await time.fill(["", "-1", "1.5", "99999999"][i]);
      await close(way, from);
      await shown(size, SIZE_ERROR, `${way}: both limits`);
      if (way === "backdrop") await app.shot(`both-from-${from.split(" ")[0].toLowerCase()}`);

      await size.fill(String(5000 + i));
      await close(way, from);
      await shown(time, TIME_ERROR, `${way}: the time limit is left`);

      await time.fill(String(20 + i));
      await close(way, from);
      await expect(settings, `${way}: both fixed`).toHaveCount(0);
      expect(await app.stored("response-limit")).toBe(5000 + i);
      expect(await app.stored("request-timeout-seconds")).toBe(20 + i);
    }
  });
}

test("after a refused close, focus stays where the user goes next", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open();
  const { settings, size, time, open, close } = dialog(app.page);
  await open();
  await size.fill("");
  for (const way of ways) {
    await close(way);
    await time.click();
    await time.press("End");
    await app.page.keyboard.type("1");
    await app.page.waitForTimeout(200);
    await expect.soft(time, `${way}, then a click`).toBeFocused({ timeout: 500 });
    await close(way);
    await app.page.keyboard.press("Tab");
    await app.page.waitForTimeout(200);
    await expect.soft(time, `${way}, then Tab`).toBeFocused({ timeout: 500 });
  }
  await expect(time).toHaveValue("3001111");
  await expect(settings).toHaveCount(1);
});

// Holds the app's animation frames, so that what the user does next comes before the second focus.
const hold = (page: Page) =>
  page.evaluate(() => {
    const held: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (f) => held.push(f);
    Object.assign(window, { release: () => held.splice(0).map((f) => f(performance.now())).length });
  });
const release = (page: Page) => page.evaluate(() => (window as unknown as { release(): number }).release());

test("a late frame leaves a closed, reopened or switched dialog alone", async ({ app }) => {
  await app.open();
  const { settings, size, open, close } = dialog(app.page);
  const opener = app.page.getByRole("button", { name: "Settings and about" });
  await open();
  await hold(app.page);

  await size.fill("");
  await close("Escape");
  await size.fill("5000");
  await app.page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  expect(await release(app.page)).toBeGreaterThan(0);
  await expect(opener).toBeFocused();

  await open();
  await size.fill("");
  await close("Escape");
  await size.fill("5001");
  await app.page.keyboard.press("Escape");
  await open();
  const first = await app.page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  expect(await release(app.page)).toBeGreaterThan(0);
  expect(await app.page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(first);

  await size.fill("");
  await close("Escape");
  const shortcuts = settings.getByRole("button", { name: "Keyboard shortcuts" });
  await shortcuts.click();
  expect(await release(app.page)).toBeGreaterThan(0);
  await expect(shortcuts).toBeFocused();
});
