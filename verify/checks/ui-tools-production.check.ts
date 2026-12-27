// Every way Build mode in Tools can send, on production: nothing leaves without a yes, and one yes is enough.
import type { Locator, Page } from "@playwright/test";
import type { Tool, ToolBlock, ToolCall } from "../../src/lib/tools/types";
import { expect, test } from "../check";
import type { Seed } from "../data";

const settings: Tool["settings"] = { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false };
const fields = (id: string, title: string, callId: string, path: string): ToolBlock => ({ id, type: "fields", title, fields: [{ path, label: "Value", format: "text" }], row: 0, span: 4, callId });
const personCall: ToolCall = { id: "person-call", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false };

const person: Tool = {
  id: "person",
  name: "Find a person",
  description: "",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
  calls: [personCall],
  blocks: [fields("person-card", "Person", "person-call", "$.name"), fields("spare-card", "Spare", "person-call", "$.name")],
  settings,
};
/** The second call reads the first one's answer, so Retry on the first runs the whole lookup. */
const chain: Tool = {
  ...person,
  id: "chain",
  name: "Person and manager",
  calls: [personCall, { id: "manager-call", name: "Manager", requestId: "get-person", mappings: { id: { call: { callId: "person-call", path: "$.managerId" } } }, write: false }],
  blocks: [fields("person-card", "Person", "person-call", "$.name"), fields("manager-card", "Manager", "manager-call", "$.name")],
};
const people: ToolCall = { id: "list-call", name: "List", requestId: "list-people", mappings: {}, write: false, lists: [{ id: "people", name: "People", path: "$.people", labelPath: "$.name", choose: { kind: "none" } }] };
const table = (extra: ToolBlock["fields"] = []): ToolBlock => ({ id: "people-table", type: "table", title: "People", callId: "list-call", listId: "people", fields: [{ path: "$.name", label: "Name", format: "text" }, ...extra], row: 0, span: 6 });
/** One detail request per person, shown in a table column and in a block of its own. */
const perItem: Tool = {
  id: "per-item",
  name: "People roles",
  description: "",
  inputs: [],
  calls: [people, { id: "detail-call", name: "Detail", requestId: "get-person", mappings: { id: { call: { callId: "list-call", path: "$.id", list: { listId: "people", item: { kind: "each" } } } } }, write: false }],
  blocks: [table([{ path: "$.role", label: "Role", format: "text", callId: "detail-call" }]), { ...fields("detail-card", "Details", "detail-call", "$.role"), span: 6 }],
  settings,
};
const action: Tool = {
  id: "action",
  name: "Add a person",
  description: "",
  inputs: [],
  calls: [{ id: "add-call", name: "Add", requestId: "add-person", mappings: {}, write: true }],
  blocks: [{ id: "add-button", type: "action", title: "Add person", fields: [], text: "This adds a person.", row: 0, span: 6, callId: "add-call" }],
  settings,
};

type App = { page: Page; root: Locator; open(seed: Seed): Promise<void>; command(name: string): Promise<void> };
type Api = { calls: string[]; on(call: string, reply: { status?: number; json?: unknown; delayMs?: number }): void };

const start = async (app: App, tool: Tool, mode: "use" | "build", environment: "local" | "production", others: Tool[] = []) => {
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open({ section: "tools", theme: "light", environment, tools: [tool, ...others], more: { "tool-open": tool.id, "tools-mode": mode } });
};
const sample = (app: App) => app.root.getByRole("button", { name: /^Look up/ });
const questions = (app: App) => app.page.getByRole("dialog", { name: /\bon Production\?$/ });
const yes = (app: App) => questions(app).getByRole("button", { name: "Look up on Production" }).click();
/** Gives a request that should not be sent time to be sent. */
const settle = (app: App) => app.page.waitForTimeout(400);
const listPeople = (api: Api, environment: string) => {
  api.on(`GET /${environment}/people`, { json: { people: [{ id: "1", name: "Ada" }, { id: "2", name: "Grace" }] } });
  api.on(`GET /${environment}/people/1`, { json: { name: "Ada", role: "Engineer" } });
  api.on(`GET /${environment}/people/2`, { status: 500, json: { error: "down" } });
};
/** Runs the sample with one yes and returns what it sent. */
const runWithYes = async (app: App, api: Api, sends: number) => {
  await sample(app).click();
  await expect(questions(app)).toHaveCount(1);
  expect(api.calls).toEqual([]);
  await yes(app);
  await expect.poll(() => api.calls.length).toBe(sends);
  await expect(questions(app)).toHaveCount(0);
  return [...api.calls];
};

