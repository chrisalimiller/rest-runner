// Review 08b (Checks 3 & 4): interruptions (delete, rename, move, close+Undo while running, dialog open, or unsaved)
// and production confirmation questions for batch, suite, flow and tool across tab and page switches.
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { assertion, collections, expect, suite, test, testCase, type App, type Seed } from "../check";

const startNode: FlowNode = { id: "start", type: "start", position: { x: 80, y: 160 } };
const reqStep = (id: string, requestId = "list-people"): FlowNode => ({
  id,
  type: "run-request",
  position: { x: 340, y: 160 },
  requestId,
  retry: { times: 0, delayMs: 0 },
  httpErrorsFail: true,
});

const flowA: Flow = {
  id: "flow-a",
  name: "Flow Alpha",
  description: "Original flow",
  nodes: [startNode, reqStep("s1", "list-people")],
  edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "s1" }],
};
const flowB: Flow = {
  id: "flow-b",
  name: "Flow Beta",
  description: "",
  nodes: [startNode, reqStep("s2", "get-person")],
  edges: [{ id: "e2", source: "start", sourceHandle: "next", target: "s2" }],
};

const suiteA = suite("suite-a", "Suite Alpha", [
  testCase("c1", "Check people", "{{baseUrl}}/people", [assertion("a1", "status", "", "eq", "200")]),
]);
const suiteB = suite("suite-b", "Suite Beta", [
  testCase("c2", "Check person", "{{baseUrl}}/people/1", [assertion("a2", "status", "", "eq", "200")]),
]);

const toolA: Tool = {
  id: "tool-a",
  name: "Tool Alpha",
  description: "Saved tool A",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
  calls: [
    { id: "c1", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false },
    { id: "w1", name: "Add", requestId: "add-person", mappings: {}, write: true },
  ],
  blocks: [
    { id: "b1", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 6, callId: "c1" },
    { id: "b2", type: "action", title: "Add person", fields: [], text: "Adds a person.", row: 1, span: 6, callId: "w1" },
  ],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};
const toolB: Tool = {
  ...toolA,
  id: "tool-b",
  name: "Tool Beta",
  description: "Saved tool B",
};

const projects = [
  { id: "proj-1", name: "Project One" },
  { id: "proj-2", name: "Project Two" },
];

const baseSeed = (over: Seed = {}): Seed => ({
  collections: collections.map((c) => ({ ...c, projectId: "proj-1" })),
  suites: [
    { ...suiteA, projectId: "proj-1" } as typeof suiteA,
    { ...suiteB, projectId: "proj-1" } as typeof suiteB,
  ],
  flows: [
    { ...flowA, projectId: "proj-1" },
    { ...flowB, projectId: "proj-1" },
  ],
  tools: [
    { ...toolA, projectId: "proj-1" },
    { ...toolB, projectId: "proj-1" },
  ],
  ...over,
  more: { projects, expanded: ["proj-1", "proj-2", "people"], ...over.more },
});

const tabs = (app: App) => app.root.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
const activeTab = (app: App) => app.root.getByRole("tablist", { name: "Open tabs" }).getByRole("tab", { selected: true });
const openRow = async (app: App, name: string | RegExp) => {
  await app.showSidebar();
  await app.sidebar.getByRole("treeitem", { name }).locator(".tree-main").first().dblclick();
};
const rowMenu = async (app: App, name: string | RegExp, item: string | RegExp) => {
  await app.showSidebar();
  const row = app.sidebar.getByRole("treeitem", { name }).first();
  await row.locator(".tree-row").first().click({ button: "right" });
  await app.page.getByRole("menuitem", { name: item }).click();
};

// ---- Check 3b: Tab shortcuts must not bypass open modal dialogs ----

