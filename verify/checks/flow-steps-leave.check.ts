// A form in Steps that adds something, left without Done: by Run, by another step's card or by a step's menu.
import type { Collection } from "../../src/lib/collections";
import type { Flow, FlowNode, RunRequestNode } from "../../src/lib/flows/types";
import { expect, request, saved, test, type Api, type App } from "../check";

const at = { x: 0, y: 0 };
const run = (id: string, requestId: string, extra: object = {}): FlowNode => ({ id, type: "run-request", position: at, requestId, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true, ...extra });
const flow = (second: object = {}, first: object = {}): Flow => ({
  id: "flow",
  name: "Made up flow",
  description: "",
  nodes: [{ id: "start", type: "start", position: at }, run("login", "login", first), run("city", "city", second)],
  edges: [
    { id: "e1", source: "start", sourceHandle: "next", target: "login" },
    { id: "e2", source: "login", sourceHandle: "passed", target: "city" },
  ],
});
const collections: Collection[] = [
  {
    id: "made-up",
    name: "Made up",
    items: [saved(request("login", "{{baseUrl}}/login", { name: "Log in", method: "POST" })), saved(request("city", "{{baseUrl}}/city?name={{name}}", { name: "City" }))],
  },
];

const open = async (app: App, api: Api, made = flow()) => {
  api.on("POST /local/login", { json: { name: "Ann" } });
  api.on("GET /local/city", { json: { ok: true } });
  await app.open({ section: "flows", collections, flows: [made], more: { "flow-open": made.id, "flow-views": {} } });
};
const step = (app: App, n: number) => app.root.locator(`[data-step-number="${n}"]`);
const head = (app: App) => app.root.locator(".flow-head");
const runButton = (app: App) => head(app).getByRole("button", { name: /^Run/ });
const editor = (app: App) => app.root.locator(".step-inline-editor");
const box = (app: App, name: string) => editor(app).getByLabel(name, { exact: true });
const select = (app: App, n: number) => step(app, n).click({ position: { x: 4, y: 4 } });
const add = async (app: App, n: number, what: "Keep" | "Value" | "Check") => {
  await select(app, n);
  await step(app, n).getByRole("button", { name: `+ ${what}` }).click();
};
const typeKeep = async (app: App) => {
  await add(app, 1, "Keep");
  await box(app, "JSON path").fill("name");
  await box(app, "Variable name").fill("name");
};
const node = async (app: App, id: string) => (await app.stored<Flow[]>("flows"))[0].nodes.find((n) => n.id === id) as RunRequestNode;
const keeps = async (app: App) => (await node(app, "login")).keeps?.length ?? 0;
const ran = async (app: App) => expect(head(app)).toContainText(/(Passed|Failed).* now/);
const LOGIN = "POST /local/login";
const ANN = "GET /local/city?name=Ann";
/** Sent without the kept value, the placeholder goes out as written. */
const BARE = "GET /local/city?name={{name}}";
const undo = (app: App) => head(app).getByRole("button", { name: "Undo", exact: true });

const presses: [string, (app: App) => Promise<void>][] = [
  ["the Run button", (app) => runButton(app).click()],
  ["the Run chip", (app) => app.root.locator(".step-trigger-row").getByRole("button", { name: "Run", exact: true }).click()],
  ["Enter on the Run button", (app) => runButton(app).press("Enter")],
];

for (const [name, press] of presses) {
  test(`a complete new Keep is added by ${name} and used by that run`, async ({ app, api }) => {
    await open(app, api);
    await typeKeep(app);
    await press(app);
    await ran(app);
    expect(api.calls).toEqual([LOGIN, ANN]);
    await expect(editor(app)).toHaveCount(0);
    expect(await keeps(app)).toBe(1);
    await undo(app).click();
    await expect.poll(() => keeps(app)).toBe(0);
    await expect(undo(app)).toBeDisabled();
  });

  test(`a new Keep that is not complete stops ${name} and says what is missing`, async ({ app, api }) => {
    await open(app, api);
    await add(app, 1, "Keep");
    await box(app, "JSON path").fill("name");
    await press(app);
    await expect(editor(app).getByRole("status")).not.toBeEmpty();
    await expect(box(app, "Variable name")).toBeFocused();
    await expect(box(app, "JSON path")).toHaveValue("name");
    expect(api.calls).toEqual([]);
    expect(await keeps(app)).toBe(0);
  });
}

