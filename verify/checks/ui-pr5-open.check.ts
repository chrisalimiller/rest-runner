// Found by the second review of the shell and dialogs pull request and still open: it fails until the gap is 70px.
import { expect, test } from "../check";
import { asWindows, everySection } from "../desktop";

for (const windows of [true, false])
  test(`the longest notice about refused saves stays off the Run settings sheet at 900x600 with the largest text, ${windows ? "Windows" : "browser"} title bar`, async ({ app }) => {
    const { page } = app;
    if (windows) await asWindows(page);
    await page.setViewportSize({ width: 900, height: 600 });
    await app.open(everySection({ more: { density: "larger" } }));
    // Every save is refused from here on.
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("full", "QuotaExceededError");
      };
    });
    await app.root.getByRole("textbox", { name: "URL" }).fill("http://api.example.test/people");
    const notice = page.locator(".save-failure");
    await expect(notice).toBeVisible();
    // What it says once a save of each kind was refused.
    await notice.locator("span").first().evaluate((e) => ((e.firstChild as Text).data = "Could not save: Collections, Open tabs, History, Script variables, Environments."));
    await app.section("Testing");
    await app.root.getByRole("button", { name: /Run settings/ }).click();
    const sheet = page.getByRole("dialog", { name: "Run settings and data" });
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(400);
    await app.shot(`longest-notice-${windows ? "windows" : "browser"}`);
    const [above, below] = [(await notice.boundingBox())!, (await sheet.boundingBox())!];
    expect(Math.round(above.y + above.height), "the notice ends above the sheet").toBeLessThanOrEqual(Math.round(below.y));
  });
