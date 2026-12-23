import type { Page } from "@playwright/test";
import fs from "node:fs";
import type { Tool } from "../../src/lib/tools/types";
import { expect, test } from "../check";

const tracked = (id: string, name: string): Tool => ({
  id,
  name,
  description: "",
  inputs: [],
  calls: [{ id: "c1", name: "List", requestId: "list-people", mappings: {}, write: false }],
  blocks: [{ id: "b1", type: "number", title: "Load", fields: [{ path: "$.load", label: "Load", format: "number", track: true }], row: 0, callId: "c1" }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
});

/** Runs in the page: stores a reading for each tool, then returns the tools that have any. */
const readings = (page: Page, add: string[] = []) =>
  page.evaluate(async (ids) => {
    // Opening it before the app has made it would leave an empty database in its place.
    while (!(await indexedDB.databases()).some((d) => d.name === "rest-runner-tool-metrics")) await new Promise((r) => setTimeout(r, 50));
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("rest-runner-tool-metrics");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const change = db.transaction("points", "readwrite");
    const points = change.objectStore("points");
    for (const toolId of ids) points.put({ toolId, metricKey: "seeded", at: Date.now(), value: 42 });
    const all = points.getAll();
    await new Promise((resolve) => (change.oncomplete = resolve));
    db.close();
    return [...new Set((all.result as { toolId: string }[]).map((p) => p.toolId))].sort();
  }, add);

async function deleteOpenTool(page: Page) {
  await page.getByRole("button", { name: "Tool actions" }).click();
  await page.getByRole("menuitem", { name: "Delete tool" }).click();
}

test("deleting many tools quickly removes the readings of each one", async ({ app }) => {
  const ids = ["t1", "t2", "t3", "t4", "t5"];
  await app.open({ section: "tools", tools: ids.map((id) => tracked(id, `Tool ${id}`)), more: { "tool-open": "t1" } });
  expect(await readings(app.page, ids)).toEqual(ids);
  for (const id of ids) {
    await app.root.getByRole("button", { name: `Tool ${id}` }).first().click();
    await deleteOpenTool(app.page);
    await expect.poll(async () => (await app.stored<Tool[]>("tools")).map((t) => t.id)).not.toContain(id);
  }
  // Each notice offers Undo for 8 seconds, and its readings go when it closes.
  await expect.poll(() => readings(app.page), { timeout: 15_000 }).toEqual([]);
});

test("reloading while Undo is offered leaves no readings behind", async ({ app }) => {
  await app.open({ section: "tools", tools: [tracked("gone", "Gone soon")], more: { "tool-open": "gone" } });
  expect(await readings(app.page, ["gone"])).toEqual(["gone"]);
  await deleteOpenTool(app.page);
  await expect(app.page.locator(".toast").first()).toBeVisible();
  await app.start();
  await expect.poll(() => readings(app.page)).toEqual([]);
});

test("closing the notice of a deleted tool keeps the readings of the same tool imported again", async ({ app }, info) => {
  const { page } = app;
  await app.open({ section: "tools", tools: [tracked("back", "Back again")], more: { "tool-open": "back" } });
  await page.getByRole("button", { name: "Tool actions" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export tool" }).click();
  const file = info.outputPath("tool.json");
  await (await download).saveAs(file);

  await deleteOpenTool(page);
  await expect.poll(async () => (await app.stored<Tool[]>("tools")).length).toBe(0);
  const chooser = page.waitForEvent("filechooser");
  await app.root.getByRole("button", { name: "Import", exact: true }).click();
  await (await chooser).setFiles({ name: "tool.json", mimeType: "application/json", buffer: fs.readFileSync(file) });
  // The file also holds the saved request's collection, which is still here.
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: /People/ }).uncheck();
  await dialog.getByRole("button", { name: "Import 1" }).click();
  await expect.poll(async () => (await app.stored<Tool[]>("tools")).map((t) => t.id)).toEqual(["back"]);

  expect(await readings(page, ["back"])).toEqual(["back"]);
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.locator(".toast").filter({ hasText: "Deleted the tool" }).getByRole("button", { name: "Dismiss" }).click();
  // Long enough for a wrong delete to happen.
  await page.waitForTimeout(1000);
  expect(await readings(page)).toEqual(["back"]);
});
