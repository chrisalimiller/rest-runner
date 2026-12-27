// Items of different kinds can have one id. Each row of the Library still is its own.
import type { Flow } from "../../src/lib/flows/types";
import { expect, request, saved, suite, test, type App, type Seed } from "../check";

const flow: Flow = { id: "same", name: "Sample flow", description: "", nodes: [], edges: [] };
const seed: Seed = {
  collections: [{ id: "work", name: "Work", items: [saved(request("same", "{{baseUrl}}/a", { name: "Example A" })), saved(request("b", "{{baseUrl}}/b", { name: "Example B" }))] }],
  suites: [suite("same", "Example suite", [])],
  flows: [flow],
  more: { expanded: ["work"] },
};
const row = (app: App, name: string) => app.sidebar.getByRole("treeitem", { name: new RegExp(`^${name}`) });
const menu = async (app: App, name: string, command: string) => {
  await row(app, name).hover();
  await app.sidebar.getByRole("button", { name: `Actions for ${name}` }).click();
  await app.page.getByRole("menuitem", { name: command, exact: true }).click();
};

test("a request, a suite and a flow with one id open, rename and delete as themselves", async ({ app, api }) => {
  api.on("GET /local/a", { json: { sample: true } });
  await app.open(seed);
  const suiteName = app.root.getByRole("textbox", { name: "Suite name" });
  const current = app.sidebar.locator('[role="treeitem"][aria-current], [role="treeitem"][aria-selected="true"]');

  await row(app, "Example suite").locator(".tree-main").dblclick();
  await expect(suiteName).toBeVisible();
  await expect(current).toHaveCount(1);
  await expect(current).toContainText("Example suite");
  await row(app, "Example A").locator(".tree-main").dblclick();
  await expect(suiteName).toHaveCount(0);
  await expect(current).toHaveCount(1);
  await expect(current).toContainText("Example A");
  await app.root.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(() => api.calls).toEqual(["GET /local/a"]);

  await menu(app, "Example suite", "Rename");
  const input = app.sidebar.locator(".library-tree input, [role=treeitem] input");
  await expect(input).toHaveCount(1);
  await input.fill("Renamed suite");
  await input.press("Enter");
  await expect(row(app, "Renamed suite")).toBeVisible();
  await expect(row(app, "Example A")).toBeVisible();

  await menu(app, "Renamed suite", "Delete");
  await expect(row(app, "Renamed suite")).toHaveCount(0);
  await expect(row(app, "Example A")).toBeVisible();
  await expect(row(app, "Sample flow")).toBeVisible();
});
