// Saved runs from the review: a keychain that does not answer, Clear by keyboard, and Undo of Clear while a run is saved.
import type { App } from "../check";
import { assertion, expect, suite, test, testCase, type Seed } from "../check";
import { asWindows, everySection } from "../desktop";
import { copyRun } from "../runs";

const smoke = suite("smoke", "Smoke", [testCase("people", "People answer", "{{baseUrl}}/people", [assertion("ok", "status", "", "eq", "200")])]);
const seed: Seed = { section: "testing", suites: [smoke], more: { "test-open-suite": "smoke" } };
const listed = async (app: App, count: number) => {
  await expect(await app.earlierRuns()).toHaveCount(count);
  await app.page.keyboard.press("Escape");
};
/** A suite without a saved run has no list to open. */
const noneListed = (app: App) => expect(app.root.getByRole("button", { name: "Earlier runs" })).toHaveCount(0);
const openReport = (app: App) => app.root.getByRole("complementary", { name: "Last run" }).getByRole("button", { name: /Open report/ });
async function runSuite(app: App) {
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(openReport(app)).toBeVisible();
}
const settings = async (app: App) => {
  await app.page.getByRole("button", { name: "Settings and about" }).press("Enter");
  return app.page.getByRole("region", { name: "Saved runs" });
};

// Requests go through the desktop's own sender, which answers nothing here, so these runs fail. They must be saved all the same.
test("a flow is saved and can run again while the keychain does not answer", async ({ app }) => {
  await asWindows(app.page, { reads: "wait" });
  await app.open(everySection({ section: "flows" }));
  const run = app.root.getByRole("button", { name: "Run", exact: true });
  for (const count of [1, 2]) {
    await run.click();
    await listed(app, count);
  }
  await app.shot("flow-silent-keychain");
  await app.page.evaluate(() => (window as unknown as { __finishReads(): void }).__finishReads());
  await run.click();
  await listed(app, 3);
});

test("a suite run outlives a restart when the keychain never answered", async ({ app }) => {
  await asWindows(app.page, { reads: "wait" });
  await app.open(everySection({ section: "testing" }));
  await runSuite(app);
  await app.start();
  await listed(app, 1);
});

test("deleting a flow run says that its suite results go too, with Undo", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  const flow = (id: string, name: string, steps: object[]) => ({ id, name, description: "", nodes: [{ id: "start", type: "start", position: { x: 0, y: 0 } }, ...steps], edges: steps.length ? [{ id: "e", source: "start", sourceHandle: "next", target: "s" }] : [] });
  const flows = [flow("with", "With a suite", [{ id: "s", type: "run-suite", position: { x: 340, y: 160 }, suiteId: "smoke", retry: { times: 0, delayMs: 0 } }])];
  await app.open({ ...seed, section: "flows", flows: flows as Seed["flows"], more: { ...seed.more, "flow-open": "with" } });
  const lists = () => app.page.evaluate(() => new Promise<number>((done) => {
    const open = indexedDB.open("rest-runner-runs");
    open.onsuccess = () => {
      const count = open.result.transaction("listings").objectStore("listings").count();
      count.onsuccess = () => (open.result.close(), done(count.result));
    };
  }));
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await listed(app, 1);
  expect(await lists()).toBe(2);
  const remove = async () => {
    await app.root.getByRole("button", { name: "Open report" }).first().click();
    await app.root.getByRole("button", { name: "Run actions" }).click();
    await app.page.getByRole("menuitem", { name: "Delete run" }).click();
  };
  await remove();
  const notice = app.page.getByText("Deleted the flow run and its suite results");
  await expect(notice).toBeVisible();
  await listed(app, 0);
  await app.shot("flow-run-deleted");
  await app.page.locator(".toast-undo").click();
  await listed(app, 1);
  expect(await lists()).toBe(2);
});

test("Undo of Clear brings every run back and keeps the one saved meanwhile", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await app.open(seed);
  await runSuite(app);
  await copyRun(app.page, { count: 3 });
  await app.start();
  const block = await settings(app);
  await block.getByRole("button", { name: "Clear saved runs" }).click();
  await app.page.keyboard.press("Escape");
  await noneListed(app);
  await runSuite(app);
  await listed(app, 1);
  await app.page.getByRole("button", { name: "Undo" }).click();
  await listed(app, 5);
  await app.start();
  await listed(app, 5);
});

test("Clear and its Undo work by keyboard at 900x600, with a name for each value", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open(seed);
  await runSuite(app);
  const block = await settings(app);
  const tabTo = async (name: string) => {
    const button = app.page.getByRole("button", { name, exact: true });
    for (let i = 0; i < 30 && !(await button.evaluate((e) => e === document.activeElement)); i++) await app.page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    await expect(button).toBeInViewport({ ratio: 1 });
  };
  await tabTo("Clear saved runs");
  await expect(block).toMatchAriaSnapshot(`
    - region "Saved runs":
      - button "Clear saved runs"
      - term: Size in use
      - definition: /KB in 1 run$/
      - term: Pinned
      - definition: 0 B in 0 runs
  `);
  await app.page.keyboard.press("Enter");
  await expect(block).toContainText("0 B in 0 runs");
  await tabTo("Undo");
  await app.page.keyboard.press("Enter");
  await expect(block).toContainText("in 1 run");
});
