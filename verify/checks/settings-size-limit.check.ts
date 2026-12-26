import { expect, test } from "../check";

for (const [width, height] of [[900, 600], [1280, 850]])
  test(`closing Settings with an invalid size limit shows why it stays open at ${width}x${height}`, async ({ app }) => {
    await app.page.setViewportSize({ width, height });
    await app.open();
    await app.page.getByRole("button", { name: "Settings and about" }).click();
    const settings = app.page.getByRole("dialog", { name: "Settings" });
    await settings.getByLabel("Response size limit (bytes)").fill("");
    await settings.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await settings.locator(".update-foot").getByRole("button", { name: "Close" }).click();
    await app.page.waitForTimeout(400);
    const open = await settings.count();
    await app.shot(`size-limit-${width}x${height}`);
    const error = settings.getByRole("alert").filter({ hasText: "Enter a whole number from 1 to" });
    const seen = open ? await error.evaluate((e) => new Promise<number>((done) => new IntersectionObserver(([x]) => done(x.intersectionRatio)).observe(e))) : -1;
    console.log(`SIZE ${test.info().project.name} ${width}x${height} dialog still open: ${open === 1} | share of the reason in view: ${seen}`);
    expect(open === 0 || seen === 1).toBe(true);
  });
