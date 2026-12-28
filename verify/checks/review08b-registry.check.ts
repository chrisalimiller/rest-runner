// Review 08b (second pass on 32258870): only ended runs that are really gone leave the registry.
import type { Page } from "@playwright/test";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { assertion, expect, suite, test, testCase, type App } from "../check";
import { copyRun } from "../runs";
import { addRows, count, rows, sendRows } from "../sheet";

const smoke = suite("smoke", "Smoke checks", [
  testCase("get", "Echo a GET", "{{baseUrl}}/people", [
    assertion("a1", "status", "", "eq", "200"),
  ]),
]);

const startNode: FlowNode = { id: "start", type: "start", position: { x: 80, y: 160 } };
const flow: Flow = {
  id: "nightly",
  name: "Nightly flow",
  description: "",
  nodes: [
    startNode,
    { id: "w", type: "wait", position: { x: 340, y: 160 }, ms: 1 },
  ],
  edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "w" }],
};

async function sendRowsOfGetPerson(app: App) {
  await app.page.locator(".library-sidebar .tree-main").filter({ hasText: "Get person" }).click();
  await addRows(app, { name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2") });
  await sendRows(app).click();
  await expect(count(app)).toHaveText("2 of 2 passed");
}

async function reopenRows(app: App) {
  const close = app.root.getByRole("button", { name: "Close Get person" });
  await app.root.getByRole("tab", { name: /Get person/ }).hover();
  await close.click();
  await app.page.locator(".library-sidebar .tree-main").filter({ hasText: "Get person" }).click();
  await expect(rows(app)).toHaveCount(2);
}

async function runIdsInDb(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const res = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))));
    const db = await res(indexedDB.open("rest-runner-runs"));
    try {
      return (await res(db.transaction("runs").objectStore("runs").getAllKeys())) as string[];
    } finally {
      db.close();
    }
  });
}

