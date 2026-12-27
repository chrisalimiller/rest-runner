// "Use this request in..." and the list of uses on the Steps view and on the one-page tool: what is selected and seen,
// Undo after further work, the same step numbers as Steps, and what the server gets.
import type { Flow, FlowEdge, FlowNode, RunRequestNode } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { expect, request, saved, test, type Api, type App, type Seed } from "../check";

const position = { x: 80, y: 160 };
const step = (id: string, requestId = id): RunRequestNode => ({ id, type: "run-request", position, requestId, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true });
const wire = (source: string, sourceHandle: FlowEdge["sourceHandle"], target: string): FlowEdge => ({ id: `${source}-${sourceHandle}-${target}`, source, sourceHandle, target });
const names = ["source", "first", "second", "rescue", "extra"];
const collections = [{ id: "c", name: "Calls", items: names.map((n) => saved(request(n, `{{baseUrl}}/${n}`, { name: `Request ${n}` }))) }];
const start: FlowNode = { id: "start", type: "start", position };
const flow: Flow = {
  id: "orders", name: "Order flow", description: "",
  nodes: [start, step("first"), step("second"), step("rescue")],
  edges: [wire("start", "next", "first"), wire("first", "passed", "second"), wire("first", "failed", "rescue")],
};
const tool: Tool = {
  id: "lookup", name: "Order lookup", description: "", inputs: [],
  calls: [{ id: "call", name: "First call", requestId: "first", mappings: {}, write: false }],
  blocks: [{ id: "b", type: "fields", title: "Answer", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, callId: "call" }],
  settings: { environment: { kind: "follow" }, runOnOpen: true, keepHistory: true },
};
// The shared data opens seeded flows on the Map. These are about Steps, the usual first view.
const seed: Seed = { collections, flows: [flow], tools: [tool], more: { expanded: ["c"], "flow-views": {} } };

function answers(api: Api) {
  for (const name of names) api.on(`GET /local/${name}`, { json: { name } });
}
const open = (app: App, name = "source") => app.openItem(`Request ${name}`);
const region = (app: App) => app.root.getByRole("region", { name: "Where this request is used" });
const menu = (app: App) => app.page.getByRole("dialog", { name: "Use this request in" });
async function useIn(app: App, target: RegExp, place?: RegExp) {
  await app.root.getByRole("button", { name: "Use this request in…" }).click();
  await menu(app).getByRole("button", { name: target }).click();
  if (place) await menu(app).getByRole("button", { name: place }).click();
}
const addedNotice = (app: App) => app.page.locator(".toast").filter({ hasText: /^Added / });
const undoAdd = (app: App) => addedNotice(app).getByRole("button", { name: "Undo" }).click();
const row = (app: App, n: number) => app.root.locator(`[data-step-number="${n}"]`);
const selected = (app: App) => app.root.locator(".step-card.selected");
const stored = async (app: App) => (await app.stored<Flow[]>("flows"))[0];
async function runFlow(app: App, api: Api, paths: string[]) {
  const from = api.calls.length;
  await app.root.getByRole("button", { name: /^Run($| )/ }).first().click();
  await expect.poll(() => api.calls.slice(from)).toEqual(paths.map((p) => `GET /local/${p}`));
}

test("the list, the menu and Steps number a failed side the same way, and both ways in select the step", async ({ app, api }) => {
  answers(api);
  await app.open(seed);
  await open(app, "second");
  await expect(region(app).getByRole("button", { name: "Open Order flow, Step 3" })).toBeVisible();
  await open(app, "rescue");
  await region(app).getByRole("button", { name: "Open Order flow, Step 2" }).click();
  await expect(app.root.getByRole("radio", { name: "Steps" })).toHaveAttribute("aria-checked", "true");
  await expect(selected(app)).toContainText("Request rescue");
  await expect(row(app, 2)).toContainText("Request rescue");
  await expect(row(app, 3)).toContainText("Request second");
  await app.shot("steps-opened-from-list");

  await open(app);
  await useIn(app, /^Order flow/, /^After step 3: Request second$/);
  await expect(selected(app)).toContainText("Request source");
  await expect(selected(app)).toBeInViewport();
  await expect(row(app, 4)).toContainText("Request source");
  await app.shot("steps-added");
  await runFlow(app, api, ["first", "second", "source"]);
});

