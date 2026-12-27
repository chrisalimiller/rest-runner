// The first two fail at 035493a: review findings on the Tools UI pull request.
import type { BlockSpan, Tool, ToolBlock } from "../../src/lib/tools/types";
import { expect, test } from "../check";
import type { Seed } from "../data";

const total = (id: string, span: BlockSpan): ToolBlock => ({ id, type: "number", title: `Total ${id}`, fields: [{ path: "$.total", label: "Total", format: "number" }], row: 0, span, callId: "person-call" });
const tool: Tool = {
  id: "totals",
  name: "Totals",
  description: "",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
  calls: [{ id: "person-call", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
  blocks: ["a", "b", "c", "d"].map((id) => total(id, 3)),
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};
const seed: Seed = { section: "tools", theme: "light", tools: [tool], more: { "tool-open": tool.id, "tools-mode": "use" } };

test("four quarter-width cards share one row in the default window", async ({ app, api }) => {
  api.on("GET /local/people/7", { json: { total: 1284 } });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open(seed);
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByText("1,284")).toHaveCount(4);
  await app.shot("quarter-cards");
  const tops = await app.root.locator(".tool-cell").evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
});

test("every row and button in the Recent panel is at least 24 pixels tall", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open(seed);
  for (let i = 1; i <= 20; i++) {
    await app.root.getByLabel("Person ID", { exact: true }).fill(`person-${i}`);
    await app.page.keyboard.press("Enter");
    await expect(app.root.getByRole("button", { name: `Recent lookups (${i})` })).toBeVisible();
  }
  await app.root.getByRole("button", { name: "Recent lookups (20)" }).click();
  await app.shot("recent-panel");
  const heights = await app.root.getByRole("dialog", { name: "Recent lookups" }).getByRole("button").evaluateAll((buttons) => buttons.map((button) => {
    const after = getComputedStyle(button, "::after");
    const grow = after.position === "absolute" ? (parseFloat(after.top) || 0) + (parseFloat(after.bottom) || 0) : 0;
    return button.getBoundingClientRect().height - grow;
  }));
  expect(heights).toHaveLength(21);
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(24);
});

test("the whole Recent panel can be reached at 900 by 600", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open(seed);
  for (let i = 1; i <= 20; i++) {
    await app.root.getByLabel("Person ID", { exact: true }).fill(`person-${i}`);
    await app.page.keyboard.press("Enter");
    await expect(app.root.getByRole("button", { name: `Recent lookups (${i})` })).toBeVisible();
  }
  await app.root.getByRole("button", { name: "Recent lookups (20)" }).click();
  const panel = app.root.getByRole("dialog", { name: "Recent lookups" });
  const box = (await panel.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(600);
  const oldest = panel.getByRole("button").nth(19);
  await expect(oldest).toContainText("person-1");
  await oldest.scrollIntoViewIfNeeded();
  await expect(oldest).toBeInViewport({ ratio: 1 });
  await panel.getByRole("button", { name: "Clear history" }).click();
  await expect(app.root.getByRole("button", { name: "Recent lookups", exact: true })).toBeVisible();
});