test("tab shortcuts (Ctrl+Tab, Ctrl+W) do not switch or close tabs while a modal dialog is open", async ({ app }) => {
  await app.open(baseSeed());
  await openRow(app, "List people");
  await openRow(app, /^Tool Alpha/);
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(tabs(app)).toHaveCount(2);

  // Open the Connect dialog of a block while editing, and edit a field inside it.
  await app.root.locator(".build-block").first().click();
  await app.page.getByRole("button", { name: "More", exact: true }).click();
  const connect = app.page.getByRole("dialog", { name: "Connect fields block" });
  await expect(connect).toBeVisible();
  await connect.getByRole("button", { name: /Fields$/ }).click();
  const path = connect.getByRole("textbox", { name: "Type a path" });
  await path.fill("$.typed.in.connect");

  // Ctrl+Tab and Ctrl+W must be blocked while Connect is open; edits must survive.
  await app.page.keyboard.press("Control+Tab");
  await app.page.keyboard.press("Control+w");
  await expect(connect).toBeVisible();
  await expect(activeTab(app)).toContainText("Tool Alpha");
  await expect(tabs(app)).toHaveCount(2);
  await expect(path).toHaveValue("$.typed.in.connect");
  await app.page.keyboard.press("Escape");

  // Settings modal open: Ctrl+W must not close the active tab behind Settings.
  await app.page.keyboard.press("Control+,");
  const settings = app.page.getByRole("dialog", { name: "Settings" });
  await expect(settings).toBeVisible();
  await app.page.keyboard.press("Control+w");
  await expect(settings).toBeVisible();
  await expect(tabs(app)).toHaveCount(2);
  await app.page.keyboard.press("Escape");

  // Suite Run settings modal open: Ctrl+W must not close the suite tab.
  await openRow(app, /^Suite Alpha/);
  await app.root.getByRole("button", { name: /Run settings/ }).click();
  const suiteModal = app.page.getByRole("dialog", { name: "Run settings and data" });
  await expect(suiteModal).toBeVisible();
  await app.page.keyboard.press("Control+w");
  await expect(suiteModal).toBeVisible();
  await expect(activeTab(app)).toContainText("Suite Alpha");
});

// ---- Check 3a: Interruptions while something runs ----

test("interruptions while running: rename, move, close+Undo keep runs going and delete is blocked for a running editing lookup and Try case", async ({ app, api }) => {
  api.on("GET /local/people", { json: [{ name: "Ada" }], delayMs: 1800 });
  api.on("GET /local/people/7", { json: { name: "Ada" }, delayMs: 1800 });
  await app.open(baseSeed());

  // 1. Lookup of the editing page running: delete must be blocked ("Stop the lookup first").
  await openRow(app, /^Tool Alpha/);
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Stop" })).toBeVisible();
  await app.sidebar.getByRole("treeitem", { name: /^Tool Alpha/ }).first().locator(".tree-row").first().click({ button: "right" });
  await expect(app.page.getByRole("menuitem", { name: "Delete" })).toBeDisabled();
  await app.page.keyboard.press("Escape");
  await app.root.getByRole("button", { name: "Stop" }).click();

  // 2. Suite Try case running: delete must be blocked while Try is in flight.
  await openRow(app, /^Suite Alpha/);
  await app.root.getByRole("button", { name: "Try case", exact: true }).first().click();
  await expect(app.root.getByRole("button", { name: "Running…", exact: true }).first()).toBeVisible();
  await app.sidebar.getByRole("treeitem", { name: /^Suite Alpha/ }).first().locator(".tree-row").first().click({ button: "right" });
  await expect(app.page.getByRole("menuitem", { name: "Delete" })).toBeDisabled();
  await app.page.keyboard.press("Escape");
  await expect(app.root.getByRole("button", { name: "Try case", exact: true }).first()).toBeVisible({ timeout: 10_000 });

  // 3. Flow running: rename, move to Project Two, close tab and reopen -> flow finishes and saves with updated name/project.
  await openRow(app, /^Flow Alpha/);
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Stop" })).toBeVisible();
  await rowMenu(app, /^Flow Alpha/, "Rename");
  const renameFlow = app.sidebar.locator("input.tree-rename");
  await expect(renameFlow).toBeFocused();
  await renameFlow.fill("Flow Alpha Renamed");
  await renameFlow.press("Enter");
  await rowMenu(app, /^Flow Alpha Renamed/, "Move to project…");
  const moveDlg = app.page.getByRole("dialog");
  await moveDlg.getByLabel("Project").selectOption({ label: "Project Two" });
  await moveDlg.getByRole("button", { name: "Move" }).click();
  await app.page.keyboard.press("Control+w");
  await expect(app.page.getByText(/Flow Alpha Renamed goes on running/)).toBeVisible();
  await app.page.keyboard.press("Control+Shift+T");
  await expect(activeTab(app)).toContainText("Flow Alpha Renamed");
  await expect(app.page.getByRole("contentinfo")).toContainText("Nothing running", { timeout: 10_000 });
  const flows = await app.stored<{ id: string; name: string; projectId: string }[]>("flows");
  expect(flows.find((f) => f.id === "flow-a")).toMatchObject({ name: "Flow Alpha Renamed", projectId: "proj-2" });
});