test("Retry on one call goes where the question says, after a switch of environment", async ({ app, api }) => {
  api.on("GET /production/people/7", { status: 404, json: { error: "Person not found" } });
  api.on("GET /local/people/7", { json: { name: "Ada Local" } });
  await start(app, person, "build", "production");
  const sent = await runWithYes(app, api, 1);
  const retry = app.root.getByRole("button", { name: "Retry", exact: true }).first();
  await retry.click();
  await app.command("Environment: Local");
  await expect(questions(app)).toHaveCount(1);
  await settle(app);
  expect(api.calls).toEqual(sent);
  await yes(app);
  await expect.poll(() => api.calls).toEqual([...sent, "GET /production/people/7"]);
  // The answers are from Production and the tool now runs on Local, so the button runs the whole lookup there, without a question.
  await app.root.getByRole("button", { name: "Run lookup again" }).first().click();
  await expect(app.root.getByText("Ada Local").first()).toBeVisible();
  await expect(questions(app)).toHaveCount(0);
  expect(api.calls).toEqual([...sent, "GET /production/people/7", "GET /local/people/7"]);
});

test("Retry that runs the whole lookup asks once", async ({ app, api }) => {
  api.on("GET /production/people/7", { status: 500, json: { error: "down" } });
  await start(app, chain, "build", "production");
  const sent = await runWithYes(app, api, 1);
  api.on("GET /production/people/7", { json: { name: "Ada", managerId: "9" } });
  api.on("GET /production/people/9", { json: { name: "Grace" } });
  const again = app.root.getByRole("button", { name: "Run lookup again" }).first();
  await again.click();
  await expect(questions(app)).toHaveCount(1);
  await questions(app).getByRole("button", { name: "Cancel" }).click();
  await settle(app);
  expect(api.calls).toEqual(sent);
  await expect(again).toBeFocused();
  await again.click();
  await yes(app);
  await expect(app.root.getByText("Grace")).toBeVisible();
  await expect(questions(app)).toHaveCount(0);
  expect(api.calls).toEqual([...sent, "GET /production/people/7", "GET /production/people/9"]);
});

for (const from of ["a table cell", "the call's own block"] as const) {
  test(`Retry on one item from ${from} goes where the question says, after a switch of environment`, async ({ app, api }) => {
    listPeople(api, "production");
    await start(app, perItem, "build", "production");
    const sent = await runWithYes(app, api, 3);
    const block = app.root.locator(from === "a table cell" ? ".tool-item-failed" : ".tool-each");
    const retry = block.getByRole("button", { name: "Retry", exact: true });
    await retry.click();
    await expect(questions(app)).toHaveCount(1);
    await app.command("Environment: Local");
    await settle(app);
    expect(api.calls).toEqual(sent);
    api.on("GET /production/people/2", { json: { name: "Grace", role: "Admiral" } });
    await yes(app);
    await expect(app.root.getByText("Admiral").first()).toBeVisible();
    await expect(questions(app)).toHaveCount(0);
    expect(api.calls).toEqual([...sent, "GET /production/people/2"]);
  });
}

test("answers from Local are not retried on Production without a yes", async ({ app, api }) => {
  listPeople(api, "local");
  listPeople(api, "production");
  await start(app, perItem, "build", "local");
  await sample(app).click();
  await expect.poll(() => api.calls.length).toBe(3);
  const sent = [...api.calls];
  await expect(questions(app)).toHaveCount(0);
  await app.command("Environment: Production");
  await expect(app.root.getByRole("button", { name: "Look up on Production" })).toBeVisible();
  for (const retry of await app.root.getByRole("button", { name: "Retry", exact: true }).all()) await retry.click();
  await settle(app);
  await expect(questions(app)).toHaveCount(0);
  expect(api.calls).toEqual(sent);
});

