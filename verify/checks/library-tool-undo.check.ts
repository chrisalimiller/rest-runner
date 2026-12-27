import { expect, test, type App } from "../check";
import type { Tool } from "../../src/lib/tools/types";

const lookup: Tool = {
  id: "lookup", name: "Lookup example", description: "Saved description",
  inputs: [], calls: [], blocks: [],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

const row = (app: App, name: string | RegExp) => app.sidebar.getByRole("treeitem", { name, exact: true });
async function menu(app: App, name: string | RegExp, action: string) {
  await row(app, name).focus();
  await app.page.keyboard.press("Shift+F10");
  await app.page.getByRole("menuitem", { name: action, exact: true }).click();
}


test("undoing deletion of a dirty tool restores the Build draft", async ({ app }) => {
  await app.open({ section: "tools", tools: [lookup], more: { "tools-mode": "build" } });
  await app.root.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = app.page.getByRole("dialog", { name: "Tool settings" });
  await settings.getByRole("textbox", { name: "Description" }).fill("Unfinished draft");
  await settings.getByRole("button", { name: "Close", exact: true }).last().click();
  await menu(app, /^Lookup example, tool/, "Delete");
  await app.page.getByRole("button", { name: "Undo", exact: true }).click();
  await app.root.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(settings.getByRole("textbox", { name: "Description" })).toHaveValue("Unfinished draft", { timeout: 2500 });
});