// ---- Check 3c: Interruptions while an edit is unsaved (nothing typed lost or leaked) ----

test("unsaved edits across request, suite, flow and tool survive rename, move to another project, and delete+Undo without leaking", async ({ app }) => {
  await app.open(baseSeed());

  // 1. Request: type unsaved URL edit, rename in sidebar, move collection to Project Two, close tab + Undo, delete + Undo.
  await openRow(app, "List people");
  await openRow(app, "Get person");
  await tabs(app).filter({ hasText: "List people" }).click();
  const url = app.root.getByRole("textbox", { name: "URL" });
  await url.fill("{{baseUrl}}/people?unsaved=1");
  await rowMenu(app, "List people", "Rename");
  const renameReq = app.sidebar.locator("input.tree-rename");
  await expect(renameReq).toBeFocused();
  await renameReq.fill("List folks");
  await renameReq.press("Enter");
  await expect(url).toHaveValue("{{baseUrl}}/people?unsaved=1");
  await rowMenu(app, "Project One, project", "Move the collection to project…");
  await app.page.getByRole("dialog").getByLabel("Project").selectOption({ label: "Project Two" });
  await app.page.getByRole("dialog").getByRole("button", { name: "Move" }).click();
  await expect(url).toHaveValue("{{baseUrl}}/people?unsaved=1");
  await app.page.keyboard.press("Control+w");
  await app.page.getByRole("button", { name: "Undo", exact: true }).last().click();
  await expect(url).toHaveValue("{{baseUrl}}/people?unsaved=1");
  // Neighboring request tab was untouched.
  await tabs(app).filter({ hasText: "Get person" }).click();
  await expect(url).toHaveValue("{{baseUrl}}/people/{{id}}");

  // 2. Tool: edit the draft, rename in sidebar, move to Project Two, delete + Undo -> draft preserved and Tool Beta untouched.
  await openRow(app, /^Tool Alpha/);
  await openRow(app, /^Tool Beta/);
  await tabs(app).filter({ hasText: "Tool Alpha" }).click();
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Settings", exact: true }).click();
  await app.page.getByRole("dialog").getByLabel("Description").fill("Draft for Alpha only");
  await app.page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
  await rowMenu(app, /^Tool Alpha/, "Rename");
  const renameTool = app.sidebar.locator("input.tree-rename");
  await expect(renameTool).toBeFocused();
  await renameTool.fill("Tool Alpha Renamed");
  await renameTool.press("Enter");
  await rowMenu(app, /^Tool Alpha Renamed/, "Move to project…");
  await app.page.getByRole("dialog").getByLabel("Project").selectOption({ label: "Project Two" });
  await app.page.getByRole("dialog").getByRole("button", { name: "Move" }).click();
  await rowMenu(app, /^Tool Alpha Renamed/, "Delete");
  await app.page.getByRole("button", { name: "Undo", exact: true }).last().click();
  await tabs(app).filter({ hasText: "Tool Alpha Renamed" }).click();
  await app.root.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(app.page.getByRole("dialog").getByLabel("Description")).toHaveValue("Draft for Alpha only");
  await app.page.keyboard.press("Escape");
  // Tool Beta must still have its own saved description.
  await tabs(app).filter({ hasText: "Tool Beta" }).click();
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(app.page.getByRole("dialog").getByLabel("Description")).toHaveValue("Saved tool B");
  await app.page.keyboard.press("Escape");

  // 3. Suite & Flow: edit description, move to Project Two, delete + Undo -> edits preserved and sibling untouched.
  await openRow(app, /^Suite Alpha/);
  await app.root.getByRole("textbox", { name: "Suite description" }).fill("Alpha suite note");
  await rowMenu(app, /^Suite Alpha/, "Move to project…");
  await app.page.getByRole("dialog").getByLabel("Project").selectOption({ label: "Project Two" });
  await app.page.getByRole("dialog").getByRole("button", { name: "Move" }).click();
  await rowMenu(app, /^Suite Alpha/, "Delete");
  await app.page.getByRole("button", { name: "Undo", exact: true }).last().click();
  await expect(app.root.getByRole("textbox", { name: "Suite description" })).toHaveValue("Alpha suite note");

  await openRow(app, /^Flow Alpha/);
  await app.root.getByRole("textbox", { name: "Description" }).fill("Alpha flow note");
  await rowMenu(app, /^Flow Alpha/, "Move to project…");
  await app.page.getByRole("dialog").getByLabel("Project").selectOption({ label: "Project Two" });
  await app.page.getByRole("dialog").getByRole("button", { name: "Move" }).click();
  await rowMenu(app, /^Flow Alpha/, "Delete");
  await app.page.getByRole("button", { name: "Undo", exact: true }).last().click();
  await expect(app.root.getByRole("textbox", { name: "Description" })).toHaveValue("Alpha flow note");
});

