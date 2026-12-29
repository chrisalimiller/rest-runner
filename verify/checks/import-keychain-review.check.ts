import { environments, expect, test } from "../check";
import { asWindows } from "../desktop";

test("the dialog stays open while an import waits for the keychain, and ends with its Undo", async ({ app }) => {
  await asWindows(app.page, { reads: "wait" });
  await app.open({ environments: environments.map((env) => ({
    ...env,
    vars: [...env.vars, { id: "review-secret", key: "token", value: "", enabled: true, secret: true }],
  })) });
  // The startup wait has timed out. Give the retry time for the interaction before releasing its read.
  await app.page.evaluate(() => {
    const original = window.setTimeout.bind(window);
    Object.defineProperty(window, "setTimeout", {
      configurable: true,
      value: (handler: TimerHandler, delay?: number, ...args: unknown[]) => original(handler, delay === 3000 ? 30000 : delay, ...args),
    });
  });
  await app.page.locator(".secret-banner.shell").getByRole("button", { name: "Retry" }).click();
  await app.command("Import…");
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  const name = "Waiting import";
  const workspace = { app: "rest-runner", version: 4, collections: [], environments: [{ id: "wait", name, vars: [] }], suites: [], flows: [] };
  const file = { name: "review.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(workspace)) };
  await dialog.locator("input[type=file]").setInputFiles(file);
  await dialog.getByRole("button", { name: "Review", exact: true }).click();
  await dialog.getByRole("button", { name: "Import 1" }).dblclick();
  await expect(dialog.getByRole("button", { name: "Importing…" })).toBeDisabled();
  await app.page.keyboard.press("Escape");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeDisabled();
  await app.page.mouse.click(5, 400);
  await app.page.waitForTimeout(500);
  await expect(dialog).toBeVisible();
  await app.page.evaluate(async () => {
    (window as unknown as { __finishReads(): void }).__finishReads();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  await dialog.getByRole("button", { name: "Undo import" }).click();
  await expect(dialog.getByRole("heading", { name: "Import undone" })).toBeVisible();
  expect(JSON.stringify(await app.stored("environments"))).not.toContain(name);
  await app.page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("an import with a secret is refused while the keychain is locked, and works once it is unlocked", async ({ app }) => {
  await asWindows(app.page, { reads: "fail" });
  await app.open({ environments });
  await app.command("Import…");
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  const vars = [{ id: "t", key: "token", value: "made-up-token", enabled: true, secret: true }];
  const workspace = { app: "rest-runner", version: 4, collections: [], environments: [{ id: "new", name: "With a secret", vars }], suites: [], flows: [] };
  await dialog.locator("input[type=file]").setInputFiles({ name: "secret.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(workspace)) });
  await dialog.getByRole("button", { name: "Review", exact: true }).click();
  await dialog.getByRole("button", { name: "Import 1" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Unlock it or allow access to it, then import again. Some changes may have been saved; check your workspace before retrying.");
  await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
  await app.shot("locked");
  expect(JSON.stringify(await app.stored("environments"))).not.toContain("With a secret");
  await app.page.evaluate(() => (window as unknown as { __finishReads(): void }).__finishReads());
  await dialog.getByRole("button", { name: "Import 1" }).click();
  await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
});
