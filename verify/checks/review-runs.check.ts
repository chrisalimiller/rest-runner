import type { Tool } from "../../src/lib/tools/types";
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

test("a refused Runs delete is announced and the saved row returns", async ({ app, api }) => {
  api.on("GET /local/reading", { json: { stock: 8 } });
  await openLookup(app);
  await lookUp(app);
  await app.goTo("Runs");
  const row = runRows(app);
  await row.click();
  await app.page.evaluate(() => {
    const remove = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (key) {
      if (this.name === "runs") throw new DOMException("Refused synthetic write", "AbortError");
      return remove.call(this, key);
    };
  });
  await panel(app).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toBeHidden();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(app.page.getByText("Could not delete the saved run.")).toBeVisible();
  await app.shot("refused-delete");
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
