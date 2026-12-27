import type { Flow } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { expect, request, saved, suite, test, type Seed } from "../check";

const source = request("source", "{{baseUrl}}/source", { name: "Source request" });
const flow: Flow = {
  id: "flow", name: "Flow destination", description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "step", type: "run-request", position: { x: 340, y: 160 }, requestId: "source", retry: { times: 0, delayMs: 0 } },
  ],
  edges: [{ id: "wire", source: "start", sourceHandle: "next", target: "step" }],
};
const tool: Tool = {
  id: "tool", name: "Tool destination", description: "", inputs: [], blocks: [],
  calls: [{ id: "call", name: "Source call", requestId: "source", mappings: {}, write: false }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};
const collections = [{ id: "requests", name: "Requests", items: [saved(source), saved(request("another", "{{baseUrl}}/another", { name: "Another request" }))] }];
const cases = Array.from({ length: 200 }, (_, i) => ({
  id: `case-${i}`, name: `Case ${i + 1}`, enabled: true, request: { kind: "linked", requestId: "source", overrides: {} }, preScript: "", postScript: "", assertions: [],
}));
const suites = [{ ...suite("checks", "Checks with a long display name", []), cases }] as unknown as NonNullable<Seed["suites"]>;
const more = { projects: [{ id: "project", name: "Project" }], expanded: ["project", "requests"] };

for (const [width, height, theme] of [[1280, 820, "light"], [900, 600, "dark"]] as const) {
  test(`pictures of a long answer with a large usage list at ${width}`, async ({ app, api }) => {
    await app.page.setViewportSize({ width, height });
    api.on("GET /local/source", { json: { lines: Array.from({ length: 120 }, (_, i) => `Synthetic answer line ${i + 1}`) } });
    await app.open({ collections, suites, flows: [flow], tools: [tool], theme, more });
    await app.openItem("Source request");
    await app.root.getByRole("button", { name: /^Send/ }).click();
    if (width === 900) await app.root.getByRole("tab", { name: "Response", exact: true }).click();
    await expect(app.root.locator(".response-body")).toContainText("Synthetic answer line");
    const region = app.root.getByRole("region", { name: "Where this request is used" });
    if (await region.count()) {
      const toggle = region.getByRole("button", { name: /^Where this request is used/ });
      if (await toggle.getAttribute("aria-expanded") === "false") await toggle.press("Enter");
      await expect(region.getByRole("listitem")).toHaveCount(202);
    }
    await app.shot(`long-answer-${width}-${theme}`);
    expect(api.calls).toEqual(["GET /local/source"]);
  });
}

test("picture of the delete question with a suite, flow and tool", async ({ app }) => {
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ collections, suites: [{ ...suites[0], cases: cases.slice(0, 1) }] as unknown as Seed["suites"], flows: [flow], tools: [tool], theme: "light", more });
  await app.openItem("Source request");
  await app.sidebar.getByRole("treeitem", { name: /Source request/ }).focus();
  await app.page.keyboard.press("Shift+F10");
  await app.page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  const dialog = app.page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(dialog).toContainText("Tool destination");
  await expect(dialog).toHaveCSS("opacity", "1");
  await expect(app.page.locator(".modal-backdrop")).toHaveCSS("opacity", "1");
  await expect(app.page.locator('[role="menu"]')).toHaveCount(0);
  await app.shot("delete-question");
});

test("ordered pictures of choosing a flow position, opening it, and clicking Undo", async ({ app }) => {
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ collections, flows: [flow], theme: "light", more });
  await app.openItem("Another request");
  const add = app.root.getByRole("button", { name: /Use this request in/ });
  if (!(await add.count())) {
    await expect(app.root.getByRole("textbox", { name: "URL" })).toBeVisible();
    await app.shot("add-flow-1");
    return;
  }
  await add.press("Enter");
  const menu = app.page.getByRole("dialog", { name: "Use this request in" });
  await menu.getByRole("button", { name: /^Flow destination/ }).press("Enter");
  const position = menu.getByRole("button", { name: /^After step 1/ });
  await position.focus();
  await expect(position).toBeFocused();
  await app.shot("add-flow-1");
  await position.press("Enter");
  const added = app.page.locator(".toast").filter({ hasText: /^Added / });
  await expect(added).toContainText('Added "Another request" to flow "Flow destination"');
  await expect(app.root.locator(".react-flow__node")).toHaveCount(3);
  await app.shot("add-flow-2");
  await added.getByRole("button", { name: "Undo" }).press("Enter");
  await expect(app.root.locator(".react-flow__node")).toHaveCount(2);
  await expect(added).toHaveCount(0);
  await app.shot("add-flow-3");
});
