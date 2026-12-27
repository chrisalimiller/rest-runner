import type { Flow } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { expect, request, saved, test, type App } from "../check";

const flow: Flow = { id: "flow", name: "Flow destination", description: "", nodes: [{ id: "start", type: "start", position: { x: 80, y: 160 } }], edges: [] };
const tool: Tool = { id: "tool", name: "Tool destination", description: "", inputs: [], calls: [], blocks: [], settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true } };

async function add(app: App, target: string) {
  await app.open({
    collections: [{ id: "requests", name: "Requests", items: [saved(request("source", "{{baseUrl}}/source", { name: "Source request" }))] }],
    flows: [flow], tools: [tool],
    more: { expanded: ["requests"] },
  });
  await app.openItem("Source request");
  await app.root.getByRole("button", { name: /Use this request in/ }).click();
  await app.page.getByRole("dialog", { name: "Use this request in" }).getByRole("button", { name: new RegExp(`^${target}`) }).click();
}

const undo = (app: App) => app.page.locator(".toast").filter({ hasText: /^Added / }).getByRole("button", { name: "Undo" }).click();

test("undoing an add keeps an edited step in an existing flow", async ({ app, api }) => {
  await add(app, flow.name);
  const label = app.root.getByRole("complementary", { name: "Step settings" }).getByRole("textbox", { name: "Name", exact: true });
  await label.fill("New work in the step");
  const nodes = async () => (await app.stored<Flow[]>("flows"))[0].nodes;
  expect(await nodes()).toContainEqual(expect.objectContaining({ label: "New work in the step" }));
  await undo(app);
  expect(await nodes()).toContainEqual(expect.objectContaining({ label: "New work in the step" }));
  expect(api.calls).toEqual([]);
});

test("undoing an add keeps edits made to the added tool call while editing", async ({ app, api }) => {
  await add(app, tool.name);
  await app.root.getByRole("button", { name: "Source request", exact: true }).click();
  const dialog = app.page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Call name", exact: true }).fill("New work in the call");
  await dialog.getByRole("button", { name: "Done" }).click();
  await undo(app);
  await expect(app.root.getByRole("button", { name: "New work in the call", exact: true })).toBeVisible();
  expect(api.calls).toEqual([]);
});