test("(a) pinning or unpinning another run on Runs keeps ended flow results and rows", async ({ app, api }) => {
  api.on("GET /local/people", { json: { args: { name: "Ada" } } });
  api.on("GET /local/people/1", { json: { id: 1 } });
  api.on("GET /local/people/2", { json: { id: 2 } });
  await app.open({ section: "testing", suites: [smoke], flows: [flow], more: { "test-open-suite": "smoke" } });

  // Run the suite so we have another run to pin/unpin on Runs.
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(app.root.getByRole("complementary", { name: "Last run" }).getByRole("button", { name: "Open report" })).toBeVisible();

  // Finish a CSV batch run and a flow run.
  await sendRowsOfGetPerson(app);
  await app.sidebar.locator(".tree-main").filter({ hasText: "Nightly flow" }).click();
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.locator(".flow-steps .flow-step")).toHaveCount(2);
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();

  // Go to Runs and pin then unpin the suite run.
  await app.goTo("Runs");
  const suiteRow = app.root.locator(".runs-row").filter({ hasText: "Smoke checks" }).first();
  await expect(suiteRow).toBeVisible();
  await suiteRow.click();
  await app.root.getByRole("button", { name: "Pin", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Unpin", exact: true })).toBeVisible();
  await app.root.getByRole("button", { name: "Unpin", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Pin", exact: true })).toBeVisible();

  // Back in Library: the flow still shows its step results, and reopening the request's rows still shows its results.
  await app.goTo("Library");
  await expect(app.root.locator(".flow-steps .flow-step")).toHaveCount(2);
  await reopenRows(app);
  await expect(count(app)).toHaveText("2 of 2 passed");
});

test("(b) deleting a run of another suite keeps ended flow results and rows", async ({ app, api }) => {
  api.on("GET /local/people", { json: { args: { name: "Ada" } } });
  api.on("GET /local/people/1", { json: { id: 1 } });
  api.on("GET /local/people/2", { json: { id: 2 } });
  await app.open({ section: "testing", suites: [smoke], flows: [flow], more: { "test-open-suite": "smoke" } });

  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(app.root.getByRole("complementary", { name: "Last run" }).getByRole("button", { name: "Open report" })).toBeVisible();

  await sendRowsOfGetPerson(app);
  await app.sidebar.locator(".tree-main").filter({ hasText: "Nightly flow" }).click();
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.locator(".flow-steps .flow-step")).toHaveCount(2);
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();

  // Delete the suite run on Runs and wait for Undo to expire so it is permanently removed.
  await app.goTo("Runs");
  const suiteRow = app.root.locator(".runs-row").filter({ hasText: "Smoke checks" }).first();
  await expect(suiteRow).toBeVisible();
  await suiteRow.click();
  await app.root.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(app.page.getByText(/Deleted "Smoke checks"/)).toBeVisible();
  await expect(app.page.getByText(/Deleted "Smoke checks"/)).toHaveCount(0, { timeout: 15_000 });

  // Back in Library: the flow still shows its step results, and reopening the request's rows still shows its results.
  await app.goTo("Library");
  await expect(app.root.locator(".flow-steps .flow-step")).toHaveCount(2);
  await reopenRows(app);
  await expect(count(app)).toHaveText("2 of 2 passed");
});

test("(c) a trim removing an old run leaves the results of the run that just ended", async ({ app, api }) => {
  api.on("GET /local/people", { json: { args: { name: "Ada" } } });
  api.on("GET /local/people/1", { json: { id: 1 } });
  api.on("GET /local/people/2", { json: { id: 2 } });
  await app.open({ section: "testing", suites: [smoke], flows: [flow], more: { "test-open-suite": "smoke" } });

  // Seed one 35-day-old suite run so the next finished run triggers trimRuns().
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(app.root.getByRole("complementary", { name: "Last run" }).getByRole("button", { name: "Open report" })).toBeVisible();
  await copyRun(app.page, { count: 1, daysAgo: 35, prefix: "expired" });
  expect(await runIdsInDb(app.page)).toContain("expired-0");

  // Run the CSV batch: when it finishes, trimRuns() removes expired-0 in the background.
  await sendRowsOfGetPerson(app);
  await expect.poll(() => runIdsInDb(app.page)).not.toContain("expired-0");

  // Reopening the batch tab still finds the run that just ended in the registry.
  await reopenRows(app);
  await expect(count(app)).toHaveText("2 of 2 passed");

  // Seed another expired run and finish a flow run: trim removes expired-0 again and the flow keeps its step results.
  await copyRun(app.page, { count: 1, daysAgo: 35, prefix: "expired-flow" });
  expect(await runIdsInDb(app.page)).toContain("expired-flow-0");
  await app.sidebar.locator(".tree-main").filter({ hasText: "Nightly flow" }).click();
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.locator(".flow-steps .flow-step")).toHaveCount(2);
  await expect.poll(() => runIdsInDb(app.page)).not.toContain("expired-flow-0");
  await expect(app.root.locator(".flow-steps .flow-step")).toHaveCount(2);
});

test("Clear saved runs and Undo keeps both Runs list and open suite/flow items in sync", async ({ app, api }) => {
  api.on("GET /local/people", { json: { args: { name: "Ada" } } });
  await app.open({ section: "testing", suites: [smoke], flows: [flow], more: { "test-open-suite": "smoke" } });

  await app.root.getByRole("button", { name: "Run suite" }).click();
  const lastRun = app.root.getByRole("complementary", { name: "Last run" });
  await expect(lastRun.getByRole("button", { name: "Open report" })).toBeVisible();

  await app.sidebar.locator(".tree-main").filter({ hasText: "Nightly flow" }).click();
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.locator(".flow-steps .flow-step")).toHaveCount(2);
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();

  // Clear saved runs from Settings.
  await app.page.getByRole("button", { name: "Settings and about" }).click();
  const settings = app.page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Clear saved runs" }).click();
  await settings.locator(".modal-head").getByRole("button", { name: "Close" }).click();

  // During Undo window: hidden in both the item (flow) and the Runs list.
  const undo = app.page.locator(".toast-undo");
  await expect(undo).toBeVisible();
  await expect(app.root.locator(".flow-steps .flow-step")).toHaveCount(0);
  await app.goTo("Runs");
  await expect(app.root.getByRole("heading", { name: "No runs yet" })).toBeVisible();

  // Undo restores both Runs list and both items.
  await undo.click();
  await expect(app.root.locator(".runs-row")).toHaveCount(2);
  await app.goTo("Library");
  await expect(app.root.locator(".flow-steps .flow-step")).toHaveCount(2);
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
  await app.root.getByRole("tab", { name: /Smoke checks/ }).click();
  await expect(lastRun.getByRole("button", { name: "Open report" })).toBeVisible();

  // Clear again and let Undo expire: permanently gone from both Runs list and the items without reloading.
  await app.page.getByRole("button", { name: "Settings and about" }).click();
  await settings.getByRole("button", { name: "Clear saved runs" }).click();
  await settings.locator(".modal-head").getByRole("button", { name: "Close" }).click();
  await expect(app.page.getByText(/Cleared 2 runs/)).toBeVisible();
  await expect(app.page.getByText(/Cleared 2 runs/)).toHaveCount(0, { timeout: 15_000 });
  await expect(lastRun.getByRole("button", { name: "Open report" })).toHaveCount(0);
  await app.root.getByRole("tab", { name: /Nightly flow/ }).click();
  await expect(app.root.locator(".flow-steps .flow-step")).toHaveCount(0);
  await app.goTo("Runs");
  await expect(app.root.getByRole("heading", { name: "No runs yet" })).toBeVisible();
});
