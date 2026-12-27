import { expect, test } from "../check";

test("refused tab storage warns before quit and keeps older saved bytes", async ({ app }) => {
  await app.open();
  const url = app.root.getByRole("textbox", { name: "URL" });
  await url.fill("http://api.example.test/original");
  await expect.poll(async () => JSON.stringify(await app.stored("tabs"))).toContain("/original");
  await app.page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "rest-runner.tabs") throw new DOMException("full", "QuotaExceededError");
      return write.call(this, key, value);
    };
  });
  await url.fill("http://api.example.test/unsaved-edit");
  await expect(app.page.locator(".save-failure")).toBeVisible();
  const prompt = await app.page.evaluate(() => {
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    return closing.defaultPrevented;
  });
  await app.start();
  await expect(url).toHaveValue("http://api.example.test/original");
  expect(prompt, "Unsaved request edit should ask before discarding").toBe(true);
});
