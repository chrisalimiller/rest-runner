import type { Tool } from "../../src/lib/tools/types";
import { expect, test } from "../check";

const tool: Tool = {
  id: "edit-review",
  name: "Inventory lookup",
  description: "",
  inputs: [{ name: "id", label: "Item ID", kind: "text", default: "7" }],
  calls: [
    { id: "read", name: "Read item", requestId: "get-person", mappings: { id: { input: "id" } }, write: false },
    { id: "write", name: "Add item", requestId: "add-person", mappings: {}, write: true },
  ],
  blocks: [
    { id: "item", type: "fields", title: "Item", callId: "read", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 12 },
    { id: "add", type: "action", title: "Add item", callId: "write", fields: [], row: 1, span: 12 },
  ],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

test("Edit starts from the answer on screen, also an older one opened from Recent", async ({ app, api }) => {
  api.on("GET /local/people/7", { json: { name: "Earlier saved item" } });
  api.on("GET /local/people/8", { json: { name: "Latest saved item" } });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", tools: [tool] });
  const input = app.root.getByRole("textbox", { name: "Item ID" });
  await input.press("Enter");
  await expect(app.root.getByRole("button", { name: "Recent lookups (1)" })).toBeVisible();
  await input.fill("8");
  await input.press("Enter");
  await app.root.getByRole("button", { name: "Recent lookups (2)" }).click();
  await app.page.getByRole("dialog", { name: "Recent lookups" }).locator(".run-row").last().click();
  await expect(app.root.getByText("Earlier saved item", { exact: true })).toBeVisible();
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  expect(api.calls).toEqual(["GET /local/people/7", "GET /local/people/8"]);
  await expect(app.root.getByRole("button", { name: "Save and finish", exact: true })).toBeVisible();
  await expect(app.root.getByText("Earlier saved item", { exact: true })).toBeVisible();
  await expect(app.root.getByText("Latest saved item", { exact: true })).toHaveCount(0);
});

for (const change of ["lock", "rename", "delete"] as const) {
  test("Undo discard does not restore a draft after " + change, async ({ app }) => {
    await app.page.setViewportSize({ width: 1280, height: 820 });
    await app.open({ section: "tools", tools: [tool] });
    await app.root.getByRole("button", { name: "Edit", exact: true }).click();
    const block = app.root.locator('[data-block-id="item"]');
    await block.press("Enter");
    await app.page.getByRole("textbox", { name: "Block title" }).fill("Old unsaved title");
    await app.page.keyboard.press("Escape");
    await app.root.getByRole("button", { name: "Discard", exact: true }).click();
    if (change === "lock") {
      await app.root.getByRole("button", { name: "Lock to an environment" }).click();
      await app.root.getByRole("button", { name: "Lock to Production", exact: true }).click();
      await expect(app.root.getByText("Locked to Production", { exact: true })).toBeVisible();
    } else if (change === "rename") {
      await app.sidebar.getByText("Inventory lookup", { exact: true }).click({ button: "right" });
      await app.page.getByRole("menuitem", { name: "Rename", exact: true }).click();
      const name = app.sidebar.locator(".tree-main input");
      await name.fill("Renamed inventory");
      await name.press("Enter");
      await expect(app.root.getByRole("heading", { name: "Renamed inventory", exact: true })).toBeVisible();
    } else {
      await app.root.getByRole("button", { name: "Tool actions", exact: true }).click();
      await app.page.getByRole("menuitem", { name: "Delete tool", exact: true }).click();
      await expect(app.root.getByRole("heading", { name: "Inventory lookup", exact: true })).toHaveCount(0);
    }
    const notice = app.page.locator(".toast").filter({ hasText: "Discarded edits" });
    await notice.getByRole("button", { name: "Undo" }).click();
    await expect(app.root.getByRole("button", { name: "Save and finish", exact: true })).toHaveCount(0);
    expect(JSON.stringify(await app.stored("tools"))).not.toContain("Old unsaved title");
  });
}

test("foreign field drops and plain text cannot add a field to this tool", async ({ app, api }) => {
  api.on("GET /local/people/7", { json: { name: "Fake item", region: "Example west" } });
  const second = { ...tool, id: "second-tool", name: "Second inventory tool" };
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", tools: [tool, second] });
  const edit = () => app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await edit();
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  const field = app.root.locator('[data-answer-path="$.region"]');
  await expect(field).toBeVisible();
  const foreign = await app.page.evaluateHandle(() => new DataTransfer());
  await field.dispatchEvent("dragstart", { dataTransfer: foreign });
  await app.page.keyboard.press("Control+k");
  await app.page.getByRole("combobox", { name: "Search" }).fill("Second inventory tool");
  await app.page.getByRole("option", { name: /Second inventory tool/ }).first().click();
  await edit();
  const end = app.root.locator("[data-drop-here]");
  await end.dispatchEvent("dragover", { dataTransfer: foreign });
  await end.dispatchEvent("drop", { dataTransfer: foreign });
  await expect(app.root.locator(".build-block")).toHaveCount(2);
  const text = await app.page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "Example west");
    return data;
  });
  await end.dispatchEvent("dragover", { dataTransfer: text });
  await end.dispatchEvent("drop", { dataTransfer: text });
  await expect(app.root.locator(".build-block")).toHaveCount(2);
});

test("dropping on an Action or the block of another call leaves its connection unchanged", async ({ app, api }) => {
  api.on("GET /local/people/7", { json: { name: "Fake item", region: "Example west", team: "Example team" } });
  api.on("GET /local/people", { json: { topic: "Example topic" } });
  const other = { id: "other", name: "Other read", requestId: "list-people", mappings: {}, write: false };
  const otherBlock: Tool["blocks"][number] = { id: "other-block", type: "fields", title: "Other result", callId: other.id, fields: [{ path: "$.topic", label: "Topic", format: "text" }], row: 2, span: 12 };
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", tools: [{ ...tool, calls: [...tool.calls, other], blocks: [...tool.blocks, otherBlock] }] });
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  const action = app.root.locator('[data-block-id="add"]');
  const unrelated = app.root.locator('[data-block-id="other-block"]');
  const field = (path: string) => app.root.locator("[data-answer-path=" + JSON.stringify(path) + "]");
  await field("$.region").dragTo(action);
  await expect(action).toContainText("Actions do not run while editing.");
  await expect(action).not.toContainText("Example west");
  await expect(app.root.locator(".build-block")).toHaveCount(4);
  await app.page.keyboard.press("Escape");
  await field("$.team").dragTo(unrelated);
  await expect(unrelated).toContainText("Example topic");
  await expect(unrelated).not.toContainText("Example team");
  await expect(app.root.locator(".build-block")).toHaveCount(5);
  await app.page.keyboard.press("Escape");
  await unrelated.press("Enter");
  await app.page.keyboard.press("Tab");
  await field("$.team").press("Enter");
  await expect(unrelated).not.toContainText("Example team");
  await expect(app.root.locator(".build-block")).toHaveCount(6);
  await app.root.getByRole("button", { name: "Save and finish", exact: true }).click();
  const [saved] = await app.stored<Tool[]>("tools");
  expect(saved.blocks.find((b) => b.id === "add")).toMatchObject({ callId: "write", type: "action", fields: [] });
  expect(saved.blocks.find((b) => b.id === "other-block")).toMatchObject({ ...otherBlock });
  expect(api.calls).not.toContain("POST /local/people");
});
