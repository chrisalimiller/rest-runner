// Editing a tool: answers stay with the setup they came from, secret names are never shown or saved, and the filter reaches the whole answer.
import type { Collection } from "../../src/lib/collections";
import type { Tool } from "../../src/lib/tools/types";
import { expect, test } from "../check";
import { environments, request, saved } from "../data";

const collections: Collection[] = [
  {
    id: "items",
    name: "Items",
    items: [
      saved(request("get-item", "{{baseUrl}}/items/{{id}}", { name: "Get item" })),
      saved(request("add-note", "{{baseUrl}}/items/{{id}}/notes", { name: "Add note", method: "POST" })),
      saved(request("search-items", "{{baseUrl}}/search", { name: "Search items", method: "POST" })),
    ],
  },
];

const tool: Tool = {
  id: "edit-setup",
  name: "Inventory lookup",
  description: "",
  inputs: [{ name: "id", label: "Item ID", kind: "text", default: "7" }],
  calls: [
    { id: "read", name: "Read item", requestId: "get-item", mappings: { id: { input: "id" } }, write: false },
    { id: "write", name: "Add note", requestId: "add-note", mappings: { id: { call: { callId: "read", path: "$.id" } } }, write: true },
  ],
  blocks: [
    { id: "item", type: "fields", title: "Item", callId: "read", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 12 },
    { id: "add", type: "action", title: "Add note", callId: "write", fields: [], row: 1, span: 12 },
  ],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

const open = { section: "tools" as const, collections, tools: [tool] };
const CHANGED = "The tool changed. Press Look up to see it with new answers.";

test("a changed mapping clears the finished page instead of showing the old answer", async ({ app, api }) => {
  api.on("GET /local/items/7", { json: { id: 7, name: "Original item answer" } });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open(open);
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByText("Original item answer", { exact: true })).toBeVisible();
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Read item", exact: true }).click();
  const dialog = app.page.getByRole("dialog", { name: "Call settings: Read item" });
  await dialog.getByRole("button", { name: /remove.*input/i }).click();
  await dialog.locator(".cd-map").filter({ hasText: "{{id}}" }).getByRole("button", { name: /fixed text/i }).click();
  await dialog.getByRole("textbox", { name: "Fixed text for id" }).fill("8");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(app.root.locator(".tool-editing-chip")).toHaveAttribute("title", "Editing, not saved yet");
  await expect(app.root.locator(".tool-editing-chip")).toContainText("not saved yet");
  await app.root.getByRole("button", { name: "Save and finish", exact: true }).click();
  await expect(app.root.getByText(CHANGED)).toBeVisible();
  await expect(app.root.getByText("Original item answer", { exact: true })).toHaveCount(0);
  expect(api.calls).toEqual(["GET /local/items/7"]);
});

test("a new block title keeps the answers", async ({ app, api }) => {
  api.on("GET /local/items/7", { json: { id: 7, name: "Original item answer" } });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open(open);
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByText("Original item answer", { exact: true })).toBeVisible();
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.locator('[data-block-id="item"]').press("Enter");
  await app.page.getByRole("textbox", { name: "Block title" }).fill("Stock item");
  await app.page.keyboard.press("Escape");
  await app.root.getByRole("button", { name: "Save and finish", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(app.root.getByText("Original item answer", { exact: true })).toBeVisible();
  await expect(app.root.getByText(CHANGED)).toHaveCount(0);
});

test("an Action button does not read an answer of other input values", async ({ app, api }) => {
  api.on("GET /local/items/7", { json: { id: 7, name: "Original item answer" } });
  api.on("POST /local/items/7/notes", { json: {} });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open(open);
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByText("Original item answer", { exact: true })).toBeVisible();
  await app.root.getByRole("textbox", { name: "Item ID" }).fill("9");
  await app.root.getByRole("button", { name: "Add note", exact: true }).click();
  await expect(app.root.getByText(/the tool or its inputs changed/)).toBeVisible();
  expect(api.calls).toEqual(["GET /local/items/7"]);
});

test("a known secret used as a name is never shown, found or added from the Answers list", async ({ app, api }) => {
  const token = "synthetic-echo-44771";
  const local = { ...environments[0], vars: [...environments[0].vars, { id: "fake", key: "testToken", value: token, enabled: true, secret: true }] };
  api.on("GET /local/items/7", { json: { id: 7, name: "Sample item", [token]: "sensitive field name", box: { size: 2, [token]: "inner" } } });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ ...open, environments: [local] });
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  const list = app.root.locator(".answers-panel");
  await expect(list.locator('[data-answer-path="$.name"]')).toBeVisible();
  expect.soft(await list.innerHTML()).not.toContain(token);
  await expect.soft(list.getByRole("button", { name: /this name holds a secret/i })).toBeDisabled();
  const filter = list.getByLabel("Filter answer fields");
  await filter.fill(token);
  await expect.soft(list.locator("[data-answer-path]")).toHaveCount(0);
  await filter.fill("");
  await list.locator('[data-answer-path="$.box"]').click();
  await expect(app.page.getByText("Names that hold a secret were left out.")).toBeVisible();
  await app.root.getByRole("button", { name: "Save and finish", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  expect(JSON.stringify(await app.stored("tools"))).not.toContain(token);
});

test("the filter reaches deep fields and late items, and says when it stopped", async ({ app, api }) => {
  const items = Array.from({ length: 200 }, (_, i) => ({ id: i, note: i === 180 ? "Late result" : "plain" }));
  const deep = Array.from({ length: 15 }).reduce<Record<string, unknown>>((child, _, i) => ({ [`depth${i}`]: child }), { deepMarker: "Deep result" });
  api.on("GET /local/items/7", { json: { id: 7, name: "Sample item", deep, items } });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open(open);
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  const list = app.root.locator(".answers-panel");
  const filter = list.getByLabel("Filter answer fields");
  await filter.fill("deepMarker");
  await expect.soft(list.locator('[data-answer-path$=".deepMarker"]')).toBeVisible();
  await filter.fill("Late result");
  await expect.soft(list.locator('[data-answer-path="$.items[180].note"]')).toBeVisible();
  await filter.fill("plain");
  await expect(list.getByText("Showing the first 100 matches.")).toBeVisible();
  await list.getByRole("button", { name: "Show more matches" }).click();
  await expect(list.locator("[data-answer-path]")).toHaveCount(199);
});

test("a POST marked as a lookup says Look up sends it, and is never sent once it is a write call again", async ({ app, api }) => {
  api.on("POST /local/search", { json: { name: "Found item" } });
  const search: Tool = { ...tool, inputs: [], calls: [{ id: "read", name: "Search items", requestId: "search-items", mappings: {}, write: false }], blocks: [tool.blocks[0]] };
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ ...open, tools: [search] });
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Search items", exact: true }).click();
  const dialog = app.page.getByRole("dialog", { name: "Call settings: Search items" });
  const line = dialog.getByText("Look up sends this call, also while you edit.");
  await expect(line).toBeVisible();
  await dialog.getByRole("checkbox", { name: /^Write call/ }).check();
  await expect(line).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done" }).click();
  // With only a write call there is nothing to look up, while editing or after.
  await expect(app.root.getByRole("button", { name: /^Look up/ })).toBeDisabled();
  await app.root.getByRole("button", { name: "Save and finish", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  // The finished page keeps its button; pressing it sends nothing.
  await app.root.getByRole("button", { name: /^Look up/ }).click();
  await expect(app.root.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  expect(api.calls).toEqual([]);
});
