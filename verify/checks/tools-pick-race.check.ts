// Picking a row in Tools, on production. Every case also passes on main (--base da99151), apart from the question before a sample run.
import type { Tool, ToolBlock, ToolCall } from "../../src/lib/tools/types";
import { expect, test } from "../check";
import type { Seed } from "../data";

const list: ToolCall = { id: "list-call", name: "List", requestId: "list-people", mappings: {}, write: false, lists: [{ id: "people", name: "People", path: "$.people", labelPath: "$.name", choose: { kind: "ask" } }] };
const card: ToolBlock = { id: "detail-card", type: "fields", title: "Details", fields: [{ path: "$.role", label: "Role", format: "text" }], row: 0, span: 6, callId: "detail-call" };
const settings: Tool["settings"] = { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false };
const byList: Tool = {
  id: "by-list",
  name: "Pick a person",
  description: "",
  inputs: [],
  calls: [list, { id: "detail-call", name: "Detail", requestId: "get-person", mappings: { id: { call: { callId: "list-call", path: "$.id", list: { listId: "people" } } } }, write: false }],
  blocks: [{ id: "people-table", type: "table", title: "People", callId: "list-call", listId: "people", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 6 }, card],
  settings,
};
const seed = (tool: Tool, mode: "use" | "build", environment: "local" | "production"): Seed => ({ section: "tools", theme: "light", environment, tools: [tool], more: { "tool-open": tool.id, "tools-mode": mode } });

test("latest list pick owns its answer", async ({ app, api }) => {
  api.on("GET /local/people", { json: { people: [{ id: "1", name: "One" }, { id: "2", name: "Two" }, { id: "3", name: "Three" }] } });
  api.on("GET /local/people/1", { json: { role: "First" } });
  api.on("GET /local/people/2", { json: { role: "Second" }, delayMs: 1000 });
  api.on("GET /local/people/3", { json: { role: "Third" }, delayMs: 100 });
  await app.open(seed(byList, "use", "local"));
  await app.root.getByRole("button", { name: /^Look up/ }).click();
  await app.root.getByRole("radio", { name: "One" }).click();
  await expect(app.root.getByText("First", { exact: true })).toBeVisible();
  await app.root.getByRole("radio", { name: "Two" }).click();
  await app.root.getByRole("radio", { name: "Three" }).click();
  await expect(app.root.getByText("Third", { exact: true })).toBeVisible();
  await app.page.waitForTimeout(1200);
  await expect(app.root.getByText("Third", { exact: true })).toBeVisible();
  await expect(app.root.getByText("Second", { exact: true })).toHaveCount(0);
  await expect(app.root.getByRole("radio", { name: "Three" })).toHaveAttribute("aria-checked", "true");
});