test("a step added at 900x600 is not under the notice that says so", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open(seed);
  await open(app);
  await useIn(app, /^Order flow/, /^At the end$/);
  await expect(selected(app)).toContainText("Request source");
  const notice = (await addedNotice(app).boundingBox())!;
  const name = (await selected(app).getByRole("button", { name: "GET Request source" }).boundingBox())!;
  expect(name.y + name.height).toBeLessThanOrEqual(notice.y);
  await app.shot("steps-added-900");
});

test("Undo in the notice works after an edit in Steps, with a half-typed form open there", async ({ app, api }) => {
  answers(api);
  await app.open(seed);
  await open(app);
  await useIn(app, /^Order flow/, /^At the end$/);
  await expect(selected(app)).toContainText("Request source");
  // An edit of another step, then a form that is half typed on the added one.
  await row(app, 1).click({ position: { x: 4, y: 4 } });
  await row(app, 1).getByRole("button", { name: "+ Keep" }).click();
  const editor = app.root.locator(".step-inline-editor");
  await editor.getByLabel("JSON path", { exact: true }).fill("name");
  await editor.getByLabel("Variable name", { exact: true }).fill("kept");
  await editor.getByRole("button", { name: "Done" }).click();
  await row(app, 4).click({ position: { x: 4, y: 4 } });
  await row(app, 4).getByRole("button", { name: "+ Keep" }).click();
  await editor.getByLabel("JSON path", { exact: true }).fill("half");
  await undoAdd(app);
  await expect(app.page.getByText(/Kept the flow step/)).toHaveCount(0);
  await expect(editor).toHaveCount(0);
  const after = await stored(app);
  expect(after.nodes.map((n) => n.id)).toEqual(["start", "first", "second", "rescue"]);
  expect(after.edges.map((e) => `${e.source} ${e.sourceHandle} ${e.target}`).sort()).toEqual(flow.edges.map((e) => `${e.source} ${e.sourceHandle} ${e.target}`).sort());
  expect((after.nodes[1] as RunRequestNode).keeps).toHaveLength(1);
  await runFlow(app, api, ["first", "second"]);
});

test("Undo leaves a half-typed form on another step as it was", async ({ app, api }) => {
  answers(api);
  await app.open(seed);
  await open(app);
  await useIn(app, /^Order flow/, /^At the end$/);
  await row(app, 1).click({ position: { x: 4, y: 4 } });
  await row(app, 1).getByRole("button", { name: "+ Keep" }).click();
  const editor = app.root.locator(".step-inline-editor");
  await editor.getByLabel("JSON path", { exact: true }).fill("name");
  await undoAdd(app);
  await expect(editor.getByLabel("JSON path", { exact: true })).toHaveValue("name");
  await editor.getByLabel("Variable name", { exact: true }).fill("kept");
  await editor.getByRole("button", { name: "Done" }).click();
  const after = await stored(app);
  expect(after.nodes.map((n) => n.id)).toEqual(["start", "first", "second", "rescue"]);
  expect((after.nodes[1] as RunRequestNode).keeps).toHaveLength(1);
  expect(api.calls).toEqual([]);
});

test("a flow that opens on the Map shows and selects the new step there", async ({ app, api }) => {
  await app.open(seed);
  await app.openItem("Order flow");
  await app.root.getByRole("radio", { name: "Map" }).click();
  await open(app);
  await useIn(app, /^Order flow/, /^At the end$/);
  await expect(app.root.getByRole("radio", { name: "Map" })).toHaveAttribute("aria-checked", "true");
  const added = (await stored(app)).nodes.at(-1)!;
  const node = app.root.locator(`.react-flow__node[data-id="${added.id}"]`);
  await expect(node).toHaveClass(/selected/);
  await expect(node).toBeInViewport();
  await app.shot("map-added");
  expect(api.calls).toEqual([]);
});

