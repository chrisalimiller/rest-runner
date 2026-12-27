import { expect, request, saved, test, type App } from "../check";

const people = {
  id: "people", name: "People",
  items: [saved(request("list-people", "{{baseUrl}}/people", { name: "List people" }))],
};
const row = (app: App, name: string | RegExp) => app.sidebar.getByRole("treeitem", { name, exact: true });
async function menu(app: App, name: string | RegExp, action: string) {
  await row(app, name).focus();
  await app.page.keyboard.press("Shift+F10");
  await app.page.getByRole("menuitem", { name: action, exact: true }).click();
}


test("rename the only collection through its project menu", async ({ app }) => {
  await app.open({ collections: [people] });
  await row(app, "My project, project").press("ArrowLeft");
  await menu(app, "My project, project", "Rename the collection");
  const name = app.sidebar.getByRole("textbox", { name: "New name" });
  await expect(name).toHaveValue("People", { timeout: 2500 });
  await name.fill("Renamed collection");
  await name.press("Enter");
  await expect.poll(async () => (await app.stored<{ name: string }[]>("collections"))[0].name).toBe("Renamed collection");
  await expect(row(app, "My project, project")).toBeVisible();
});
