import { expect, test } from "../check";
import { request, saved } from "../data";
import type { Collection } from "../../src/lib/collections";

const nested: Collection[] = [
  { id: "c1", name: "People", items: [
    { kind: "folder", id: "f1", name: "Outer folder", items: [
      { kind: "folder", id: "f2", name: "Inner folder", items: [saved(request("deep", "{{baseUrl}}/deep", { name: "Deep request" }))] },
    ] },
    saved(request("last", "{{baseUrl}}/last", { name: "Last request" })),
  ] },
  { id: "c2", name: "Empty collection", items: [] },
];

test("one Tab stop, and the arrows, Home and End reach every row", async ({ app }) => {
  await app.open({ collections: nested });
  const item = (name: string) => app.root.getByRole("treeitem", { name, exact: true });
  const press = (key: string) => app.page.keyboard.press(key);
  await app.root.getByRole("textbox", { name: "Filter the library" }).focus();
  await press("Tab");
  const project = item("My project, project");
  // The Library menu lies between the filter and the tree.
  if (!(await project.evaluate((el) => el === document.activeElement))) await press("Tab");
  await expect(project).toBeFocused();
  await press("ArrowDown");
  await expect(item("People")).toBeFocused();
  for (const name of ["Outer folder", "Inner folder", "Deep request"]) {
    await press("ArrowRight");
    if (!(await item(name).evaluate((el) => el === document.activeElement))) await press("ArrowRight");
    await expect(item(name)).toBeFocused();
  }
  await press("End");
  await expect(item("Empty collection")).toBeFocused();
  await press("ArrowUp");
  await expect(item("Last request")).toBeFocused();
  await press("Enter");
  await expect(app.root.getByRole("textbox", { name: "URL" })).toHaveValue("{{baseUrl}}/last");
  await press("Home");
  await expect(project).toBeFocused();
  await expect(app.root.locator('[role="treeitem"][tabindex="0"]')).toHaveCount(1);
});

test("Shift+F10 opens the row's actions and Escape goes back to the row", async ({ app }) => {
  await app.open({ collections: nested });
  const people = app.root.getByRole("treeitem", { name: "People", exact: true });
  await people.focus();
  await app.page.keyboard.press("Shift+F10");
  await expect(app.page.getByRole("menuitem", { name: "New folder", exact: true })).toBeVisible();
  await app.page.keyboard.press("Escape");
  await expect(people).toBeFocused();
});