const callSection = (app: App, name: string) => app.root.getByRole("region", { name: `Call: ${name}` });
const many: Tool = { ...tool, calls: Array.from({ length: 9 }, (_, i) => ({ ...tool.calls[0], id: `c${i}`, name: `Call ${i + 1}` })) };

for (const [width, height] of [[1280, 820], [900, 600]] as const)
  test(`adding to a tool shows the new call and sends nothing, at ${width}`, async ({ app, api }) => {
    answers(api);
    await app.page.setViewportSize({ width, height });
    await app.open({ ...seed, tools: [many] });
    await open(app);
    await useIn(app, /^Order lookup/);
    await expect(callSection(app, "Request source")).toBeInViewport();
    await expect(callSection(app, "Request source").getByRole("button", { name: "Request source", exact: true })).toBeFocused();
    // Not under the notice that says it was added.
    const name = (await callSection(app, "Request source").getByRole("button", { name: "Request source", exact: true }).boundingBox())!;
    const notice = (await addedNotice(app).boundingBox())!;
    expect(name.y + name.height).toBeLessThanOrEqual(notice.y);
    await app.shot(`tool-added-${width}`);
    expect(api.calls).toEqual([]);
  });

test("adding to a tool that is being edited adds one call and keeps the edit", async ({ app, api }) => {
  answers(api);
  await app.open({ ...seed, tools: [{ ...tool, settings: { ...tool.settings, runOnOpen: false } }] });
  await app.openItem("Order lookup");
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  // Entering Edit puts the focus on Look up, a frame later.
  await expect(app.root.getByRole("button", { name: "Look up", exact: true })).toBeFocused();
  await app.root.locator('[data-block-id="b"]').press("Enter");
  await app.page.getByRole("textbox", { name: "Block title" }).fill("Unsaved title");
  await app.page.keyboard.press("Escape");
  await open(app);
  await useIn(app, /^Order lookup/);
  await expect(callSection(app, "Request source")).toHaveCount(1);
  await expect(app.root.locator('[data-block-id="b"]')).toContainText("Unsaved title");
  expect(api.calls).toEqual([]);
  await app.root.getByRole("button", { name: "Save and finish" }).click();
  const [after] = await app.stored<Tool[]>("tools");
  expect(after.calls.map((c) => c.requestId)).toEqual(["first", "source"]);
  expect(after.blocks[0].title).toBe("Unsaved title");
  await app.root.getByRole("button", { name: /^Look up/ }).click();
  await expect.poll(() => [...api.calls].sort()).toEqual(["GET /local/first", "GET /local/source"]);
});

test("an add the storage refuses says so once and leaves the unsaved edit alone", async ({ app, api }) => {
  await app.open({ ...seed, tools: [{ ...tool, settings: { ...tool.settings, runOnOpen: false } }] });
  await app.openItem("Order lookup");
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  // Entering Edit puts the focus on Look up, a frame later.
  await expect(app.root.getByRole("button", { name: "Look up", exact: true })).toBeFocused();
  await app.root.locator('[data-block-id="b"]').press("Enter");
  await app.page.getByRole("textbox", { name: "Block title" }).fill("Unsaved title");
  await app.page.keyboard.press("Escape");
  await open(app);
  await app.page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, text) {
      if (name === "rest-runner.tools") throw new DOMException("Synthetic refusal", "QuotaExceededError");
      return write.call(this, name, text);
    };
  });
  await useIn(app, /^Order lookup/);
  await expect(app.page.locator(".toast-text")).toHaveText([/^Could not add.*storage is full/]);
  await app.openItem("Order lookup");
  await expect(app.root.locator('[data-block-id="b"]')).toContainText("Unsaved title");
  await expect(callSection(app, "Request source")).toHaveCount(0);
  await app.root.getByRole("button", { name: "Save and finish" }).click();
  await expect(app.page.locator(".toast-text").filter({ hasText: "Could not save the tool" })).toHaveCount(1);
  await expect(app.root.getByRole("button", { name: "Save and finish" })).toBeVisible();
  await expect(app.root.locator('[data-block-id="b"]')).toContainText("Unsaved title");
  expect((await app.stored<Tool[]>("tools"))[0].blocks[0].title).toBe("Answer");
  expect(api.calls).toEqual([]);
});
