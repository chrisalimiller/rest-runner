// All three fail at 9ef71f7: small problems from the second review of the Tools UI pull request. Merge this file with their fixes.
import type { Tool, ToolBlock } from "../../src/lib/tools/types";
import { expect, test } from "../check";

const card = (id: string): ToolBlock => ({ id, type: "fields", title: `Person ${id}`, fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 3, callId: "person-call" });
const tool: Tool = {
  id: "person",
  name: "Find a person",
  description: "",
  inputs: [],
  calls: [
    { id: "person-call", name: "Person", requestId: "get-person", mappings: { id: { fixed: "7" } }, write: false },
    { id: "manager-call", name: "Manager", requestId: "get-person", mappings: { id: { call: { callId: "person-call", path: "$.managerId" } } }, write: false },
  ],
  blocks: ["a", "b", "c", "d"].map(card),
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
};

test("a quarter-width error card in Build shows the whole Run lookup again label in the default window", async ({ app, api }) => {
  api.on("GET /local/people/7", { status: 404, json: { error: "Person not found" } });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", theme: "light", tools: [tool], more: { "tool-open": tool.id, "tools-mode": "build" } });
  await app.root.getByRole("button", { name: "Run with sample", exact: true }).click();
  const button = app.root.getByRole("button", { name: "Run lookup again" }).first();
  await expect(button).toBeVisible();
  await app.shot("build-quarter-cards");
  const box = await button.evaluate((el) => ({ shown: el.clientWidth, needed: el.scrollWidth }));
  expect(box.shown).toBeGreaterThanOrEqual(box.needed);
});

test("the tool switcher does not scroll sideways for a locked tool with a long name", async ({ app }) => {
  const locked: Tool = { ...tool, id: "long", name: "Customer account lookup with billing history and devices", settings: { ...tool.settings, environment: { kind: "locked", environmentId: "production" } } };
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open({ section: "tools", theme: "light", tools: [tool, locked], more: { "tool-open": tool.id, "tools-mode": "use" } });
  await app.root.getByTitle("Switch tools").click();
  const list = app.page.getByRole("dialog", { name: "Tools", exact: true });
  await expect(list.getByRole("button", { name: /locked: Production/ })).toBeVisible();
  await app.shot("long-locked-name");
  expect(await list.locator(".tree-scroll").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test("the keyboard is never behind an open production question", async ({ app }) => {
  const second: Tool = { ...tool, id: "second", name: "Second tool", inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }] };
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open({ section: "tools", theme: "light", environment: "production", tools: [tool, second], more: { "tool-open": tool.id, "tools-mode": "build" } });
  await app.root.getByRole("button", { name: /^Run with sample/ }).click();
  const question = app.page.getByRole("dialog", { name: /on Production\?$/ });
  await expect(question).toBeVisible();
  await app.page.keyboard.press("Control+k");
  await app.page.keyboard.insertText("Second tool");
  await app.page.getByRole("option", { name: /Second tool/ }).first().click();
  await expect(app.root.getByRole("heading", { name: "Second tool" })).toBeVisible();
  await app.page.waitForTimeout(400);
  await app.shot("focus-behind-question");
  // With the focus in the page, Enter looks up on Production while the question is still open.
  const behind = (await question.count()) > 0 && !(await question.evaluate((el) => el.contains(document.activeElement)));
  expect(behind).toBe(false);
});
