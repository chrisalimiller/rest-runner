import { expect, test } from "../check";

const pages = ["General", "Keyboard shortcuts", "About & updates"];
const ways = ["Close button", "×", "Escape", "backdrop"] as const;

for (const page of pages)
  test(`an invalid time limit is in view with focus after closing from ${page}`, async ({ app }) => {
    await app.page.setViewportSize({ width: 900, height: 600 });
    await app.open();
    await app.page.getByRole("button", { name: "Settings and about" }).click();
    const settings = app.page.getByRole("dialog", { name: "Settings" });
    const limit = settings.getByLabel("Request time limit (seconds)");
    const error = settings.getByRole("alert").filter({ hasText: "Enter a whole number from 0 to" });
    for (const [i, way] of ways.entries()) {
      await limit.fill(["", "-1", "1.5", "99999999"][i]);
      // Away from the field first: another page, or the top of this one.
      await settings.getByRole("button", { name: page, exact: true }).click();
      await settings.locator(".update-body").evaluate((e) => e.scrollTo(0, 0));
      if (way === "Close button") await settings.locator(".update-foot").getByRole("button", { name: "Close" }).click();
      else if (way === "×") await settings.locator(".modal-head").getByRole("button", { name: "Close" }).click();
      else if (way === "Escape") await app.page.keyboard.press("Escape");
      else await app.page.mouse.click(4, 4);
      // A click outside brings the field into view but then takes the focus away.
      if (way !== "backdrop") await expect.soft(limit, way).toBeFocused({ timeout: 1000 });
      await expect.soft(limit, way).toBeInViewport({ ratio: 1, timeout: 1000 });
      await expect.soft(error, way).toBeInViewport({ ratio: 1, timeout: 1000 });
    }
    await app.shot(`refused-from-${page.split(" ")[0].toLowerCase()}`);
    await limit.fill("20");
    await app.page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
    expect(await app.stored("request-timeout-seconds")).toBe(20);
  });
