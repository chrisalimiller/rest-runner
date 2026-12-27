import type { Tool, ToolBlock } from "../../src/lib/tools/types";
import { expect, test } from "../check";

const settings = { environment: { kind: "follow" as const }, runOnOpen: false, keepHistory: false };
const calls: Tool["calls"] = [
  { id: "read", name: "Read item", requestId: "get-person", mappings: { id: { fixed: "7" } }, write: false },
  { id: "write", name: "Add item", requestId: "add-person", mappings: {}, write: true },
];
const count: ToolBlock = {
  id: "number",
  type: "number",
  callId: "read",
  title: "Stock",
  fields: [{
    path: "$.count", label: "Count", format: "number", track: true, rules: [
      { tone: "warning", when: { op: "eq", value: "7" } },
      { tone: "critical", when: { op: "lte", value: "1" } },
      { tone: "critical", when: { op: "gte", value: "40" } },
    ],
  }],
  text: "units",
  row: 0,
  span: 6,
};
const tool: Tool = { id: "stock", name: "Stock sheet", description: "", inputs: [], blocks: [count], calls, settings };

test("As and Turn red preserve units, other rules, status badges and nested table configuration", async ({ app, api }) => {
  api.on("GET /local/people/7", {
    json: { count: 10, status: "stocked", bins: [{ id: "A", privateNote: "note", pieces: [{ id: "P" }] }] },
  });
  const badge: ToolBlock = { id: "badge", type: "status", title: "Stock status", callId: "read", text: "stocked = green", row: 0, span: 6, fields: [{ path: "$.status", label: "Status", format: "text" }] };
  const table: ToolBlock = {
    id: "bins", type: "table", title: "Bins", callId: "read", listId: "bins-list", expandable: true, row: 1, span: 12,
    fields: [{ path: "$.id", label: "Bin", format: "text" }, { path: "$.privateNote", label: "Internal note", format: "text", hidden: true }],
  };
  const withLists: Tool["calls"][number] = {
    ...calls[0], lists: [
      { id: "bins-list", name: "Bins", path: "$.bins", labelPath: "$.id", choose: { kind: "none" } },
      { id: "pieces-list", parentListId: "bins-list", name: "Pieces", path: "$.pieces", labelPath: "$.id", choose: { kind: "none" } },
    ],
  };
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", tools: [{ ...tool, blocks: [count, badge, table], calls: [withLists, calls[1]] }] });
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  const bins = app.root.locator('[data-block-id="bins"]');
  await expect(bins.getByText("A", { exact: true })).toBeVisible();
  expect(await app.root.getByRole("columnheader", { name: "Internal note" }).count()).toBe(0);
  await app.root.locator('[data-block-id="number"]').press("Enter");
  const inspector = app.page.getByRole("region", { name: "Stock settings" });
  await expect(inspector.getByLabel("Unit", { exact: true })).toHaveValue("units");
  await inspector.getByLabel("As", { exact: true }).selectOption("money");
  await inspector.getByLabel("Turn red value").fill("2");
  await app.page.keyboard.press("Escape");
  await app.root.getByRole("button", { name: "Save and finish", exact: true }).click();
  const [stored] = await app.stored<Tool[]>("tools");
  expect(stored.blocks).toMatchObject([
    { ...count, fields: [{ ...count.fields[0], format: "money", rules: [
      count.fields[0].rules![0], { tone: "critical", when: { op: "lte", value: "2" } }, count.fields[0].rules![2],
    ] }] },
    badge,
    table,
  ]);
  expect(stored.calls[0].lists).toEqual(withLists.lists);
});

test("an editing lookup adds no history or metric, and refresh can record a new reading after finish", async ({ app, api }) => {
  api.on("GET /local/people/7", { json: { count: 10 } });
  await app.page.clock.install();
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", tools: [{ ...tool, refresh: { everySeconds: 30 } }] });
  const points = () => app.page.evaluate(() => new Promise<number>((resolve, reject) => {
    const db = indexedDB.open("rest-runner-tool-metrics");
    db.onerror = () => reject(db.error);
    db.onsuccess = () => {
      const request = db.result.transaction("points").objectStore("points").count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    };
  }));
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.locator(".tool-number-value")).toHaveText("10");
  await expect(app.root.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await expect.poll(points).toBe(0);
  await app.root.getByRole("button", { name: "Save and finish", exact: true }).click();
  await expect(app.root.locator(".tool-number-value")).toHaveText("10");
  await app.root.getByRole("button", { name: "Recent lookups", exact: true }).click();
  await expect(app.page.getByText("This tool keeps no history.")).toBeVisible();
  await app.page.keyboard.press("Escape");
  api.on("GET /local/people/7", { json: { count: 11 } });
  await app.page.clock.fastForward(31_000);
  await expect(app.root.locator(".tool-number-value")).toHaveText("11");
  expect(api.calls).toEqual(["GET /local/people/7", "GET /local/people/7"]);
  await expect.poll(points).toBe(1);
  await app.root.getByRole("button", { name: "Recent lookups", exact: true }).click();
  await expect(app.page.getByRole("dialog", { name: "Recent lookups" }).locator(".run-row")).toHaveCount(0);
});

test("Connect asks and sends only reads to the environment named by the question", async ({ app, api }) => {
  api.on("GET /production/people/7", { json: { count: 10 } });
  api.on("GET /local/people/7", { json: { count: 11 } });
  api.on("POST /production/people", { json: {} });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", tools: [tool], environment: "production" });
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.locator('[data-block-id="number"]').press("Enter");
  await app.page.getByRole("region", { name: "Stock settings" }).getByRole("button", { name: "More", exact: true }).click();
  const connect = app.page.getByRole("dialog", { name: "Connect number block" });
  await connect.getByRole("button", { name: /Fields/ }).click();
  await connect.getByRole("button", { name: "Look up on Production" }).press("Enter");
  const question = app.page.getByRole("dialog", { name: /on Production\?$/ });
  await expect(question).toBeVisible();
  await app.command("Environment: Local");
  expect(api.calls).toEqual([]);
  await question.getByRole("button", { name: "Look up on Production" }).click();
  await expect.poll(() => api.calls).toEqual(["GET /production/people/7"]);
});
