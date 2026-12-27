import type { Flow } from "../../src/lib/flows/types";
import type { SavedSuite } from "../../src/lib/testing/types";
import type { Tool } from "../../src/lib/tools/types";
import { expect, request, saved, suite, test, type App, type Seed } from "../check";

const source = request("source", "{{baseUrl}}/source", { name: "Source request" });
const target = request("target", "{{baseUrl}}/target", { name: "Target request" });
const linked = { id: "original", name: "Original case", enabled: true, request: { kind: "linked", requestId: "target", overrides: {} }, preScript: "", postScript: "", assertions: [] };
const flow: Flow = {
  id: "flow", name: "Flow destination", description: "", projectId: "beta",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "call", type: "run-request", position: { x: 340, y: 160 }, requestId: "target", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
  ],
  edges: [{ id: "wire", source: "start", sourceHandle: "next", target: "call" }],
};
const tool: Tool = {
  id: "tool", name: "Tool destination", description: "Saved description", projectId: "beta",
  inputs: [], calls: [{ id: "call", name: "Target", requestId: "target", mappings: {}, write: false }],
  blocks: [{ id: "block", type: "fields", title: "Answer", row: 0, callId: "call", fields: [{ path: "$.name", label: "Name", format: "text" }] }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};
const seed: Seed = {
  collections: [{ id: "requests", name: "Requests", projectId: "alpha", items: [saved(source), saved(target)] }],
  suites: [{ ...suite("suite", "Suite destination", []), projectId: "beta", cases: [linked] }] as unknown as Seed["suites"],
  flows: [flow], tools: [tool],
  more: { projects: [{ id: "alpha", name: "Alpha" }, { id: "beta", name: "Beta" }], expanded: ["alpha", "beta", "requests"] },
};

const notice = (app: App, text: RegExp) => app.page.getByRole("status").filter({ hasText: text });
const undoAdd = (app: App) => notice(app, /^Added /).getByRole("button", { name: "Undo" }).click();
const readSuite = (app: App) => app.stored<SavedSuite[]>("test-suites");
const readFlow = (app: App) => app.stored<Flow[]>("flows");
const readTool = (app: App) => app.stored<Tool[]>("tools");
const screen = (app: App, text: string) => app.root.getByRole("textbox", { name: text, exact: true });
const escape = (app: App) => app.page.keyboard.press("Escape");

async function useIn(app: App, choice: RegExp, after?: RegExp) {
  await app.openItem(/Source request$/);
  await app.root.getByRole("button", { name: /Use this request in/ }).click();
  const menu = app.page.getByRole("dialog", { name: "Use this request in" });
  await menu.getByRole("button", { name: choice }).click();
  if (after) await menu.getByRole("button", { name: after }).click();
}

async function refuse(app: App, key: string) {
  await app.page.evaluate((key) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, text) {
      if (name === `rest-runner.${key}`) throw new DOMException("Synthetic refusal", "QuotaExceededError");
      return write.call(this, name, text);
    };
  }, key);
}

for (const [key, destination, after] of [
  ["test-suites", /^Suite destination/, undefined],
  ["flows", /^Flow destination/, /^After step 1/],
  ["tools", /^Tool destination/, undefined],
] as const) {
  test(`an add refused by ${key} reports failure and does not open the destination`, async ({ app, api }) => {
    await app.open(seed);
    const before = await app.stored<unknown>(key);
    await refuse(app, key);
    await useIn(app, destination, after);
    const messages = await app.page.locator(".toast-text").allTextContents();
    expect(await app.stored<unknown>(key)).toEqual(before);
    expect(api.calls).toEqual([]);
    expect(messages).toEqual([expect.stringMatching(/^Could not add.*storage is full/)]);
    await expect(screen(app, "URL")).toBeVisible();
  });
}

test("Undo of a new suite preserves a second case", async ({ app }) => {
  await app.open(seed);
  await useIn(app, /^\+ New suite$/);
  await app.root.getByRole("button", { name: "+ Blank case" }).click();
  const added = (await readSuite(app)).find((s) => s.name === "Source request")!;
  expect(added.cases).toHaveLength(2);
  await undoAdd(app);
  const remaining = (await readSuite(app)).find((s) => s.id === added.id);
  expect(remaining?.cases.map((c) => c.id) ?? []).toContain(added.cases[1].id);
});

test("Undo of a new flow preserves a step added afterwards", async ({ app }) => {
  await app.open(seed);
  await useIn(app, /^\+ New flow$/);
  await app.root.getByRole("radio", { name: "Map" }).click();
  await app.root.getByRole("button", { name: /^Wait$/ }).first().click();
  const added = (await readFlow(app)).find((f) => f.name === "Source request")!;
  expect(added.nodes.map((n) => n.type)).toContain("wait");
  await undoAdd(app);
  const remaining = (await readFlow(app)).find((f) => f.id === added.id);
  expect(remaining?.nodes.map((n) => n.type) ?? []).toContain("wait");
});