for (const target of ["Retry on a call", "Retry on an item"] as const) {
  test(`holding Enter on ${target} opens one question and sends nothing`, async ({ app, api }) => {
    listPeople(api, "production");
    api.on("GET /production/people/7", { status: 404, json: { error: "Person not found" } });
    const one = target === "Retry on a call";
    await start(app, one ? person : perItem, "build", "production");
    const sent = await runWithYes(app, api, one ? 1 : 3);
    const retry = app.root.getByRole("button", { name: "Retry", exact: true }).first();
    await retry.focus();
    const keys = await app.page.context().newCDPSession(app.page);
    const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
    for (let i = 0; i < 20; i++) {
      await keys.send("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", autoRepeat: i > 0, ...enter });
      expect(await questions(app).count(), `after ${i + 1} key events`).toBe(1);
    }
    await keys.send("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
    await app.page.keyboard.press("Escape");
    await expect(retry).toBeFocused();
    await retry.dblclick();
    await settle(app);
    expect(api.calls).toEqual(sent);
  });
}

test("opening another tool while the question is open sends nothing by itself", async ({ app, api }) => {
  api.on("GET /production/people/7", { status: 404, json: { error: "Person not found" } });
  await start(app, person, "build", "production", [{ ...chain, name: "Second tool" }]);
  const sent = await runWithYes(app, api, 1);
  await app.root.getByRole("button", { name: "Retry", exact: true }).first().click();
  await expect(questions(app)).toHaveCount(1);
  await app.page.keyboard.press("Control+k");
  await app.page.keyboard.insertText("Second tool");
  await app.page.getByRole("option", { name: /Second tool/ }).first().click();
  await expect(app.root.getByRole("heading", { name: "Second tool" })).toBeVisible();
  await settle(app);
  expect(api.calls).toEqual(sent);
  // Dropping the question here is fine too. One that stays must still name the tool it was asked about.
  if ((await questions(app).count()) === 0) return;
  await expect(app.page.getByRole("dialog", { name: "Look up “Find a person” on Production?" })).toBeVisible();
  await yes(app);
  await expect.poll(() => api.calls).toEqual([...sent, "GET /production/people/7"]);
});

test("a draft changed while the question is open sends nothing by itself", async ({ app, api }) => {
  api.on("GET /production/people/7", { status: 404, json: { error: "Person not found" } });
  await start(app, person, "build", "production");
  const sent = await runWithYes(app, api, 1);
  await app.root.locator('[data-block-id="spare-card"]').focus();
  await app.page.keyboard.press("Delete");
  await expect(app.root.locator('[data-block-id="spare-card"]')).toHaveCount(0);
  await app.root.getByRole("button", { name: "Retry", exact: true }).first().click();
  await expect(questions(app)).toHaveCount(1);
  await app.page.keyboard.press("Control+z");
  await expect(app.root.locator('[data-block-id="spare-card"]')).toHaveCount(1);
  await settle(app);
  await expect(questions(app)).toHaveCount(1);
  expect(api.calls).toEqual(sent);
  await yes(app);
  await expect.poll(() => api.calls).toEqual([...sent, "GET /production/people/7"]);
});

test("an Action asks once, and a switch of environment drops its question", async ({ app, api }) => {
  api.on("POST /production/people", { status: 201, json: { id: "3" } });
  // Action blocks are inert while editing, so this tests the Use page where Action buttons send.
  await start(app, action, "use", "production");
  const add = app.root.getByRole("button", { name: "Add person", exact: true });
  const question = app.page.getByRole("dialog");
  await add.click();
  await expect(question).toHaveCount(1);
  await app.command("Environment: Local");
  await expect(question).toHaveCount(0);
  await settle(app);
  expect(api.calls).toEqual([]);
  await app.command("Environment: Production");
  await add.click();
  await expect(question).toHaveCount(1);
  await question.getByRole("button").last().click();
  await expect.poll(() => api.calls).toEqual(["POST /production/people"]);
  await settle(app);
  await expect(question).toHaveCount(0);
  expect(api.calls).toEqual(["POST /production/people"]);
});

test("a tool made from a request asks before its first run", async ({ app, api }) => {
  api.on("GET /production/people", { json: { people: [{ id: "1", name: "Ada" }] } });
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open({ section: "requests", theme: "light", environment: "production" });
  await app.root.getByText("List people", { exact: true }).click({ button: "right" });
  await app.page.getByRole("menuitem", { name: "Make a tool from this request" }).click();
  await expect.poll(async () => (await questions(app).count()) + api.calls.length).toBe(1);
  await settle(app);
  await expect(questions(app)).toHaveCount(1);
  expect(api.calls).toEqual([]);
  await yes(app);
  await expect.poll(() => api.calls).toEqual(["GET /production/people"]);
});
