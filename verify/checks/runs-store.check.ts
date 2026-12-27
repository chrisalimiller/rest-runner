// Saved runs: how many are kept, that no secret is in them, and "Saved runs" in Settings.
import type { App } from "../check";
import { assertion, environments, expect, suite, test, testCase, type Seed } from "../check";
import { copyRun, everyStoredByte } from "../runs";

const smoke = suite("smoke", "Smoke", [testCase("people", "People answer", "{{baseUrl}}/people", [assertion("ok", "status", "", "eq", "200")])]);
const seed: Seed = { section: "testing", suites: [smoke], more: { "test-open-suite": "smoke" } };
const listed = async (app: App, count: number) => {
  await expect(await app.earlierRuns()).toHaveCount(count);
  await app.page.keyboard.press("Escape");
};
/** A suite without a saved run has no list to open. */
const noneListed = (app: App) => expect(app.root.getByRole("button", { name: "Earlier runs" })).toHaveCount(0);
const lastRun = (app: App) => app.root.getByRole("complementary", { name: "Last run" });

async function runSuite(app: App) {
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(lastRun(app).getByRole("button", { name: /Open report/ })).toBeVisible();
}
async function settings(app: App) {
  await app.page.getByRole("button", { name: "Settings and about" }).click();
  const dialog = app.page.getByRole("dialog", { name: "Settings" });
  await dialog.locator(".update-body").evaluate((e) => e.scrollTo(0, e.scrollHeight));
  return dialog.getByRole("region", { name: "Saved runs" });
}

test("60 suite runs are saved, and all listed after a reload", async ({ app, api }) => {
  test.setTimeout(90_000);
  api.on("GET /local/people", { json: [] });
  await app.open(seed);
  for (let i = 1; i <= 60; i++) {
    await runSuite(app);
    await expect.poll(() => api.calls.length).toBe(i);
    await expect(app.root.getByRole("button", { name: "Run suite" })).toBeEnabled();
  }
  await app.start();
  await expect((await app.earlierRuns()).first()).toBeVisible();
  // Tall enough to see the whole list in one picture.
  await app.page.setViewportSize({ width: 1280, height: 2160 });
  await app.shot("run-list");
  await app.page.setViewportSize({ width: 1280, height: 800 });
  const runs = await app.earlierRuns();
  await expect(runs).toHaveCount(60);
  await runs.last().click();
  await expect(app.root.getByText("People answer").first()).toBeVisible();
});

test("a secret is in no stored byte, also after it was changed", async ({ app, api }) => {
  const [first, second] = ["made-up-first-value", "made-up-second-value"];
  const local = { ...environments[0], vars: [...environments[0].vars, { id: "tok", key: "token", value: "", enabled: true, secret: true }] };
  api.on("GET /local/people", () => ({ status: 401, json: { sent: first, next: second } }));
  const type = async (value: string) => {
    await app.section("Requests");
    await app.page.getByRole("button", { name: "Edit environments" }).click();
    const dialog = app.page.getByRole("dialog", { name: "Environments" });
    const field = dialog.getByLabel("token value (secret)");
    await field.focus(); // it shows fixed dots, read-only, until then
    await field.fill(value);
    await app.page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await app.section("Testing");
  };
  await app.open({ ...seed, environments: [local, environments[1]] });
  await type(first);
  await runSuite(app);
  await expect.poll(() => everyStoredByte(app.page)).toContain("next");
  const before = await everyStoredByte(app.page);
  expect(before).not.toContain(first);
  expect(before, "not a secret yet").toContain(second);

  await type(second);
  // The old value still comes back in this answer.
  await runSuite(app);
  // Saved runs are masked again once the secrets have been left alone for ten seconds.
  await expect.poll(async () => (await everyStoredByte(app.page)).includes(second), { timeout: 20_000 }).toBe(false);
  const after = await everyStoredByte(app.page);
  expect(after).not.toContain(first);
  expect(after).toContain("next");
});

test("runs past 30 days go at the start, and Settings shows and clears the rest", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open(seed);
  await runSuite(app);
  await listed(app, 1);
  await copyRun(app.page, { count: 25, daysAgo: 31, prefix: "old" });
  await copyRun(app.page, { count: 25, daysAgo: 2, bytes: 40_000 });
  await app.start();
  await listed(app, 26);

  const block = await settings(app);
  const clear = block.getByRole("button", { name: "Clear saved runs" });
  await expect(block).toContainText(/Size in use.*KB in 26 runs/);
  await expect(block).toContainText("0 B in 0 runs");
  await expect(block).toContainText("30 days");
  await clear.press("Enter");
  await expect(block).toContainText("0 B in 0 runs");
  await expect(clear).toBeFocused();
  await expect(clear).toHaveAttribute("aria-disabled", "true");
  await app.shot("cleared");
  await app.page.getByRole("button", { name: "Undo" }).click();
  await expect(block).toContainText("in 26 runs");
  await clear.click();
  await app.page.keyboard.press("Escape");
  await noneListed(app);
  // Gone for good once the notice is.
  await expect(app.page.getByText("Cleared 26 runs")).toHaveCount(0, { timeout: 15_000 });
  await app.start();
  await expect(app.root.getByRole("button", { name: "Run suite" })).toBeVisible();
  expect(await everyStoredByte(app.page)).not.toContain("copy-");
  await noneListed(app);
});

for (const theme of ["light", "dark"] as const) {
  for (const [width, height] of [[1280, 820], [900, 600]]) {
    test(`Saved runs in Settings, ${theme}, ${width}x${height}`, async ({ app, api }) => {
      api.on("GET /local/people", { json: [] });
      await app.page.setViewportSize({ width, height });
      await app.open({ ...seed, theme });
      await runSuite(app);
      // A version without this store has nothing to copy; its picture shows the page as it was.
      await copyRun(app.page, { count: 120, bytes: 60_000 }).catch(() => 0);
      const block = await settings(app);
      await app.page.waitForTimeout(300);
      await app.shot(`settings-${theme}-${width}`);
      await expect(block).toContainText("in 121 runs");
      await expect(block.getByRole("button", { name: "Clear saved runs" })).toBeInViewport({ ratio: 1 });
      expect(await block.evaluate((e) => e.scrollWidth <= e.clientWidth), "nothing is cut off").toBe(true);
    });
  }
}
