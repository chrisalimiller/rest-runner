// What the live store must not make worse: secrets in files and storage, Undo of an import, and what a flow runs.
import fs from "node:fs";
import type { TestInfo } from "@playwright/test";
import type { Collection } from "../../src/lib/collections";
import type { Environment } from "../../src/lib/environments";
import type { Flow } from "../../src/lib/flows/types";
import type { TestSuite } from "../../src/lib/testing/types";
import type { Tool } from "../../src/lib/tools/types";
import { API, assertion, environments, expect, request, saved, suite, test, testCase, type App } from "../check";

const OLD = "made-up-old-token-7f3a";
const NEW = "made-up-new-token-91bc";

const withToken: Environment[] = environments.map((e) => ({ ...e, vars: [...e.vars, { id: `${e.id}-token`, key: "token", value: e.id === "local" ? OLD : "", enabled: true, secret: true }] }));
const flowOf = (node: object): Flow => ({
  id: "greet",
  name: "Greet people",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "step", position: { x: 340, y: 160 }, retry: { times: 0, delayMs: 0 }, ...node } as unknown as Flow["nodes"][number],
  ],
  edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "step" }],
});
const lookup: Tool = {
  id: "person",
  name: "Find people",
  description: "",
  inputs: [],
  calls: [{ id: "c1", name: "People", requestId: "list-people", mappings: {}, write: false }],
  blocks: [{ id: "b1", type: "fields", title: "People", fields: [{ path: "$.token", label: "Token", format: "text" }], row: 0, callId: "c1" }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
};

const file = (content: object) => ({ name: "import.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ app: "rest-runner", version: 1, exportedAt: "", ...content })) });
const workspace = (content: object) => file({ kind: "workspace", version: 4, collections: [], environments: [], suites: [], flows: [], tools: [], ...content });

const names = (list: Collection[]) => list.map((c) => [c.name, ...c.items.map((i) => (i.kind === "request" ? i.request.name : i.name))]);

async function bringIn(app: App, content: object, answer?: string) {
  await app.command("Import…");
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  await dialog.locator("input[type=file]").setInputFiles(workspace(content));
  await dialog.getByRole("button", { name: "Review" }).click();
  if (answer) await dialog.getByText(answer, { exact: true }).click();
  await dialog.getByRole("button", { name: /^Import \d/ }).click();
  await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
  return dialog;
}

/** Gives the secret another value, as after a token ran out. */
async function changeToken(app: App) {
  await app.section("Requests");
  await app.page.getByRole("button", { name: "Edit environments" }).click();
  const dialog = app.page.getByRole("dialog", { name: "Environments" });
  const value = dialog.getByLabel("token value (secret)");
  await value.click();
  await value.fill(NEW);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect.poll(async () => JSON.stringify(await app.stored("environments"))).toContain(NEW);
}

async function exported(app: App, info: TestInfo, menu: string, item: string) {
  await app.root.getByRole("button", { name: menu }).click();
  const download = app.page.waitForEvent("download");
  await app.page.getByRole("menuitem", { name: item }).click();
  const to = info.outputPath("export.json");
  await (await download).saveAs(to);
  return fs.readFileSync(to, "utf8");
}

test("a token that was replaced since stays out of flow and tool files", async ({ app, api }, info) => {
  api.on("GET /local/people", { json: { token: OLD, people: [] } });
  await app.open({ environments: withToken, flows: [flowOf({ type: "run-request", requestId: "list-people", httpErrorsFail: true })], tools: [lookup], more: { expanded: ["people"], "flow-open": "greet", "tool-open": "person" } });
  await app.root.getByRole("treeitem", { name: /List people/ }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.getByText("200").first()).toBeVisible();
  await app.root.getByRole("treeitem", { name: /List people/ }).hover();
  await app.root.getByRole("button", { name: "Actions for List people" }).click();
  await app.page.getByRole("menuitem", { name: "Add example" }).click();
  await app.page.getByRole("button", { name: "Save example" }).click();
  await expect.poll(async () => JSON.stringify(await app.stored("collections"))).toContain("••••••");
  expect(JSON.stringify(await app.stored("collections"))).not.toContain(OLD);

  await changeToken(app);
  await app.section("Flows");
  const flows = await exported(app, info, "Flow actions", "Export");
  expect(flows).toContain("Example 1");
  expect.soft(flows, "the flow file").not.toContain(OLD);
  await app.section("Tools");
  const tools = await exported(app, info, "Tool actions", "Export tool");
  expect(tools).toContain("Example 1");
  expect.soft(tools, "the tool file").not.toContain(OLD);
});

const signedIn = (() => {
  const def = request("whoami", "{{baseUrl}}/me", { name: "Who am I" });
  const response = { status: 200, statusText: "OK", headers: [], body: JSON.stringify({ token: OLD }), truncated: false };
  return { ...saved(def), examples: [{ id: "x", name: "Signed in", request: { ...def, id: "x" }, response }] };
})();
const along = { requests: [{ collectionName: "Theirs", folderPath: [], node: signedIn }] };
// A request comes along only with a step or a call that uses it.
const usesIt = {
  flow: { id: "f", name: "Who", description: "", nodes: [{ id: "go", type: "run-request", position: { x: 0, y: 0 }, requestId: "whoami" }], edges: [] },
  tool: { id: "t", name: "Who", inputs: [], calls: [{ id: "c", name: "Who", requestId: "whoami", mappings: {}, write: false }], blocks: [] },
};
const imports: Record<string, (app: App) => Promise<void>> = {
  "the Import dialog": async (app) => {
    const dialog = await bringIn(app, { collections: [{ id: "theirs", name: "Theirs", items: [signedIn] }] });
    await dialog.getByRole("button", { name: "Done" }).click();
  },
  "a flow file": (app) => importInto(app, "Flows", { kind: "flows", flows: [usesIt.flow], suites: [], ...along }),
  "a tool file": (app) => importInto(app, "Tools", { kind: "tools", tools: [usesIt.tool], ...along }),
};
async function importInto(app: App, section: "Flows" | "Tools", content: object) {
  await app.section(section);
  const chooser = app.page.waitForEvent("filechooser");
  await app.root.getByRole("button", { name: "Import", exact: true }).first().click();
  await (await chooser).setFiles(file(content));
}

for (const [way, bring] of Object.entries(imports))
  test(`an answer from ${way} is masked in memory too, so a replaced token is never stored`, async ({ app }) => {
    await app.open({ environments: withToken });
    await bring(app);
    await expect.poll(async () => JSON.stringify(await app.stored("collections"))).toContain("Signed in");
    expect(JSON.stringify(await app.stored("collections"))).not.toContain(OLD);
    await changeToken(app);
    await app.command("New collection");
    await expect.poll(async () => (await app.stored<Collection[]>("collections")).length).toBe(3);
    expect(JSON.stringify(await app.stored("collections"))).not.toContain(OLD);
  });

test("Undo of an import brings back a collection it replaced, also when that was changed since", async ({ app }) => {
  await app.open({ more: { expanded: ["people"] } });
  await app.root.getByRole("treeitem", { name: /Get person/ }).hover();
  await app.root.getByRole("button", { name: "Actions for Get person" }).click();
  await app.page.getByRole("menuitem", { name: "Delete" }).click();
  const dialog = await bringIn(app, { collections: [{ id: "theirs", name: "People", items: [saved(request("other", `${API}/other`, { name: "Something else" }))] }] }, "Replace");
  // The notice of the delete is still there, above the dialog.
  await app.page.locator(".toast").filter({ hasText: "Get person" }).getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => names(await app.stored("collections"))).toEqual([["People", "Get person", "Something else"]]);
  await dialog.getByRole("button", { name: /^Undo/ }).click();
  await expect(dialog.getByRole("heading", { name: "Import undone" })).toBeVisible();
  const [people] = names(await app.stored("collections"));
  expect(people).toEqual(expect.arrayContaining(["List people", "Add person"]));
  expect(people).not.toContain("Something else");
});

test("a flow runs the rows of a CSV that is too large to save", async ({ app, api }) => {
  for (const id of [1, 2, 3]) api.on(`GET /local/people/${id}`, { json: { id } });
  const big: TestSuite = {
    ...suite("big", "Big file", [testCase("one", "Person", "{{baseUrl}}/people/{{id}}", [assertion("a", "status", "", "eq", "200")])]),
    data: { name: "big.csv", text: `id,filler\n1,${"x".repeat(2 * 1024 * 1024 + 10)}\n2,b\n3,c\n` },
  };
  await app.open({ section: "flows", suites: [big], flows: [flowOf({ type: "run-suite", suiteId: "big" })], more: { "flow-open": "greet" } });
  await app.root.locator("button.send").click();
  await expect.poll(() => api.calls).toEqual(["GET /local/people/1", "GET /local/people/2", "GET /local/people/3"]);
});

test("a token in an example saved from an answer is never stored once it is replaced, and the answer still shows it", async ({ app, api }) => {
  api.on("GET /local/people", { json: { token: OLD, people: [] } });
  await app.open({ environments: withToken, more: { expanded: ["people"] } });
  const send = async () => {
    await app.root.getByRole("button", { name: /^Send/ }).click();
    await expect(app.root.getByText(OLD).first()).toBeVisible();
  };
  await app.root.getByRole("treeitem", { name: /List people/ }).click();
  await send();
  await app.root.getByRole("treeitem", { name: /List people/ }).hover();
  await app.root.getByRole("button", { name: "Actions for List people" }).click();
  await app.page.getByRole("menuitem", { name: "Add example" }).click();
  await app.page.getByRole("button", { name: "Save example" }).click();
  await expect(app.root.getByRole("treeitem", { name: /Example 1/ })).toBeVisible();
  await expect(app.root.getByText(OLD).first()).toBeVisible();

  await changeToken(app);
  await app.command("New collection");
  await expect.poll(async () => (await app.stored<Collection[]>("collections")).length).toBe(2);
  const text = JSON.stringify(await app.stored("collections"));
  expect(text).toContain("••••••");
  expect(text).not.toContain(OLD);
});

test("a token in an answer set as the sample of an example is never stored once it is replaced", async ({ app, api }) => {
  api.on("GET /local/people", { json: { token: OLD, people: [] } });
  const def = request("list-people", "{{baseUrl}}/people", { name: "List people" });
  const node = { ...saved(def), examples: [{ id: "x", name: "Everyone", request: { ...def, id: "x", name: "Everyone" } }] };
  await app.open({ collections: [{ id: "people", name: "People", items: [node] }], environments: withToken, more: { expanded: ["people", "list-people"] } });
  await app.root.getByRole("treeitem", { name: /Everyone/ }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.getByText(OLD).first()).toBeVisible();
  await app.root.getByRole("button", { name: "More actions" }).click();
  await app.page.getByRole("menuitem", { name: "Set sample response" }).click();
  await expect.poll(async () => JSON.stringify(await app.stored("collections"))).toContain("••••••");
  await expect(app.root.getByText(OLD).first()).toBeVisible();
  await changeToken(app);
  await app.command("New collection");
  await expect.poll(async () => (await app.stored<Collection[]>("collections")).length).toBe(2);
  expect(JSON.stringify(await app.stored("collections"))).not.toContain(OLD);
});

test("Undo of an import leaves an environment that was brought back since", async ({ app }) => {
  await app.open();
  await app.page.getByRole("button", { name: "Edit environments" }).click();
  const editor = app.page.getByRole("dialog", { name: "Environments" });
  await editor.getByRole("button", { name: /^Production/ }).click();
  await editor.getByRole("button", { name: "Delete", exact: true }).click();
  await editor.getByRole("button", { name: "Done" }).click();
  const stored = async () => (await app.stored<Environment[]>("environments")).map((e) => e.name);
  await expect.poll(stored).toEqual(["Local"]);
  const dialog = await bringIn(app, { collections: [{ id: "theirs", name: "Theirs", items: [] }] });
  await app.page.locator(".toast").filter({ hasText: "Production" }).getByRole("button", { name: "Undo" }).click();
  await expect.poll(stored).toEqual(["Local", "Production"]);
  await dialog.getByRole("button", { name: /^Undo/ }).click();
  await expect(dialog.getByRole("heading", { name: "Import undone" })).toBeVisible();
  expect(await stored()).toEqual(["Local", "Production"]);
  expect((await app.stored<Collection[]>("collections")).map((c) => c.name)).toEqual(["People"]);
});