test("a complete new Value is added by Run and sent", async ({ app, api }) => {
  await open(app, api);
  await add(app, 2, "Value");
  await box(app, "Placeholder name").fill("name");
  await box(app, "Value").fill("Bob");
  await runButton(app).click();
  await ran(app);
  expect(api.calls).toEqual([LOGIN, "GET /local/city?name=Bob"]);
});

test("a complete new Check is added by Run and judges that run", async ({ app, api }) => {
  await open(app, api, flow({ takes: [{ name: "name", value: "Zed" }] }));
  await add(app, 1, "Check");
  await box(app, "JSON path").fill("name");
  await box(app, "Expected").fill("Bob");
  await runButton(app).click();
  await ran(app);
  expect(api.calls).toEqual([LOGIN]);
  expect((await node(app, "login")).assertions).toHaveLength(1);
});

test("a complete new Keep is added once by a click on another step's card", async ({ app, api }) => {
  await open(app, api);
  await typeKeep(app);
  await select(app, 2);
  await expect(editor(app)).toHaveCount(0);
  await expect.poll(() => keeps(app)).toBe(1);
  await select(app, 1);
  await runButton(app).click();
  await ran(app);
  expect(api.calls).toEqual([LOGIN, ANN]);
  expect(await keeps(app)).toBe(1);
  await undo(app).click();
  await expect.poll(() => keeps(app)).toBe(0);
  await expect(undo(app)).toBeDisabled();
});

test("a complete new Keep stays when a step's menu changes the flow, one Undo step each", async ({ app, api }) => {
  await open(app, api);
  await typeKeep(app);
  await app.root.getByRole("button", { name: "Step 2 actions" }).click();
  await app.page.getByRole("menuitem", { name: "Wrap in If" }).click();
  await expect.poll(async () => (await app.stored<Flow[]>("flows"))[0].nodes.length).toBe(4);
  expect(await keeps(app)).toBe(1);
  await runButton(app).click();
  await ran(app);
  expect(api.calls).toEqual([LOGIN, ANN]);
  await undo(app).click();
  await expect.poll(async () => (await app.stored<Flow[]>("flows"))[0].nodes.length).toBe(3);
  expect(await keeps(app)).toBe(1);
  await undo(app).click();
  await expect.poll(() => keeps(app)).toBe(0);
});

test("an empty new form is closed by Run, and Escape drops a typed one", async ({ app, api }) => {
  await open(app, api);
  await add(app, 1, "Keep");
  await runButton(app).click();
  await ran(app);
  await expect(editor(app)).toHaveCount(0);
  expect(api.calls).toEqual([LOGIN, BARE]);

  await typeKeep(app);
  await box(app, "Variable name").press("Escape");
  await runButton(app).click();
  await expect.poll(() => api.calls).toEqual([LOGIN, BARE, LOGIN, BARE]);
  expect(await keeps(app)).toBe(0);
});

test("Run on the Map goes back to a form that is not complete", async ({ app, api }) => {
  await open(app, api);
  await add(app, 1, "Keep");
  await box(app, "JSON path").fill("name");
  await head(app).getByRole("radio", { name: "Steps" }).focus();
  await app.page.keyboard.press("ArrowRight");
  await expect(app.root.locator(".react-flow__node").first()).toBeVisible();
  await runButton(app).press("Enter");
  await expect(box(app, "Variable name")).toBeFocused();
  expect(api.calls).toEqual([]);
});

test("a changed retry count is kept by a click elsewhere", async ({ app, api }) => {
  await open(app, api, flow({}, { retry: { times: 3, delayMs: 0 } }));
  await step(app, 1).getByRole("button", { name: "Edit retry count" }).click();
  await editor(app).getByRole("spinbutton").fill("5");
  await select(app, 2);
  await expect.poll(async () => (await node(app, "login")).retry.times).toBe(5);
});
