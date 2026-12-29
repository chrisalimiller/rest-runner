import type { Tool } from "../../src/lib/tools/types";
import type { Flow } from "../../src/lib/flows/types";
import { expect, request, saved, test, type App } from "../check";

const reading = request("reading", "{{baseUrl}}/reading", { name: "Read stock" });
const tool: Tool = {
  id: "stock-tool", name: "Stock lookup", description: "", inputs: [],
  calls: [{ id: "read", name: reading.name, requestId: reading.id, mappings: {}, write: false }],
  blocks: [{ id: "stock", type: "fields", title: "Stock", callId: "read", fields: [{ path: "$.stock", label: "Stock", format: "number" }], row: 0 }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

async function openLookup(app: App) {
  await app.open({ collections: [{ id: "w", name: "Warehouse", items: [saved(reading)] }], tools: [tool] });
  await app.openItem(tool.name);
}

async function lookUp(app: App) {
  const button = app.root.getByRole("button", { name: "Look up", exact: true });
  await button.click();
  await expect(button).toBeEnabled();
}

const runRows = (app: App) => app.root.locator(".runs-row");
const panel = (app: App) => app.root.locator(".runs-panel");

async function refuseRunDeletes(app: App) {
  await app.page.evaluate(() => {
    const remove = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (key) {
      if (this.name === "runs") throw new DOMException("Refused synthetic write", "AbortError");
      return remove.call(this, key);
    };
  });
}

async function deletionCounts(app: App) {
  return app.page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("rest-runner-runs");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction(["runs", "pending-deletes"]);
      const count = (name: string) => new Promise<number>((resolve, reject) => {
        const request = tx.objectStore(name).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return await Promise.all([count("runs"), count("pending-deletes")]);
    } finally {
      db.close();
    }
  });
}

async function expectRecovery(app: App) {
  expect(await deletionCounts(app)).toEqual([1, 1]);
  await app.page.reload();
  await app.goTo("Runs");
  await expect.poll(() => deletionCounts(app)).toEqual([0, 0]);
  await expect(runRows(app)).toHaveCount(0);
}

test("a refused Runs delete stays hidden and recovers after restart", async ({ app, api }) => {
  api.on("GET /local/reading", { json: { stock: 8 } });
  await openLookup(app);
  await lookUp(app);
  await app.goTo("Runs");
  const row = runRows(app);
  await row.click();
  await refuseRunDeletes(app);
  await panel(app).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toBeHidden();
  await expect(app.page.getByText("Could not finish deleting the saved run. It stays hidden and will be retried on restart.")).toBeVisible({ timeout: 15_000 });
  await expect(row).toHaveCount(0);
  await app.shot("refused-delete");
  await expectRecovery(app);
});

test("a refused Library flow run delete stays hidden and recovers after restart", async ({ app, api }) => {
  api.on("GET /local/reading", { json: { stock: 8 } });
  const flow: Flow = {
    id: "stock-flow", name: "Stock flow", description: "",
    nodes: [
      { id: "start", type: "start", position: { x: 0, y: 80 } },
      { id: "read", type: "run-request", position: { x: 240, y: 80 }, requestId: reading.id, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    ],
    edges: [{ id: "edge", source: "start", sourceHandle: "next", target: "read" }],
  };
  await app.open({ collections: [{ id: "w", name: "Warehouse", items: [saved(reading)] }], flows: [flow] });
  await app.openItem(flow.name);
  await app.root.locator(".flow-head").getByRole("button", { name: /^Run/ }).click();
  await app.goTo("Runs");
  await expect(runRows(app)).toHaveCount(1);
  await app.goTo("Library");
  await (await app.earlierRuns()).first().click();
  await refuseRunDeletes(app);
  await app.root.getByRole("button", { name: "Run actions" }).click();
  await app.page.getByRole("menuitem", { name: "Delete run", exact: true }).click();
  await app.goTo("Runs");
  await expect(runRows(app)).toHaveCount(0);
  await expect(app.page.getByText("Could not finish deleting the saved run. It stays hidden and will be retried on restart.")).toBeVisible({ timeout: 15_000 });
  await expect(runRows(app)).toHaveCount(0);
  await expectRecovery(app);
});

test("a refused tool history clear stays hidden and recovers after restart", async ({ app, api }) => {
  api.on("GET /local/reading", { json: { stock: 8 } });
  await openLookup(app);
  await lookUp(app);
  await app.root.getByRole("button", { name: /^Recent lookups/ }).click();
  await refuseRunDeletes(app);
  await app.root.getByRole("dialog", { name: "Recent lookups" }).getByRole("button", { name: "Clear history", exact: true }).click();
  const notice = app.page.locator(".toast").filter({ hasText: "Removed 1 saved lookup." });
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(app.page.getByText("Could not finish clearing saved lookups. They stay hidden and will be retried on restart.")).toBeVisible();
  await app.goTo("Runs");
  await expect(runRows(app)).toHaveCount(0);
  await expectRecovery(app);
});

test("Undo from the keyboard resumes arrow navigation in the Runs list", async ({ app, api }) => {
  api.on("GET /local/reading", { json: { stock: 8 } });
  await openLookup(app);
  for (let i = 0; i < 3; i++) await lookUp(app);
  await app.goTo("Runs");
  const rows = runRows(app);
  await expect(rows).toHaveCount(3);
  await rows.first().press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await app.page.keyboard.press("Enter");
  const remove = panel(app).getByRole("button", { name: "Delete", exact: true });
  await remove.press("Enter");
  await expect(rows).toHaveCount(2);
  const undo = app.page.getByRole("button", { name: "Undo", exact: true });
  for (let i = 0; i < 35 && !(await undo.evaluate((el) => el === document.activeElement)); i++) {
    await app.page.keyboard.press("Tab");
  }
  await expect(undo).toBeFocused();
  await app.page.keyboard.press("Enter");
  await expect(rows).toHaveCount(3);
  const focused = rows.and(app.page.locator(":focus"));
  await expect(focused).toHaveCount(1);
  const before = await focused.getAttribute("data-run-id");
  await app.page.keyboard.press("ArrowDown");
  await expect(focused).toHaveCount(1);
  expect(await focused.getAttribute("data-run-id")).not.toBe(before);
  await app.shot("arrow-down-after-undo");
});

test("clearing lookups says how many were removed and how many pins were kept", async ({ app, api }) => {
  api.on("GET /local/reading", { json: { stock: 8 } });
  await openLookup(app);
  for (let i = 0; i < 3; i++) await lookUp(app);
  await app.goTo("Runs");
  const rows = runRows(app);
  await expect(rows).toHaveCount(3);
  await rows.first().click();
  await panel(app).getByRole("button", { name: "Pin", exact: true }).click();
  await expect(panel(app).getByRole("button", { name: "Unpin", exact: true })).toBeVisible();
  await app.goTo("Library");
  const recent = app.root.getByRole("button", { name: /^Recent lookups/ });
  const clear = app.root.getByRole("dialog", { name: "Recent lookups" }).getByRole("button", { name: "Clear history", exact: true });
  await recent.click();
  await clear.click();
  const partial = app.page.locator(".toast").filter({ hasText: "Removed 2 saved lookups. Kept 1 pinned lookup." });
  await expect(partial.getByRole("button", { name: "Undo" })).toBeVisible();
  await app.shot("clear-lookups-keeps-pin");
  await partial.getByRole("button", { name: "Dismiss" }).click();
  await app.goTo("Runs");
  await expect(rows).toHaveCount(1);
  await app.goTo("Library");
  await recent.click();
  await clear.click();
  const allPinned = app.page.locator(".toast").filter({ hasText: "Removed 0 saved lookups. Kept 1 pinned lookup." });
  await expect(allPinned).toBeVisible();
  await expect(allPinned.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await app.shot("clear-all-pinned-lookups");
});