test("Undo of an added suite case preserves edits to the case", async ({ app }) => {
  await app.open(seed);
  await useIn(app, /^Suite destination/);
  await screen(app, "Test case name").fill("New work");
  const added = (await readSuite(app))[0].cases[1];
  expect(added.name).toBe("New work");
  await undoAdd(app);
  expect((await readSuite(app))[0].cases.map((c) => c.id)).toContain(added.id);
});

for (const undo of [false, true]) {
  test(`unsaved tool edits survive adding a call${undo ? " and undoing it" : " and saving the draft"}`, async ({ app, api }) => {
    await app.open(seed);
    await app.openItem("Tool destination");
    await app.root.getByRole("button", { name: "Edit", exact: true }).click();
    const settingsButton = app.root.getByRole("button", { name: "Settings", exact: true });
    const settings = app.page.getByRole("dialog", { name: "Tool settings" });
    await settingsButton.click();
    await settings.getByRole("textbox", { name: "Description" }).fill("Unfinished description");
    await escape(app);
    await useIn(app, /^Tool destination/);
    expect((await readTool(app))[0].calls.map((c) => c.requestId)).toEqual(["target", "source"]);
    if (undo) await undoAdd(app);
    await settingsButton.click();
    await expect(settings.getByRole("textbox", { name: "Description" })).toHaveValue("Unfinished description");
    await escape(app);
    await app.root.getByRole("button", { name: "Save and finish" }).click();
    const saved = (await readTool(app))[0];
    expect(saved.description).toBe("Unfinished description");
    expect(saved.calls.map((c) => c.requestId)).toEqual(undo ? ["target"] : ["target", "source"]);
    expect(api.calls).toEqual([]);
  });
}

for (const [kind, button, choice, after, stop] of [
  ["Suite", /^Run suite/, /^Suite destination/, undefined, /^Stop/],
  ["Flow", /^Run$/, /^Flow destination/, /^After step 1/, /^Stop/],
  ["Tool", /^Look up/, /^Tool destination/, undefined, /^Stop/],
] as const) {
  test(`adding to a running ${kind.toLowerCase()} changes the next run only`, async ({ app, api }) => {
    api.on("GET /local/target", { json: { name: "Synthetic answer" }, delayMs: 3000 });
    api.on("GET /local/source", { json: { name: "Second answer" } });
    await app.open(seed);
    await app.openItem(`${kind} destination`);
    await app.root.getByRole("button", { name: button }).click();
    await expect.poll(() => [...api.calls]).toEqual(["GET /local/target"]);
    await useIn(app, choice, after);
    if (kind === "Tool") await app.root.getByRole("button", { name: "Save and finish" }).click();
    await expect(app.root.getByRole("button", { name: stop }).first()).toBeHidden();
    const secondRun = kind === "Tool" ? /^(Look up|Refresh)/ : button;
    await app.root.getByRole("button", { name: secondRun }).first().click();
    await expect.poll(() => [...api.calls], { timeout: 8000 }).toEqual(["GET /local/target", "GET /local/target", "GET /local/source"]);
  });
}

test("making a tool link does not send a sample on its own", async ({ app, api }) => {
  api.on("GET /local/source", { json: { name: "Synthetic answer" } });
  await app.open(seed);
  await useIn(app, /^\+ New tool$/);
  await expect(app.root.getByRole("button", { name: "Look up", exact: true })).toBeVisible();
  expect((await readTool(app)).at(-1)?.calls[0]?.requestId).toBe("source");
  expect(api.calls).toEqual([]);
});

test("an open suite and flow keep field edits when a link is added from another tab", async ({ app, api }) => {
  await app.open(seed);
  await app.openItem("Suite destination");
  await screen(app, "Test case name").press("End");
  await app.page.keyboard.type(" edited");
  await useIn(app, /^Suite destination/);
  expect((await readSuite(app))[0].cases.map((c) => c.name)).toEqual(["Original case edited", "Source request"]);
  await app.openItem("Flow destination");
  await screen(app, "Flow name").press("End");
  await app.page.keyboard.type(" edited");
  await useIn(app, /^Flow destination edited/, /^After step 1/);
  const saved = (await readFlow(app))[0];
  expect(saved.name).toBe("Flow destination edited");
  expect(saved.nodes.map((n) => n.type === "run-request" ? n.requestId : n.type)).toEqual(["start", "target", "source"]);
  expect(api.calls).toEqual([]);
});
