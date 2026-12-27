// What the random test of the Library found, in the window itself. The rules are in src/lib/library/librarySequences.test.ts.
import type { Collection } from "../../src/lib/collections";
import type { Tool } from "../../src/lib/tools/types";
import { expect, request, saved, suite, test, testCase, type App, type Seed } from "../check";

const collections: Collection[] = [
  { id: "people", name: "People", items: [saved(request("list", "{{baseUrl}}/people", { name: "List people" })), saved(request("add", "{{baseUrl}}/people", { name: "Add person", method: "POST" }))] },
  { id: "orders", name: "Orders", items: [saved(request("orders-list", "{{baseUrl}}/orders", { name: "List orders" }))] },
];
const tool: Tool = {
  id: "person",
  name: "Find a person",
  description: "",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
  calls: [{ id: "c1", name: "Person", requestId: "list", mappings: {}, write: false }],
  blocks: [{ id: "b1", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, callId: "c1" }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};
const checks = suite("smoke", "People checks", [testCase("ada", "Ada is found", "{{baseUrl}}/people/1", [])]);
const seed: Seed = { collections, suites: [checks], tools: [tool], more: { expanded: ["people", "orders"] } };

const row = (app: App, name: string) => app.sidebar.getByRole("treeitem", { name: new RegExp(`^${name}`) });
const open = (app: App, name: string) => row(app, name).locator(".tree-main").first().dblclick();
const tabs = (app: App) => app.root.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
const url = (app: App) => app.root.locator(".url-input").first();
const remove = async (app: App, name: string) => {
  await row(app, name).hover();
  await app.sidebar.getByRole("button", { name: `Actions for ${name}` }).click();
  await app.page.getByRole("menuitem", { name: "Delete" }).click();
};
const undo = (app: App, text: string) => app.page.locator(".toast").filter({ hasText: text }).getByRole("button", { name: "Undo" }).click();
const type = async (app: App, text: string) => {
  await url(app).click();
  await app.page.keyboard.press("End");
  await app.page.keyboard.insertText(text);
};
const defIds = async (app: App) => (await app.stored<{ tabs: { def?: { id: string } }[] }>("tabs")).tabs.flatMap((t) => t.def?.id ?? []);

test("Reopen goes to the request's open tab, and unsaved edits come back as a request of their own", async ({ app }) => {
  await app.open(seed);
  await open(app, "Add person");
  await open(app, "List people");
  await app.page.keyboard.press("Control+w");
  await open(app, "List people");
  await type(app, "?new");
  await tabs(app).first().click();
  await app.page.keyboard.press("Control+Shift+t");
  await expect(tabs(app)).toHaveCount(2);
  await expect(url(app)).toContainText("?new");

  // Closed with edits, opened from the library again, then reopened.
  await app.page.keyboard.press("Control+w");
  await open(app, "List people");
  await app.page.keyboard.press("Control+Shift+t");
  await expect(tabs(app)).toHaveCount(3);
  await expect(url(app)).toContainText("?new");
  await expect.poll(async () => new Set(await defIds(app)).size).toBe(3);
  await app.shot("reopened-draft");
});

test("Undo of a delete brings back a pinned tab pinned", async ({ app }) => {
  await app.open(seed);
  await open(app, "List people");
  for (const name of ["People checks", "Find a person"]) {
    await open(app, name);
    await tabs(app).filter({ hasText: name }).click({ button: "right" });
    await app.page.getByRole("menuitem", { name: "Pin", exact: true }).click();
    const pinned = app.root.getByRole("tab", { name: new RegExp(`^${name} \\(.*pinned`) });
    await expect(pinned).toBeVisible();
    await remove(app, name);
    await expect(pinned).toHaveCount(0);
    await undo(app, name);
    await expect(pinned).toBeVisible();
    await expect(pinned).toHaveAttribute("aria-selected", "true");
  }
});

test("a closed draft without room in storage is named in the notice and can be reopened", async ({ app }) => {
  await app.open(seed);
  await open(app, "Add person");
  await open(app, "List people");
  await type(app, "?no-room");
  await app.page.evaluate(() => {
    const set = Storage.prototype.setItem;
    const w = window as unknown as { __room: boolean };
    Storage.prototype.setItem = function (key: string, text: string) {
      if (!w.__room && key.endsWith(".tabs") && (JSON.parse(text).closed ?? []).length > 0) throw new DOMException("full", "QuotaExceededError");
      set.call(this, key, text);
    };
  });
  const notice = app.page.locator(".save-failure");
  await app.page.keyboard.press("Control+w");
  await expect(notice).toContainText("Could not save: Closed tabs with unsaved changes.");
  await app.shot("closed-draft-notice");
  await app.page.keyboard.press("Control+Shift+t");
  await expect(url(app)).toContainText("?no-room");
  await expect(notice).toHaveCount(0);
  // With room again, Retry stores it.
  await app.page.keyboard.press("Control+w");
  await expect(notice).toBeVisible();
  await app.page.evaluate(() => ((window as unknown as { __room: boolean }).__room = true));
  await notice.getByRole("button", { name: "Retry" }).click();
  await expect(notice).toHaveCount(0);
  expect(JSON.stringify((await app.stored<{ closed: unknown }>("tabs")).closed)).toContain("?no-room");
});

test("Undo of a delete keeps the version that was saved somewhere else since, and says so", async ({ app }) => {
  await app.open(seed);
  await open(app, "Add person");
  await remove(app, "Add person");
  await type(app, "?newer");
  await app.page.keyboard.press("Control+s");
  const dialog = app.page.getByRole("dialog");
  await dialog.getByLabel("Save to").selectOption({ label: "Orders" });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await undo(app, "Deleted");
  await expect(app.page.locator(".toast").filter({ hasText: "Kept the newer version of" })).toBeVisible();
  await app.shot("kept-newer");
  const now = await app.stored<Collection[]>("collections");
  expect(now.map((c) => c.items.map((i) => i.id))).toEqual([["list"], ["orders-list", "add"]]);
  expect(JSON.stringify(now[1])).toContain("?newer");
});

test("an import that replaces a tool asks about its unsaved edits first", async ({ app }) => {
  await app.open(seed);
  await open(app, "Find a person");
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = app.page.getByRole("dialog", { name: "Tool settings" });
  await settings.getByLabel("Description").fill("typed in Build");
  await settings.getByRole("button", { name: "Close" }).last().click();
  const file = { app: "rest-runner", version: 4, toolsVersion: 7, tools: [{ ...tool, id: "other", description: "from file" }] };
  const saw = () => app.stored<Tool[]>("tools").then((t) => t.map((x) => [x.name, x.description]));

  await app.command("Import…");
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  await dialog.locator("input[type=file]").setInputFiles({ name: "tools.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
  await dialog.getByRole("button", { name: "Review" }).click();
  await dialog.getByText("Replace", { exact: true }).click();
  const question = app.page.getByRole("dialog", { name: "Unsaved changes" });
  const run = dialog.getByRole("button", { name: /^Import \d/ });

  await run.click();
  await expect(question).toBeVisible();
  await app.shot("import-asks");
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await app.page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(dialog).toBeVisible();
  expect(await saw()).toEqual([["Find a person", ""]]);

  await run.click();
  await question.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
  expect(await saw()).toEqual([["Find a person", "from file"]]);
  await dialog.getByRole("button", { name: /^Undo/ }).click();
  await expect(dialog.getByRole("heading", { name: "Import undone" })).toBeVisible();
  expect(await saw()).toEqual([["Find a person", "typed in Build"]]);
});
