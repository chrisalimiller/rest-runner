// Everyday use of a tool never says that the tool changed, an Action never sends from answers of other values, and an
// ordinary name is never refused because a short secret is part of it. Counts what the server got.
import type { Collection } from "../../src/lib/collections";
import type { Tool } from "../../src/lib/tools/types";
import { expect, test, type App } from "../check";
import { environments, request, saved } from "../data";

const collections: Collection[] = [
  {
    id: "items",
    name: "Items",
    items: [
      saved(request("get-item", "{{baseUrl}}/items/{{id}}", { name: "Get item" })),
      saved(request("add-note", "{{baseUrl}}/items/{{id}}/notes/{{reason}}", { name: "Add note", method: "POST" })),
    ],
  },
];

const tool: Tool = {
  id: "everyday",
  name: "Inventory lookup",
  description: "",
  inputs: [
    { name: "id", label: "Item ID", kind: "text", default: "7" },
    { name: "reason", label: "Reason", kind: "text" },
  ],
  calls: [
    { id: "read", name: "Read item", requestId: "get-item", mappings: { id: { input: "id" } }, write: false },
    { id: "write", name: "Add note", requestId: "add-note", mappings: { id: { call: { callId: "read", path: "$.id" } }, reason: { input: "reason" } }, write: true },
  ],
  blocks: [
    { id: "item", type: "fields", title: "Item", callId: "read", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 12 },
    { id: "add", type: "action", title: "Add note", callId: "write", fields: [], row: 1, span: 12 },
  ],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

const CHANGED = /The tool changed/;
const press = (app: App, name: string) => app.root.getByRole("button", { name, exact: true }).click();
const box = (app: App, name: string) => app.root.getByRole("textbox", { name, exact: true });
const answer = (app: App, name: string) => app.root.getByText(name, { exact: true });

async function start(app: App, api: { on: (call: string, reply: object) => void }, tools: Tool[] = [tool]) {
  api.on("GET /local/items/7", { json: { id: 7, name: "Seventh item" } });
  api.on("GET /local/items/9", { json: { id: 9, name: "Ninth item" } });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", collections, tools });
}

async function rename(app: App, title: string) {
  await app.root.locator('[data-block-id="item"]').press("Enter");
  await app.page.getByRole("textbox", { name: "Block title" }).fill(title);
  await app.page.keyboard.press("Escape");
}

async function finish(app: App) {
  await press(app, "Save and finish");
  await expect(app.root.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
}

test("opening and leaving Edit after typing another value keeps the answers", async ({ app, api }) => {
  await start(app, api);
  await press(app, "Look up");
  await expect(answer(app, "Seventh item")).toBeVisible();
  await box(app, "Item ID").fill("9");
  await press(app, "Edit");
  await finish(app);
  await app.shot("keep-answers");
  await expect(answer(app, "Seventh item")).toBeVisible();
  await expect(app.root.getByText(CHANGED)).toHaveCount(0);
  await expect(box(app, "Item ID")).toHaveValue("9");
});

test("a value typed after the lookup in Edit does not cost the first page its answers", async ({ app, api }) => {
  await start(app, api);
  await press(app, "Edit");
  await press(app, "Look up");
  await expect(answer(app, "Seventh item")).toBeVisible();
  await box(app, "Item ID").fill("9");
  await rename(app, "Stock item");
  await finish(app);
  await expect(answer(app, "Seventh item")).toBeVisible();
  await expect(app.root.getByText(CHANGED)).toHaveCount(0);
  // The page is of item 7 and the box says 9: the Action does not guess.
  await press(app, "Add note");
  await expect(app.root.getByText(/the tool or its inputs changed/)).toBeVisible();
  expect(api.calls).toEqual(["GET /local/items/7"]);
});

test("another environment for the app, then Edit and back: the answers stay and say where they are from", async ({ app, api }) => {
  await start(app, api);
  await press(app, "Look up");
  await expect(answer(app, "Seventh item")).toBeVisible();
  await app.root.locator(".env-picker-btn").click();
  await app.page.getByRole("option", { name: /Production/ }).click();
  await press(app, "Edit");
  await finish(app);
  await expect(answer(app, "Seventh item")).toBeVisible();
  await expect(app.root.getByText(CHANGED)).toHaveCount(0);
  await box(app, "Reason").fill("late");
  await expect(app.root.getByText(/answers.*from Local/i).first()).toBeVisible();
  expect(api.calls).toEqual(["GET /local/items/7"]);
});

test("an older lookup opened from Recent stays through Edit and back", async ({ app, api }) => {
  await start(app, api);
  await press(app, "Look up");
  await expect(answer(app, "Seventh item")).toBeVisible();
  await box(app, "Item ID").fill("9");
  await press(app, "Look up");
  await expect(answer(app, "Ninth item")).toBeVisible();
  await app.root.getByRole("button", { name: "Recent lookups (2)" }).click();
  await app.page.getByRole("dialog", { name: "Recent lookups" }).locator(".run-row").last().click();
  await expect(answer(app, "Seventh item")).toBeVisible();
  await press(app, "Edit");
  await rename(app, "Stock item");
  await finish(app);
  await expect(answer(app, "Seventh item")).toBeVisible();
  await expect(app.root.getByText(CHANGED)).toHaveCount(0);
  expect(api.calls).toEqual(["GET /local/items/7", "GET /local/items/9"]);
});

test("an input added for a button keeps the answers, also after a restart", async ({ app, api }) => {
  await start(app, api, [{ ...tool, inputs: [tool.inputs[0]], calls: [tool.calls[0]], blocks: [tool.blocks[0]] }]);
  await press(app, "Look up");
  await expect(answer(app, "Seventh item")).toBeVisible();
  await press(app, "Edit");
  await app.root.getByRole("button", { name: "Edit inputs" }).click();
  const dialog = app.page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add input" }).click();
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await finish(app);
  expect((await app.stored<Tool[]>("tools"))[0].inputs).toHaveLength(2);
  await expect(answer(app, "Seventh item")).toBeVisible();
  await expect(app.root.getByText(CHANGED)).toHaveCount(0);
  await app.page.reload();
  await expect(answer(app, "Seventh item")).toBeVisible();
  await expect(app.root.getByText(CHANGED)).toHaveCount(0);
});

test("a call switched to a write and back, and calls in another order, keep the answers", async ({ app, api }) => {
  const second = { ...tool.calls[0], id: "second", name: "Read again" };
  await start(app, api, [{ ...tool, calls: [tool.calls[0], second, tool.calls[1]] }]);
  await press(app, "Look up");
  await expect(answer(app, "Seventh item")).toBeVisible();
  await press(app, "Edit");
  await press(app, "Read again");
  const dialog = app.page.getByRole("dialog", { name: "Call settings: Read again" });
  await dialog.getByRole("checkbox", { name: /^Write call/ }).check();
  await dialog.getByRole("checkbox", { name: /^Write call/ }).uncheck();
  await dialog.getByRole("button", { name: "Done" }).click();
  await app.root.getByRole("button", { name: "Call actions: Read again" }).click();
  await app.page.getByRole("menuitem", { name: "Move up" }).click();
  await finish(app);
  expect((await app.stored<Tool[]>("tools"))[0].calls.map((c) => c.id)).toEqual(["second", "read", "write"]);
  await expect(answer(app, "Seventh item")).toBeVisible();
  await expect(app.root.getByText(CHANGED)).toHaveCount(0);
});

test("a call removed from the lookup clears the page, and Look up fills it again", async ({ app, api }) => {
  const second = { ...tool.calls[0], id: "second", name: "Read again" };
  await start(app, api, [{ ...tool, calls: [tool.calls[0], second, tool.calls[1]] }]);
  await press(app, "Look up");
  await expect(answer(app, "Seventh item")).toBeVisible();
  await press(app, "Edit");
  await app.root.getByRole("button", { name: "Call actions: Read again" }).click();
  await app.page.getByRole("menuitem", { name: "Remove call" }).click();
  await finish(app);
  await expect(app.root.getByText(CHANGED)).toBeVisible();
  await expect(answer(app, "Seventh item")).toHaveCount(0);
  await press(app, "Look up");
  await expect(answer(app, "Seventh item")).toBeVisible();
  await expect(app.root.getByText(CHANGED)).toHaveCount(0);
});

test("an import that replaces the tool clears its answers only when the lookup changed", async ({ app, api }) => {
  await start(app, api);
  await press(app, "Look up");
  await expect(answer(app, "Seventh item")).toBeVisible();
  const bring = async (next: Tool) => {
    const content = { app: "rest-runner", kind: "tools", version: 6, tools: [next], requests: collections[0].items.map((i) => (i.kind === "request" ? i.request : null)) };
    await app.sidebar.getByRole("button", { name: "Import", exact: true }).click();
    const dialog = app.page.getByRole("dialog", { name: "Import" });
    await dialog.locator("input[type=file]").setInputFiles({ name: "tools.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(content)) });
    await dialog.getByRole("button", { name: "Review" }).click();
    await dialog.getByText("Replace", { exact: true }).click();
    await dialog.getByRole("button", { name: /^Import \d/ }).click();
    await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    expect(await app.stored<Tool[]>("tools")).toHaveLength(1);
  };
  await bring({ ...tool, blocks: [{ ...tool.blocks[0], title: "Imported title" }, tool.blocks[1]] });
  await expect(app.root.getByText("Imported title")).toBeVisible();
  await expect(answer(app, "Seventh item")).toBeVisible();
  await bring({ ...tool, calls: [{ ...tool.calls[0], mappings: { id: { fixed: "9" } } }, tool.calls[1]] });
  await expect(app.root.getByText(CHANGED)).toBeVisible();
  await expect(answer(app, "Seventh item")).toHaveCount(0);
  expect(api.calls).toEqual(["GET /local/items/7"]);
});

test("an Action sends once with its own input, refuses after another search value, and sends again after Look up", async ({ app, api }) => {
  await start(app, api);
  for (const call of ["7/notes/broken", "7/notes/late", "9/notes/late"]) api.on(`POST /local/items/${call}`, { json: {} });
  await press(app, "Look up");
  await expect(answer(app, "Seventh item")).toBeVisible();
  await box(app, "Reason").fill("broken");
  await press(app, "Add note");
  await expect.poll(() => api.calls).toEqual(["GET /local/items/7", "POST /local/items/7/notes/broken"]);
  await box(app, "Reason").fill("late");
  await press(app, "Add note");
  await expect.poll(() => api.calls.length).toBe(3);
  await box(app, "Item ID").fill("9");
  await press(app, "Add note");
  await expect(app.root.getByText("Not sent: the tool or its inputs changed since these answers. Look up again first.")).toBeVisible();
  expect(api.calls).toHaveLength(3);
  await press(app, "Look up");
  await expect(answer(app, "Ninth item")).toBeVisible();
  await press(app, "Add note");
  await expect.poll(() => api.calls).toEqual([
    "GET /local/items/7",
    "POST /local/items/7/notes/broken",
    "POST /local/items/7/notes/late",
    "GET /local/items/9",
    "POST /local/items/9/notes/late",
  ]);
});

test("short secrets do not refuse ordinary names, and still hide a name that is one", async ({ app, api }) => {
  const secret = (id: string, value: string) => ({ id, key: id, value, enabled: true, secret: true });
  const local = { ...environments[0], vars: [...environments[0].vars, secret("one", "test"), secret("two", "name")] };
  await app.page.setViewportSize({ width: 1280, height: 820 });
  api.on("GET /local/items/7", { json: { testId: 4, latest: 5, box: { surname: "Example", contests: 2 }, test: "hidden name" } });
  await app.open({ section: "tools", collections, environments: [local], tools: [tool] });
  await press(app, "Edit");
  await press(app, "Look up");
  const list = app.root.locator(".answers-panel");
  await expect(list.locator('[data-answer-path="$.box"]')).toBeVisible();
  await app.shot("short-secrets");
  for (const path of ["$.testId", "$.latest"]) await expect.soft(list.locator(`[data-answer-path="${path}"]`)).toBeEnabled();
  await expect(list.getByRole("button", { name: /this name holds a secret/i })).toHaveCount(1);
  const filter = list.getByLabel("Filter answer fields");
  await filter.fill("contests");
  await expect.soft(list.locator('[data-answer-path="$.box.contests"]')).toBeEnabled();
  await filter.fill("");
  await list.locator('[data-answer-path="$.box"]').click();
  await expect(app.page.getByText("Names that hold a secret were left out.")).toHaveCount(0);
  await finish(app);
  const [stored] = await app.stored<Tool[]>("tools");
  expect(stored.blocks.at(-1)!.fields.map((f) => f.path)).toEqual(["$.box.surname", "$.box.contests"]);
});
