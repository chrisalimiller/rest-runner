// What happens to the rows of a request when the request is saved, copied, moved, discarded or deleted, and in a tab that only previews it.
import type { Collection } from "../../src/lib/collections";
import { expect, request, saved, test, type App, type Seed } from "../check";
import { addRows, at, csvFile, ended, grid, row, rows, sendRows } from "../sheet";

const items = [saved(request("get-person", "{{baseUrl}}/people/{{name}}", { name: "Get person" })), saved(request("list-people", "{{baseUrl}}/people", { name: "List people" }))];
const seed: Seed = {
  collections: [{ id: "people", name: "People", items }, { id: "archive", name: "Archive", items: [] }],
  more: { expanded: ["people", "archive"] },
};
const CSV = csvFile("name\nann\nbo\ncy");
const names = async (app: App) => (await rows(app).locator('[data-col="0"]').allInnerTexts()).map((t) => t.trim());
const url = (app: App) => app.root.getByRole("textbox", { name: "URL", exact: true });
const undo = (app: App) => app.page.locator(".toast").getByRole("button", { name: "Undo" }).first();
const tabs = (app: App) => app.page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
/** The rows are saved half a second after a change. */
const written = (app: App) => app.page.waitForTimeout(600);

async function open(app: App, over: Seed = seed) {
  await app.open(over);
  await app.openItem("Get person");
  await addRows(app, CSV);
  await written(app);
}
async function menu(app: App, item: string | RegExp, action: string | RegExp) {
  await app.showSidebar();
  await app.sidebar.getByRole("treeitem", { name: item }).first().focus();
  await app.page.keyboard.press("Shift+F10");
  await app.page.getByRole("menuitem", { name: action, exact: typeof action === "string" }).click();
}
async function type(app: App, n: number, text: string) {
  await (await at(app, n, "name")).click();
  await app.page.keyboard.type(text);
  await app.page.keyboard.press("Enter");
}

test("a new request with rows is saved under a name, and keeps them", async ({ app }) => {
  await app.open(seed);
  await app.page.keyboard.press("Control+t");
  await url(app).fill("{{baseUrl}}/new/{{name}}");
  await addRows(app, CSV);
  await type(app, 2, "changed");
  await app.page.keyboard.press("Control+s");
  const dialog = app.page.getByRole("dialog", { name: /^Save/ });
  await dialog.getByRole("textbox").first().fill("New person");
  await dialog.getByLabel("Save to").selectOption({ label: "Archive" });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await names(app)).toEqual(["ann", "changed", "cy"]);
  await written(app);
  await app.start();
  await app.openItem("New person");
  await expect(row(app, 3)).toBeVisible();
  expect(await names(app)).toEqual(["ann", "changed", "cy"]);
});

for (const from of ["tab", "sidebar"] as const)
  test(`a duplicate from the ${from} has its own rows`, async ({ app }) => {
    await open(app);
    if (from === "tab") {
      await app.openItem("List people");
      await tabs(app).filter({ hasText: "Get person" }).click({ button: "right" });
      await app.page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
    } else {
      await menu(app, /Get person/, "Duplicate");
      await app.openItem("Get person copy");
    }
    await expect(tabs(app)).toHaveCount(from === "tab" ? 3 : 2);
    await expect(row(app, 3)).toBeVisible();
    await type(app, 1, "only in the copy");
    expect(await names(app)).toEqual(["only in the copy", "bo", "cy"]);
    await tabs(app).filter({ hasText: /^(GET)?\s*Get person(?! copy)/ }).first().click();
    await expect.poll(() => names(app)).toEqual(["ann", "bo", "cy"]);
    await type(app, 3, "only here");
    await tabs(app).filter({ hasText: "copy" }).click();
    await expect.poll(() => names(app)).toEqual(["only in the copy", "bo", "cy"]);
    if (from === "tab") return;
    await written(app);
    await app.start();
    await app.openItem("Get person copy");
    await expect.poll(() => names(app)).toEqual(["only in the copy", "bo", "cy"]);
  });

test("a request that moves to another collection keeps its rows and results", async ({ app, api }) => {
  for (const name of ["ann", "bo", "cy"]) api.on(`GET /local/people/${name}`, { json: {} });
  await open(app);
  await sendRows(app).click();
  await ended(app);
  await menu(app, /Get person/, /^Move to/);
  const move = app.page.getByRole("dialog", { name: /^Move/ });
  await move.getByLabel("Save to").selectOption({ label: "Archive" });
  await move.getByRole("button", { name: "Move", exact: true }).click();
  await expect.poll(async () => (await app.stored<Collection[]>("collections")).find((c) => c.id === "archive")?.items.length).toBe(1);
  expect(await names(app)).toEqual(["ann", "bo", "cy"]);
  await expect(row(app, 1).locator(".rs-check")).toHaveText("Passed");
  await app.start();
  await app.openItem("Get person");
  await expect.poll(() => names(app)).toEqual(["ann", "bo", "cy"]);
  await expect(row(app, 1).locator(".rs-check")).toHaveText("Passed");
});