// ---- Check 4: Production questions of batch, suite, flow and tool across tab/page switches ----

test("Batch production question names the request, drops on Runs/tab switch, rejects double-click, and sends once", async ({ app, api }) => {
  api.on("GET /production/people/1", { json: { id: 1 } });
  api.on("GET /production/people/2", { json: { id: 2 } });
  await app.open(baseSeed({ environment: "production" }));
  await openRow(app, "List people");
  await openRow(app, "Get person");
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({
    name: "people.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("id\n1\n2"),
  });
  await app.root.getByRole("button", { name: "Run 2 requests" }).click();
  const dlg = app.page.getByRole("dialog", { name: /Run 2 requests.*Get person.*Production/ });
  await expect(dlg).toBeVisible();

  // Switch to Runs (Ctrl+2): Batch's production modal must NOT remain mounted or block Settings/Escape on Runs.
  await app.page.keyboard.press("Control+2");
  await expect(app.root.getByRole("toolbar", { name: "Filter runs" })).toBeVisible();
  expect(await app.page.locator('[aria-modal="true"]').count()).toBe(0);
  await app.page.keyboard.press("Control+,");
  await expect(app.page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await app.page.keyboard.press("Escape");
  expect(api.calls).toEqual([]);

  // Back to Library, open question again, switch tab via Quick Open -> nothing sent, never confirms another tab.
  await app.page.keyboard.press("Control+1");
  await app.root.getByRole("button", { name: "Run 2 requests" }).click();
  await expect(dlg).toBeVisible();
  await app.page.keyboard.press("Control+k");
  await app.page.getByRole("combobox", { name: "Search" }).fill("List people");
  await app.page.getByRole("option", { name: /List people/ }).first().click();
  await expect(activeTab(app)).toContainText("List people");
  await expect(dlg).toHaveCount(0);
  expect(api.calls).toEqual([]);

  // Return to Get person, trigger again, reject detail=2 click, then confirm once -> sends each row once.
  await tabs(app).filter({ hasText: "Get person" }).click();
  await app.root.getByRole("button", { name: "Run 2 requests" }).click();
  await expect(dlg).toBeVisible();
  const yes = dlg.getByRole("button", { name: "Run 2 requests on Production" });
  await yes.dispatchEvent("click", { detail: 2 });
  await expect(dlg).toBeVisible();
  expect(api.calls).toEqual([]);
  await yes.click();
  await expect.poll(() => api.calls.length).toBe(2);
  expect(api.calls.sort()).toEqual(["GET /production/people/1", "GET /production/people/2"]);
});

test("Suite, Flow and Tool production questions drop on tab switch, reject double-click, and never send twice", async ({ app, api }) => {
  api.on("GET /production/people", { json: [] });
  api.on("GET /production/people/7", { json: { name: "Ada" } });
  api.on("POST /production/people", { status: 201, json: { id: 9 } });
  await app.open(baseSeed({ environment: "production" }));

  // 1. Suite Run + Try case
  await openRow(app, /^Suite Beta/);
  await openRow(app, /^Suite Alpha/);
  await app.root.getByRole("button", { name: /Run suite on Production/ }).click();
  const suiteDlg = app.page.getByRole("dialog", { name: /Run suite.*Suite Alpha.*Production/ });
  await expect(suiteDlg).toBeVisible();
  await app.page.keyboard.press("Control+k");
  await app.page.getByRole("combobox", { name: "Search" }).fill("Suite Beta");
  await app.page.getByRole("option", { name: /Suite Beta/ }).first().click();
  await expect(suiteDlg).toHaveCount(0);
  expect(api.calls).toEqual([]);
  await tabs(app).filter({ hasText: "Suite Alpha" }).click();
  await app.root.getByRole("button", { name: /Run suite on Production/ }).click();
  await expect(suiteDlg).toBeVisible();
  const suiteYes = suiteDlg.getByRole("button", { name: "Run suite on Production" });
  await suiteYes.dispatchEvent("click", { detail: 2 });
  await expect(suiteDlg).toBeVisible();
  expect(api.calls).toEqual([]);
  await suiteYes.click();
  await expect.poll(() => api.calls).toEqual(["GET /production/people"]);

  // 2. Flow Run
  api.calls.length = 0;
  await openRow(app, /^Flow Beta/);
  await openRow(app, /^Flow Alpha/);
  await app.root.getByRole("button", { name: /Run on Production/ }).click();
  const flowDlg = app.page.getByRole("dialog", { name: /Run flow.*Flow Alpha.*Production/ });
  await expect(flowDlg).toBeVisible();
  await app.page.keyboard.press("Control+k");
  await app.page.getByRole("combobox", { name: "Search" }).fill("Flow Beta");
  await app.page.getByRole("option", { name: /Flow Beta/ }).first().click();
  await expect(flowDlg).toHaveCount(0);
  expect(api.calls).toEqual([]);
  await tabs(app).filter({ hasText: "Flow Alpha" }).click();
  await app.root.getByRole("button", { name: /Run on Production/ }).click();
  await expect(flowDlg).toBeVisible();
  const flowYes = flowDlg.getByRole("button", { name: "Run flow on Production" });
  await flowYes.dispatchEvent("click", { detail: 2 });
  await expect(flowDlg).toBeVisible();
  expect(api.calls).toEqual([]);
  await flowYes.click();
  await expect.poll(() => api.calls).toEqual(["GET /production/people"]);

  // 3. Lookup of the editing page + Tool Action (ConfirmActionDialog)
  api.calls.length = 0;
  await openRow(app, /^Tool Beta/);
  await openRow(app, /^Tool Alpha/);
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Look up on Production" }).click();
  const sampleDlg = app.page.getByRole("dialog", { name: /Look up.*Tool Alpha.*Production/ });
  await expect(sampleDlg).toBeVisible();
  await app.page.keyboard.press("Control+k");
  await app.page.getByRole("combobox", { name: "Search" }).fill("Tool Beta");
  await app.page.getByRole("option", { name: /Tool Beta/ }).first().click();
  await expect(sampleDlg).toHaveCount(0);
  expect(api.calls).toEqual([]);

  // Tool Action confirm: switch tab drops it, double-click (detail: 2) rejected, single click sends once.
  await tabs(app).filter({ hasText: "Tool Alpha" }).click();
  // Actions do not run while editing.
  await app.root.getByRole("button", { name: "Save and finish" }).click();
  await app.root.getByRole("button", { name: "Add person", exact: true }).click();
  const actDlg = app.page.getByRole("dialog", { name: "Confirm action" });
  await expect(actDlg).toBeVisible();
  await app.page.keyboard.press("Control+k");
  await app.page.getByRole("combobox", { name: "Search" }).fill("Tool Beta");
  await app.page.getByRole("option", { name: /Tool Beta/ }).first().click();
  await expect(actDlg).toHaveCount(0);
  expect(api.calls).toEqual([]);
  await tabs(app).filter({ hasText: "Tool Alpha" }).click();
  await app.root.getByRole("button", { name: "Add person", exact: true }).click();
  await expect(actDlg).toBeVisible();
  const actYes = actDlg.getByRole("button", { name: "Add person on Production" });
  await actYes.dispatchEvent("click", { detail: 2 });
  await expect(actDlg).toBeVisible();
  expect(api.calls).toEqual([]);
  await actYes.click();
  await expect.poll(() => api.calls).toEqual(["POST /production/people"]);
});
