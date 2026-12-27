import type { Collection } from "../../src/lib/collections";
import type { SavedSuite } from "../../src/lib/testing/types";
import { expect, request, saved, suite, test, type Api, type App, type Seed } from "../check";

const original = request("source", "{{baseUrl}}/first", { name: "Source request" });
const example = request("example", "{{baseUrl}}/example", { name: "Source example" });
const node = { ...saved(original), examples: [{ id: example.id, name: example.name, request: example, response: { status: 200, statusText: "OK", headers: [] as [string, string][], body: "First sample answer" } }] };
const linked = (id: string, requestId: string, overrides = {}) => ({ id, name: id, enabled: true, request: { kind: "linked", requestId, overrides }, preScript: "", postScript: "", assertions: [] });
const checks = { ...suite("checks", "Request checks", []), cases: [linked("follows", "source"), linked("own-url", "source", { url: "{{baseUrl}}/override" }), linked("example", "example")] };
const seed: Seed = {
  collections: [{ id: "requests", name: "Requests", items: [node] }, { id: "destination", name: "Moved requests", items: [] }],
  suites: [checks] as unknown as Seed["suites"],
  more: { projects: [{ id: "project", name: "Project" }], expanded: ["project", "requests", "source", "destination"] },
};

const url = (app: App) => app.root.getByRole("textbox", { name: "URL", exact: true });
const saveNotices = (app: App) => app.page.locator(".toast").filter({ hasText: /^Saved (example )?"Source/ });
const undo = (app: App, at = 0) => saveNotices(app).nth(at).getByRole("button", { name: "Undo" }).click();
const read = (app: App) => app.stored<Collection[]>("collections");

async function open(app: App, api: Api, name = "Source request") {
  for (const path of ["first", "second", "third", "override", "example", "example-edited"]) {
    api.on(`GET /local/${path}`, { body: `Synthetic answer at ${path}` });
  }
  await app.open(seed);
  await app.openItem(name);
}

async function saveUrl(app: App, path: string, count = 1) {
  await url(app).fill(`{{baseUrl}}/${path}`);
  await app.page.keyboard.press("Control+s");
  await expect(saveNotices(app)).toHaveCount(count);
}

async function runSuite(app: App, api: Api, urls: string[]) {
  await app.openItem("Request checks");
  const from = api.calls.length;
  const run = app.root.getByRole("button", { name: "Run suite" });
  await run.click();
  await expect(run).toBeEnabled();
  await expect.poll(() => api.calls.slice(from)).toEqual(urls.map((path) => `GET /local/${path}`));
}

async function itemMenu(app: App, item: RegExp, action: RegExp) {
  await app.showSidebar();
  await app.sidebar.getByRole("treeitem", { name: item }).focus();
  await app.page.keyboard.press("Shift+F10");
  await app.page.getByRole("menuitem", { name: action }).click();
}

test("Undo of Save refreshes a clean closed tab before Ctrl+Shift+T can send it again", async ({ app, api }) => {
  await open(app, api);
  await saveUrl(app, "second");
  await app.page.keyboard.press("Control+w");
  await undo(app);
  await app.page.keyboard.press("Control+Shift+t");
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect.poll(() => [...api.calls]).toEqual(["GET /local/first"]);
});

for (const order of ["newest", "oldest"] as const) {
  test(`two Saves undone ${order} first preserve the override and independent example`, async ({ app, api }) => {
    await open(app, api);
    await saveUrl(app, "second");
    await saveUrl(app, "third", 2);
    if (order === "oldest") {
      await undo(app);
      await expect(app.page.locator(".toast-text").filter({ hasText: /newer version is kept/ })).toBeVisible();
      await expect(url(app)).toHaveValue("{{baseUrl}}/third");
      await expect(saveNotices(app)).toHaveCount(1);
      await undo(app);
    } else {
      await undo(app, 1);
      await expect(url(app)).toHaveValue("{{baseUrl}}/second");
      await expect(saveNotices(app)).toHaveCount(1);
      await undo(app);
    }
    await runSuite(app, api, [order === "oldest" ? "second" : "first", "override", "example"]);
  });
}

test("Undo of Save follows the request after a rename and move and does not overwrite a new URL edit", async ({ app, api }) => {
  await open(app, api);
  await saveUrl(app, "second");
  await url(app).fill("{{baseUrl}}/third");
  await itemMenu(app, /Source request/, /^Rename$/);
  const input = app.root.getByRole("textbox", { name: "New name" });
  await input.fill("Renamed request");
  await input.press("Enter");
  await itemMenu(app, /Renamed request/, /^Move to/);
  const move = app.page.getByRole("dialog", { name: /^Move/ });
  await move.getByRole("listbox", { name: "Save to" }).selectOption({ label: "Moved requests" });
  await move.getByRole("button", { name: "Move", exact: true }).click();
  await undo(app);
  await expect(url(app)).toHaveValue("{{baseUrl}}/third");
  expect((await read(app)).find((c) => c.id === "destination")?.items[0]).toMatchObject({ request: { name: "Renamed request", url: "{{baseUrl}}/first" } });
  await runSuite(app, api, ["first", "override", "example"]);
});

test("Undo of Save does not resurrect a deleted request or change the copies in its cases", async ({ app, api }) => {
  await open(app, api);
  await saveUrl(app, "second");
  await itemMenu(app, /Source request/, /^Delete$/);
  await expect(app.page.getByRole("dialog", { name: "Delete used request" })).toHaveCount(0);
  await undo(app);
  await expect(app.page.locator(".toast-text").filter({ hasText: /it was deleted/ })).toBeVisible();
  expect((await read(app))[0].items).toEqual([]);
  const savedCases = (await app.stored<SavedSuite[]>("test-suites"))[0].cases;
  expect(savedCases.map((c) => c.request.kind)).toEqual(["own", "own", "own"]);
  await runSuite(app, api, ["second", "override", "example"]);
});

test("Undo of an example save preserves the sample answer and changes only links to the example", async ({ app, api }) => {
  await open(app, api, "Source example");
  await saveUrl(app, "example-edited");
  await expect(saveNotices(app).getByRole("button", { name: "Remove sample" })).toBeVisible();
  await runSuite(app, api, ["first", "override", "example-edited"]);
  await undo(app);
  expect((await read(app))[0].items[0]).toMatchObject({ examples: [node.examples[0]] });
  await runSuite(app, api, ["first", "override", "example"]);
});

test("a refused Save leaves links alone and a refused Undo can be retried", async ({ app, api }) => {
  await open(app, api);
  const setRefusal = (value: boolean) => app.page.evaluate((v) => {
    document.documentElement.dataset.refuseCollections = String(v);
  }, value);
  await app.page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, text) {
      if (key === "rest-runner.collections" && document.documentElement.dataset.refuseCollections === "true") throw new DOMException("Synthetic refusal", "QuotaExceededError");
      return write.call(this, key, text);
    };
  });
  await setRefusal(true);
  await url(app).fill("{{baseUrl}}/second");
  await app.page.keyboard.press("Control+s");
  await expect(saveNotices(app)).toHaveCount(0);
  await expect(url(app)).toHaveValue("{{baseUrl}}/second");
  expect((await read(app))[0].items[0]).toMatchObject({ request: { url: "{{baseUrl}}/first" } });
  await runSuite(app, api, ["first", "override", "example"]);
  await setRefusal(false);
  await app.openItem("Source request");
  await app.page.keyboard.press("Control+s");
  await expect(saveNotices(app)).toHaveCount(1);
  await setRefusal(true);
  await undo(app);
  await expect(app.page.locator(".toast-text").filter({ hasText: /^Could not undo saving/ })).toBeVisible();
  await expect(url(app)).toHaveValue("{{baseUrl}}/second");
  await runSuite(app, api, ["second", "override", "example"]);
  await setRefusal(false);
  await undo(app);
  await runSuite(app, api, ["first", "override", "example"]);
});