test("Discard changes takes back the request and not its rows, and so does its Undo", async ({ app }) => {
  await open(app);
  await app.page.getByRole("button", { name: "Edit request" }).click();
  await url(app).fill("{{baseUrl}}/other/{{name}}");
  await app.page.getByRole("tab", { name: /^Rows/ }).first().click();
  await type(app, 1, "typed");
  await app.root.getByRole("button", { name: /^Discard changes/ }).click();
  await expect(app.page.locator(".rs-url-text")).toContainText("/people/");
  expect(await names(app)).toEqual(["typed", "bo", "cy"]);
  await undo(app).click();
  await expect(app.page.locator(".rs-url-text")).toContainText("/other/");
  expect(await names(app)).toEqual(["typed", "bo", "cy"]);
});

test("a collection that is deleted takes the rows with it, and Undo brings them back", async ({ app }) => {
  await open(app);
  await app.page.keyboard.press("Control+w");
  await menu(app, /^People/, /^Delete/);
  const ask = app.page.getByRole("dialog", { name: "Delete collection" });
  await ask.getByRole("button", { name: /^Delete/ }).click();
  await expect(app.page.locator(".toast")).toContainText("3 rows go with it");
  await undo(app).click();
  await app.openItem("Get person");
  await expect.poll(() => names(app)).toEqual(["ann", "bo", "cy"]);
  await written(app);
  await app.start();
  await app.openItem("Get person");
  await expect.poll(() => names(app)).toEqual(["ann", "bo", "cy"]);
});

test("a project with rows in it cannot be deleted. Once its collection moved it can, with Undo, and the rows stay", async ({ app }) => {
  await open(app, { ...seed, collections: [{ id: "people", name: "People", items, projectId: "second" } as Collection, { id: "archive", name: "Archive", items: [], projectId: "second" } as Collection, { id: "other", name: "Other", items: [], projectId: "first" } as Collection], more: { projects: [{ id: "first", name: "First project" }, { id: "second", name: "Second project" }], expanded: ["people", "archive", "other"] } });
  await app.showSidebar();
  await app.sidebar.getByRole("treeitem", { name: /^Second project/ }).first().focus();
  await app.page.keyboard.press("Shift+F10");
  await expect(app.page.getByRole("menuitem", { name: "Delete project" })).toBeDisabled();
  await app.page.keyboard.press("Escape");
  await menu(app, /^People/, /^Move to project/);
  const move = app.page.getByRole("dialog", { name: /^Move/ });
  await move.getByLabel("Project").selectOption({ label: "First project" });
  await move.getByRole("button", { name: "Move", exact: true }).click();
  // The one collection that is left has no row of its own.
  await menu(app, /^Second project/, "Delete the collection");
  await menu(app, /^Second project/, "Delete project");
  await expect(app.sidebar.getByRole("treeitem", { name: /^Second project/ })).toHaveCount(0);
  expect(await names(app)).toEqual(["ann", "bo", "cy"]);
  await app.page.locator(".toast").filter({ hasText: "Deleted the project" }).getByRole("button", { name: "Undo" }).click();
  await expect(app.sidebar.getByRole("treeitem", { name: /^Second project/ })).toHaveCount(1);
  expect(await names(app)).toEqual(["ann", "bo", "cy"]);
  await written(app);
  await app.start();
  await app.openItem("Get person");
  await expect.poll(() => names(app)).toEqual(["ann", "bo", "cy"]);
});

test("a preview tab shows the rows, gives its place to the next preview, and stays once a row is edited", async ({ app }) => {
  await open(app);
  await app.page.keyboard.press("Control+w");
  await app.openItem("Get person");
  await expect.poll(() => names(app)).toEqual(["ann", "bo", "cy"]);
  await app.openItem("List people");
  // One tab alone has no strip.
  await expect(url(app)).toHaveValue("{{baseUrl}}/people");
  await expect(tabs(app)).toHaveCount(0);
  await expect(grid(app)).toHaveCount(0);
  await app.openItem("Get person");
  await type(app, 1, "typed");
  await app.openItem("List people");
  await expect(tabs(app)).toHaveCount(2);
  await tabs(app).filter({ hasText: "Get person" }).click();
  await expect.poll(() => names(app)).toEqual(["typed", "bo", "cy"]);
});

test("Ctrl+Z in the text field of a cell takes back typing, and in the sheet it takes back the edit", async ({ app }) => {
  await open(app);
  await type(app, 1, "first");
  await (await at(app, 2, "name")).dblclick();
  const editor = app.page.locator(".rs-editor");
  await editor.press("End");
  await app.page.keyboard.type("XY");
  await expect(editor).toHaveValue("boXY");
  await app.page.keyboard.press("Control+z");
  await expect(editor).toBeFocused();
  await expect(editor).not.toHaveValue("boXY");
  // The edit before this one is still there: the key did not reach the sheet.
  await expect(await at(app, 1, "name")).toHaveText("first");
  await app.page.keyboard.press("Control+y");
  await expect(editor).toHaveValue("boXY");
  await app.page.keyboard.press("Escape");
  expect(await names(app)).toEqual(["first", "bo", "cy"]);
  await app.page.keyboard.press("Control+z");
  await expect.poll(() => names(app)).toEqual(["ann", "bo", "cy"]);
});
