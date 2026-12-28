import type { Flow } from "../../src/lib/flows/types";
import { expect, request, saved, suite, test, testCase } from "../check";

const reading = request("reading", "{{baseUrl}}/reading", { name: "Read stock" });
const stock = suite("stock", "Stock checks", [
  { ...testCase("read", reading.name, reading.url, []), sourceRequestId: reading.id, request: reading },
]);
const flow: Flow = {
  id: "stock-flow", name: "Stock flow", description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 0, y: 80 } },
    { id: "read", type: "run-request", position: { x: 240, y: 80 }, requestId: reading.id, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
  ],
  edges: [{ id: "edge", source: "start", sourceHandle: "next", target: "read" }],
};
const seed = { collections: [{ id: "w", name: "Warehouse", items: [saved(reading)] }], suites: [stock], flows: [flow] };

test("Escape preserves overlay opening order through a page switch", async ({ app }) => {
  await app.open(seed);
  await app.openItem("Stock flow");
  const map = app.root.getByRole("button", { name: "Map", exact: true });
  if (await map.count()) await map.click();
  await app.root.locator(".react-flow__node").filter({ hasText: "Read stock" }).click();
  const settings = app.root.getByRole("complementary", { name: "Step settings" });
  const actions = app.root.getByRole("button", { name: "Flow actions" });
  const menu = app.root.getByRole("menu", { name: "Flow actions" });
  await actions.click();
  await expect(menu).toBeVisible();
  await expect(settings).toBeVisible();
  await app.page.keyboard.press("Control+2");
  await expect(app.root.getByRole("toolbar", { name: "Filter runs" })).toBeVisible();
  await app.page.keyboard.press("Control+1");
  await expect(menu).toBeVisible();
  await app.page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(settings).toBeVisible();
  await expect(actions).toBeFocused();
  await app.shot("escape-keeps-step-settings");
  await app.page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
});

test("a Library question releases Tab on Runs and regains focus on return", async ({ app }) => {
  await app.open(seed);
  await app.showSidebar();
  await app.sidebar.getByRole("treeitem", { name: /Read stock/ }).press("Shift+F10");
  await app.page.getByRole("menuitem", { name: "Delete", exact: true }).press("Enter");
  const dialog = app.page.getByRole("dialog", { name: "Delete used request" });
  const mounted = app.page.locator('[role="dialog"][aria-label="Delete used request"]');
  await expect(dialog).toHaveAttribute("aria-owns", "notices");
  await app.page.keyboard.press("Control+2");
  const all = app.root.getByRole("button", { name: "All", exact: true });
  await all.focus();
  await app.page.keyboard.press("Tab");
  await expect(all).not.toBeFocused();
  await expect(mounted).not.toHaveAttribute("aria-owns", "notices");
  await app.shot("runs-tab-with-library-question-hidden");
  await app.page.keyboard.press("Control+1");
  await expect(dialog).toHaveAttribute("aria-owns", "notices");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await app.shot("library-question-regains-focus");
  await app.page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
