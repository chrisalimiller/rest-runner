import type { Collection } from "../../src/lib/collections";
import type { Flow } from "../../src/lib/flows/types";
import { assertion, expect, request, saved, suite, test, testCase, type App } from "../check";

const waitAnimations = (app: App) =>
  app.page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));

const mockupCollections = (): Collection[] => [
  {
    id: "echo-api",
    name: "Sample: Echo API",
    items: [
      saved(request("echo-get", "{{baseUrl}}/echo/get?name={{name}}", { name: "Echo a GET", method: "GET" })),
      saved(request("echo-post", "{{baseUrl}}/echo/post", { name: "Echo a POST", method: "POST", bodyMode: "json", body: '{"city":"London"}' })),
      saved(request("missing-page", "{{baseUrl}}/echo/status/404", { name: "Ask for a missing page", method: "GET" })),
    ],
  },
];

const mockupSuites = () => [
  suite("echo-checks", "Echo checks", [
    testCase("c1", "Status 200", "{{baseUrl}}/echo/get", [assertion("a1", "status", "", "eq", "200")]),
  ]),
];

const emptyFlow = (id = "create-read", name = "Create, then read back"): Flow => ({
  id,
  name,
  description: "",
  nodes: [{ id: "start", type: "start", position: { x: 80, y: 160 } }],
  edges: [],
});

const mockupBuiltFlow = (): Flow => ({
  id: "create-read",
  name: "Create, then read back",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    {
      id: "s1",
      type: "run-request",
      position: { x: 340, y: 160 },
      requestId: "echo-post",
      retry: { times: 0, delayMs: 0 },
      httpErrorsFail: true,
      keeps: [{ id: "k1", path: "$.json.city", name: "name" }],
    },
    {
      id: "s2",
      type: "run-request",
      position: { x: 640, y: 160 },
      requestId: "echo-get",
      retry: { times: 3, delayMs: 5000 },
      httpErrorsFail: true,
      takes: [{ name: "name", value: "{{name}}" }],
      assertions: [assertion("chk1", "json", "args.name", "eq", "{{name}}")],
    },
  ],
  edges: [
    { id: "e1", source: "start", sourceHandle: "next", target: "s1" },
    { id: "e2", source: "s1", sourceHandle: "passed", target: "s2" },
  ],
});

const ifTwoSidesFlow = (): Flow => ({
  id: "if-flow",
  name: "Check status then branch",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "r1", type: "run-request", position: { x: 340, y: 160 }, requestId: "echo-post", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    { id: "if1", type: "if", position: { x: 600, y: 160 }, condition: { source: "status", property: "", op: "eq", expected: "200" } },
    { id: "yes", type: "run-request", position: { x: 880, y: 80 }, requestId: "echo-get", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    { id: "no", type: "wait", position: { x: 880, y: 260 }, ms: 2000 },
    { id: "after", type: "set-var", position: { x: 1160, y: 160 }, name: "done", value: "yes" },
  ],
  edges: [
    { id: "e1", source: "start", sourceHandle: "next", target: "r1" },
    { id: "e2", source: "r1", sourceHandle: "passed", target: "if1" },
    { id: "e3", source: "if1", sourceHandle: "true", target: "yes" },
    { id: "e4", source: "if1", sourceHandle: "false", target: "no" },
    { id: "e5", source: "yes", sourceHandle: "passed", target: "after" },
    { id: "e6", source: "no", sourceHandle: "next", target: "after" },
  ],
});

const loopFlow = (): Flow => ({
  id: "loop-flow",
  name: "Check each city",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "lp", type: "loop", position: { x: 340, y: 160 }, data: { name: "cities.csv", text: "name\nLondon\nBristol" } },
    { id: "chk", type: "if", position: { x: 620, y: 160 }, condition: { source: "variable", property: "name", op: "neq", expected: "" } },
    { id: "req", type: "run-request", position: { x: 900, y: 100 }, requestId: "echo-get", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    { id: "done", type: "wait", position: { x: 620, y: 340 }, ms: 1000 },
  ],
  edges: [
    { id: "e1", source: "start", sourceHandle: "next", target: "lp" },
    { id: "e2", source: "lp", sourceHandle: "row", target: "chk" },
    { id: "e3", source: "chk", sourceHandle: "true", target: "req" },
    { id: "e4", source: "req", sourceHandle: "passed", target: "lp" },
    { id: "e5", source: "lp", sourceHandle: "done", target: "done" },
  ],
});

const crossingFlow = (): Flow => ({
  id: "crossing-flow",
  name: "Crossing paths",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "x", type: "run-request", position: { x: 340, y: 160 }, requestId: "echo-post", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    { id: "if1", type: "if", position: { x: 600, y: 100 }, condition: { source: "last-result", property: "", op: "eq", expected: "passed" } },
    { id: "a", type: "wait", position: { x: 880, y: 100 }, ms: 1000 },
    { id: "c", type: "wait", position: { x: 1140, y: 180 }, ms: 500 },
    { id: "orphan", type: "wait", position: { x: 340, y: 380 }, ms: 2000, label: "Unused wait" },
  ],
  edges: [
    { id: "e1", source: "start", sourceHandle: "next", target: "x" },
    { id: "e2", source: "x", sourceHandle: "passed", target: "if1" },
    { id: "e3", source: "x", sourceHandle: "failed", target: "a" },
    { id: "e4", source: "if1", sourceHandle: "true", target: "a" },
    { id: "e5", source: "if1", sourceHandle: "false", target: "c" },
    { id: "e6", source: "a", sourceHandle: "next", target: "c" },
  ],
});

const failedRunFlow = (): Flow => ({
  id: "failed-flow",
  name: "Handle missing page",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "miss", type: "run-request", position: { x: 340, y: 160 }, requestId: "missing-page", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    { id: "fallback", type: "wait", position: { x: 620, y: 260 }, ms: 500 },
  ],
  edges: [
    { id: "e1", source: "start", sourceHandle: "next", target: "miss" },
    { id: "e2", source: "miss", sourceHandle: "passed", target: "fallback" },
  ],
});

async function switchMode(app: App, mode: "Steps" | "Map") {
  await app.root.getByRole("radiogroup", { name: "Flow view" }).getByRole("radio", { name: mode }).click();
}

test("builds the mockup flow by typing only, switches to Map, verifies wires, and runs it", async ({ app, api }) => {
  api.on("POST /local/echo/post", { json: { json: { city: "London" } } });
  api.on("GET /local/echo/get", { json: { args: { name: "London" } } });

  await app.open({
    section: "flows",
    collections: mockupCollections(),
    suites: mockupSuites(),
    flows: [emptyFlow()],
    more: { "flow-open": "create-read", "flow-views": {} },
  });

  // Editable flow opens on Steps.
  const viewSwitch = app.root.getByRole("radiogroup", { name: "Flow view" });
  await expect(viewSwitch.getByRole("radio", { name: "Steps" })).toHaveAttribute("aria-checked", "true");

  // 1. Type "Echo a POST" and press Enter -> adds Step 1.
  const composer = app.root.getByRole("combobox", { name: "What happens next?" });
  await composer.focus();
  await app.page.keyboard.type("Echo a POST");
  await expect(app.root.getByRole("option", { name: /Echo a POST/ })).toBeVisible();
  await app.page.keyboard.press("Enter");
  const step1 = app.root.locator('[data-step-number="1"]');
  await expect(step1).toContainText("Echo a POST");
  await expect(step1).toBeFocused();

  // 2. Add Keep json.city as {{name}} on Step 1 via keyboard.
  await app.root.getByRole("button", { name: "+ Keep" }).focus();
  await app.page.keyboard.press("Enter");
  const pathInput = app.root.getByRole("textbox", { name: "JSON path" });
  await expect(pathInput).toBeFocused();
  await app.page.keyboard.type("json.city");
  await app.page.keyboard.press("Tab");
  await app.page.keyboard.type("name");
  await app.page.keyboard.press("Enter");
  await expect(step1).toContainText("Keep");
  await expect(step1).toContainText("json.city");
  await expect(step1).toContainText("{{name}}");

  // 3. Type "Echo a GET" in composer -> pre-fills takes name={{name}} -> Enter adds Step 2.
  await composer.focus();
  await app.page.keyboard.type("Echo a GET");
  const getOption = app.root.getByRole("option", { name: /Echo a GET/ });
  await expect(getOption).toContainText("name = {{name}}");
  await app.page.keyboard.press("Enter");
  const step2 = app.root.locator('[data-step-number="2"]');
  await expect(step2).toContainText("Echo a GET");
  await expect(step2).toContainText("with name set to");
  await expect(step2).toContainText("{{name}}");

  // 4. Add Check args.name equals {{name}} on Step 2 via keyboard.
  await app.root.getByRole("button", { name: "+ Check" }).focus();
  await app.page.keyboard.press("Enter");
  const checkPath = app.root.getByRole("textbox", { name: "JSON path" });
  await expect(checkPath).toBeFocused();
  await app.page.keyboard.type("args.name");
  await app.page.keyboard.press("Tab");
  await app.page.keyboard.press("Tab");
  await app.page.keyboard.type("{{name}}");
  await app.page.keyboard.press("Enter");
  await expect(step2).toContainText("Check");
  await expect(step2).toContainText("args.name");

  // 5. Add Retry (5 s, 3 times) on Step 2 via keyboard.
  await app.root.getByRole("button", { name: "+ Retry" }).focus();
  await app.page.keyboard.press("Enter");
  await expect(app.root.getByRole("textbox", { name: "Wait before retry" })).toBeFocused();
  await app.page.keyboard.press("Enter");
  await expect(step2).toContainText("If it fails, wait");
  await expect(step2).toContainText("5 s");
  await expect(step2).toContainText("3 times");

  // 6. Switch to Map and verify the nodes and wires.
  await switchMode(app, "Map");
  await expect(app.root.locator(".react-flow__node")).toHaveCount(3);
  await expect(app.root.locator(".react-flow__edge")).toHaveCount(2);

  // 7. Run the flow and verify the exact HTTP calls.
  await app.root.locator(".flow-head").getByRole("button", { name: /^Run/ }).click();
  await expect.poll(() => api.calls).toEqual(["POST /local/echo/post", "GET /local/echo/get?name=London"]);
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();

  // 8. Switch back to Steps: results, kept value, checks, and right detail panel all match.
  await switchMode(app, "Steps");
  await expect(app.root.locator('[data-step-number="1"]')).toContainText('was "London" in the last run');
  await app.root.locator('[data-step-number="2"]').click();
  const detail = app.root.getByRole("complementary", { name: "Step details" });
  await expect(detail).toContainText("Step 2, last run");
  await expect(detail).toContainText("London");
  await expect(detail).toContainText("from step 1");
  await expect(detail).toContainText("GET /local/echo/get?name=London");
  await expect(detail).toContainText('"name": "London"');
});

test("crossing flow opens on Map and Steps shows read-only outline with reason, jump links and Not connected", async ({ app }) => {
  await app.open({
    section: "flows",
    collections: mockupCollections(),
    flows: [crossingFlow()],
    more: { "flow-open": "crossing-flow", "flow-views": {} },
  });

  // Opens on Map automatically because it is crossing.
  const viewSwitch = app.root.getByRole("radiogroup", { name: "Flow view" });
  await expect(viewSwitch.getByRole("radio", { name: "Map" })).toHaveAttribute("aria-checked", "true");
  await expect(app.root.locator(".react-flow__node")).toHaveCount(6);

  // Switch to Steps -> read-only outline with reason on top, clickable jump link, and Not connected at the end.
  await switchMode(app, "Steps");
  await expect(app.root.getByText("Read-only outline")).toBeVisible();
  await expect(app.root.getByText(/Two paths cross/)).toBeVisible();
  const refBtn = app.root.getByRole("button", { name: /^Continues at step \d+/ }).first();
  await expect(refBtn).toBeVisible();
  await refBtn.click();
  await expect(app.root.getByRole("region", { name: "Not connected" })).toBeVisible();
  await expect(app.root.getByRole("region", { name: "Not connected" })).toContainText("Wait 2 s");
});

test("Undo from Steps shows on Map, dropped notice appears, and nothing typed is lost on tab change", async ({ app }) => {
  await app.open({
    section: "flows",
    collections: mockupCollections(),
    flows: [ifTwoSidesFlow()],
    more: { "flow-open": "if-flow", "flow-views": {} },
  });

  // Delete the If block (step 2) which owns nested steps -> notice says what was dropped.
  const ifRow = app.root.locator('[data-step-number="2"]');
  await ifRow.focus();
  await app.page.keyboard.press("Delete");
  await expect(app.page.locator(".toast")).toContainText(/Removed \d+ nested steps/);

  // Undo from Steps -> switch to Map -> If and its children are back.
  await app.root.getByRole("button", { name: "Undo" }).click();
  await switchMode(app, "Map");
  await expect(app.root.locator(".react-flow__node")).toHaveCount(6);

  // Switch back to Steps, type in composer AND open a half-finished invalid inline edit.
  await switchMode(app, "Steps");
  const composer = app.root.getByRole("combobox", { name: "What happens next?" });
  await composer.fill("Wait 9 s");

  // Open inline editor on the Set variable step (step 5) and clear its name (invalid -> flow does not lose it).
  await app.root.locator('[data-step-number="5"]').getByRole("button", { name: "done" }).click();
  const varInput = app.root.getByRole("textbox", { name: "Variable name" });
  await varInput.fill("");
  await expect(app.root.getByText("Enter a variable name.")).toBeVisible();

  // Switch to a request tab so FlowPane unmounts, then switch back to the flow tab.
  await app.openItem("Echo a GET");
  await expect(app.root.locator(".requests-main")).toBeVisible();
  await app.openItem("Check status then branch");

  // Both typed drafts survived the tab switch!
  await expect(app.root.getByRole("combobox", { name: "What happens next?" })).toHaveValue("Wait 9 s");
  await expect(app.root.getByRole("textbox", { name: "Variable name" })).toHaveValue("");
  await expect(app.root.getByText("Enter a variable name.")).toBeVisible();
});

test("keyboard-only add, edit, move, delete, wrap, view switch, and screen-reader semantics", async ({ app }) => {
  await app.open({
    section: "flows",
    collections: mockupCollections(),
    flows: [emptyFlow("kb-flow", "Keyboard flow")],
    more: { "flow-open": "kb-flow", "flow-views": {} },
  });

  // Add Wait 1 s and Wait 2 s by keyboard.
  const composer = app.root.getByRole("combobox", { name: "What happens next?" });
  await composer.focus();
  await app.page.keyboard.type("wait 1 s");
  await app.page.keyboard.press("Enter");
  await expect(app.root.locator('[data-step-number="1"]')).toBeFocused();
  await expect(app.root.locator('[data-step-number="1"]')).toContainText("Wait 1 s");

  await composer.focus();
  await app.page.keyboard.type("wait 2 s");
  await app.page.keyboard.press("Enter");
  const row2 = app.root.locator('[data-step-number="2"]');
  await expect(row2).toBeFocused();
  await expect(row2).toContainText("Wait 2 s");

  // Screen-reader heading level check.
  await expect(row2.getByRole("heading", { level: 2 })).toBeVisible();

  // Move step 2 up with Alt+ArrowUp -> focus stays on the moved step (now step 1).
  await app.page.keyboard.press("Alt+ArrowUp");
  await expect(app.root.locator('[data-step-number="1"]')).toContainText("Wait 2 s");
  await expect(app.root.locator('[data-step-number="1"]')).toBeFocused();

  // Edit step 1 duration with an invalid draft first, then valid "3 s".
  await app.root.locator('[data-step-number="1"]').getByRole("button", { name: "2 s" }).focus();
  await app.page.keyboard.press("Enter");
  const durInput = app.root.getByRole("textbox", { name: /Duration/ });
  await expect(durInput).toBeFocused();
  await durInput.fill("abc");
  await expect(durInput).toHaveAttribute("aria-invalid", "true");
  await expect(app.root.getByText(/valid duration/i)).toBeVisible();
  await durInput.fill("3 s");
  await app.page.keyboard.press("Enter");
  await expect(app.root.locator('[data-step-number="1"]')).toContainText("Wait 3 s");
  await expect(app.root.locator('[data-step-number="1"]')).toBeFocused();

  // Wrap step 1 in If from its menu -> nested heading level is 3.
  await app.root.getByRole("button", { name: "Step 1 actions" }).focus();
  await app.page.keyboard.press("Enter");
  await app.page.getByRole("menuitem", { name: "Wrap in If" }).focus();
  await app.page.keyboard.press("Enter");
  await expect(app.root.locator('[data-step-number="1"]')).toContainText("If");
  await expect(app.root.locator('[data-step-number="1"]')).toBeFocused();
  await expect(app.root.locator('[data-step-number="2"]').getByRole("heading", { level: 3 })).toBeVisible();

  // Delete step 1 (the If) with Delete -> focus moves sensibly to remaining Wait 1 s.
  await app.page.keyboard.press("Delete");
  await expect(app.root.locator('[data-step-number="1"]')).toContainText("Wait 1 s");
  await expect(app.root.locator('[data-step-number="1"]')).toBeFocused();

  // Change view Steps -> Map -> Steps by keyboard ArrowRight / ArrowLeft.
  const stepsRadio = app.root.getByRole("radiogroup", { name: "Flow view" }).getByRole("radio", { name: "Steps" });
  const mapRadio = app.root.getByRole("radiogroup", { name: "Flow view" }).getByRole("radio", { name: "Map" });
  await stepsRadio.focus();
  await app.page.keyboard.press("ArrowRight");
  await expect(mapRadio).toHaveAttribute("aria-checked", "true");
  await expect(mapRadio).toBeFocused();
  await expect(app.root.locator(".react-flow__node")).toHaveCount(2);
  await app.page.keyboard.press("ArrowLeft");
  await expect(stepsRadio).toHaveAttribute("aria-checked", "true");
  await expect(stepsRadio).toBeFocused();
});

test("Send just this step reports missing values, sends with last run values, and asks on production", async ({ app, api }) => {
  api.on("POST /local/echo/post", { json: { json: { city: "London" } } });
  api.on("GET /local/echo/get", { json: { args: { name: "London" } } });
  api.on("GET /production/echo/get", { json: { args: { name: "London" } } });

  await app.open({
    section: "flows",
    collections: mockupCollections(),
    flows: [mockupBuiltFlow()],
    more: { "flow-open": "create-read", "flow-views": {} },
  });

  // Before running: Step 2 lacks {{name}} -> refuses and names {{name}}, sends nothing.
  await app.root.locator('[data-step-number="2"]').click();
  const detail = app.root.getByRole("complementary", { name: "Step details" });
  await detail.getByRole("button", { name: "Send just this step" }).click();
  await expect(detail).toContainText("{{name}}");
  expect(api.calls).toEqual([]);

  // Run the whole flow once -> then "Send just this step" uses London from the last run.
  await app.root.locator(".flow-head").getByRole("button", { name: /^Run/ }).click();
  await expect.poll(() => api.calls).toEqual(["POST /local/echo/post", "GET /local/echo/get?name=London"]);
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();

  await app.root.locator('[data-step-number="2"]').click();
  await detail.getByRole("button", { name: "Send just this step" }).click();
  await expect.poll(() => api.calls.length).toBe(3);
  expect(api.calls[2]).toBe("GET /local/echo/get?name=London");
  await expect(detail).toContainText("Step 2, just sent");

  // Switch to Production environment -> "Send just this step" asks first, and Cancel sends nothing.
  await app.page.locator(".topbar .env-picker-btn").click();
  await app.page.getByRole("option", { name: /Production/ }).click();
  await detail.getByRole("button", { name: "Send just this step" }).click();
  const dialog = app.page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Production");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(api.calls.length).toBe(3);
});

test("while running, shows which step is going and disables editing", async ({ app, api }) => {
  api.on("POST /local/echo/post", { json: { json: { city: "London" } }, delayMs: 600 });
  api.on("GET /local/echo/get", { json: { args: { name: "London" } } });

  await app.open({
    section: "flows",
    collections: mockupCollections(),
    flows: [mockupBuiltFlow()],
    more: { "flow-open": "create-read", "flow-views": {} },
  });

  await app.root.locator(".flow-head").getByRole("button", { name: /^Run/ }).click();
  const step1 = app.root.locator('[data-step-number="1"]');
  await expect(step1).toHaveAttribute("aria-current", "step");
  await expect(step1).toContainText("Running");
  await expect(app.root.getByRole("combobox", { name: "What happens next?" })).toBeDisabled();
  await expect(step1.getByRole("button", { name: /Echo a POST/ })).toBeDisabled();
  await expect(app.root.locator(".flow-head").getByRole("button", { name: /^Run/ })).toBeVisible();
});

test("900x600 dark theme with long names has no horizontal overflow", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  const longName = "VeryLongCustomerAccountVerificationAndEnrichmentEndpointNameWithoutSpaces";
  const longVar = "primaryRegionalCustomerAccountVerificationTokenIdentifier";
  const cols: Collection[] = [
    {
      id: "long-col",
      name: "Long",
      items: [saved(request("long-req", `{{baseUrl}}/v1/{{${longVar}}}`, { name: longName, method: "POST" }))],
    },
  ];
  const flow: Flow = {
    id: "long-flow",
    name: "Long names flow",
    description: "",
    nodes: [
      { id: "start", type: "start", position: { x: 80, y: 160 } },
      {
        id: "s1",
        type: "run-request",
        position: { x: 340, y: 160 },
        requestId: "long-req",
        retry: { times: 0, delayMs: 0 },
        httpErrorsFail: true,
        keeps: [{ id: "k1", path: "$.data.organization.office.primaryTokenIdentifier", name: longVar }],
        takes: [{ name: longVar, value: `{{${longVar}}}` }],
      },
    ],
    edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "s1" }],
  };

  await app.open({ section: "flows", theme: "dark", collections: cols, flows: [flow], more: { "flow-open": "long-flow", "flow-views": {} } });
  await app.root.locator('[data-step-number="1"]').click();
  const stepsPane = app.root.locator(".steps-view");
  const detailPane = app.root.getByRole("complementary", { name: "Step details" });
  expect(await stepsPane.evaluate((el) => el.scrollWidth <= el.clientWidth + 2)).toBe(true);
  expect(await detailPane.evaluate((el) => el.scrollWidth <= el.clientWidth + 2)).toBe(true);
});

test("a parallel step shows its branches and its Join, and a branch can be added", async ({ app }) => {
  const flow: Flow = {
    id: "par-flow",
    name: "Two at once",
    description: "",
    nodes: [
      { id: "start", type: "start", position: { x: 80, y: 160 } },
      { id: "p", type: "parallel", position: { x: 340, y: 160 } },
      { id: "w1", type: "wait", position: { x: 620, y: 80 }, ms: 1000 },
      { id: "w2", type: "wait", position: { x: 620, y: 260 }, ms: 2000 },
      { id: "j", type: "join", position: { x: 900, y: 160 } },
    ],
    edges: [
      { id: "e1", source: "start", sourceHandle: "next", target: "p" },
      { id: "e2", source: "p", sourceHandle: "branches", target: "w1" },
      { id: "e3", source: "p", sourceHandle: "branches", target: "w2" },
      { id: "e4", source: "w1", sourceHandle: "next", target: "j" },
      { id: "e5", source: "w2", sourceHandle: "next", target: "j" },
    ],
  };
  await app.open({ section: "flows", collections: mockupCollections(), flows: [flow], more: { "flow-open": "par-flow", "flow-views": {} } });
  await expect(app.root.getByRole("region", { name: "Branch 1" })).toContainText("Wait 1 s");
  await expect(app.root.getByRole("region", { name: "Branch 2" })).toContainText("Wait 2 s");
  await expect(app.root.getByRole("group", { name: /Wait for all branches to finish/ })).toBeVisible();
  await app.root.getByRole("button", { name: "+ Add branch" }).focus();
  await app.page.keyboard.press("Enter");
  await expect(app.root.getByRole("region", { name: "Branch 3" })).toBeVisible();
  await switchMode(app, "Map");
  await expect(app.root.locator(".react-flow__node")).toHaveCount(6);
});

test("focus stays in sight after a delete from the menu, an Undo and a cancelled add", async ({ app }) => {
  await app.open({ section: "flows", collections: mockupCollections(), flows: [ifTwoSidesFlow()], more: { "flow-open": "if-flow", "flow-views": {} } });
  const somewhere = () => app.page.evaluate(() => document.activeElement !== document.body);

  // Delete from the menu of the last step, by keyboard.
  await app.root.getByRole("button", { name: "Step 5 actions" }).focus();
  await app.page.keyboard.press("Enter");
  await app.page.getByRole("menuitem", { name: "Delete step" }).focus();
  await app.page.keyboard.press("Enter");
  await expect(app.root.locator('[data-step-number="5"]')).toHaveCount(0);
  await expect.poll(somewhere).toBe(true);

  // Add a step, then undo it while its row has focus.
  const composer = app.root.locator(".steps-bottom-composer input");
  await composer.focus();
  await app.page.keyboard.type("wait 3 s");
  await app.page.keyboard.press("Enter");
  await expect(app.root.locator('[data-step-number="5"]')).toBeFocused();
  await app.page.keyboard.press("Control+z");
  await expect(app.root.locator('[data-step-number="5"]')).toHaveCount(0);
  await expect.poll(somewhere).toBe(true);

  // Open an add in a side and leave it.
  await app.root.getByRole("button", { name: "+ Add step" }).first().focus();
  await app.page.keyboard.press("Enter");
  await app.page.keyboard.press("Escape");
  await app.page.keyboard.press("Escape");
  await expect(app.root.getByRole("button", { name: "Close", exact: true })).toHaveCount(0);
  await expect.poll(somewhere).toBe(true);
});

test("by keyboard: insert between two steps, wrap in a Loop with pasted rows, Undo and Redo across the views", async ({ app }) => {
  await app.open({ section: "flows", collections: mockupCollections(), flows: [mockupBuiltFlow()], more: { "flow-open": "create-read", "flow-views": {} } });
  const nodes = () => app.stored<Flow[]>("flows").then((flows) => flows[0].nodes.length);

  await app.root.getByRole("button", { name: "Insert step after step 1" }).focus();
  await app.page.keyboard.press("Enter");
  await app.page.keyboard.type("wait 4 s");
  await app.page.keyboard.press("Enter");
  await expect(app.root.locator('[data-step-number="2"]')).toBeFocused();
  await expect(app.root.locator('[data-step-number="2"]')).toContainText("Wait 4 s");

  await app.root.getByRole("button", { name: "Step 2 actions" }).focus();
  await app.page.keyboard.press("Enter");
  await app.page.getByRole("menuitem", { name: "Wrap in Loop" }).focus();
  await app.page.keyboard.press("Enter");
  await app.root.getByRole("textbox", { name: /CSV rows/ }).focus();
  await app.page.keyboard.insertText("city\nLondon\nBristol");
  await app.root.getByRole("button", { name: "Wrap in Loop" }).focus();
  await app.page.keyboard.press("Enter");
  await expect(app.root.locator('[data-step-number="2"]')).toContainText("Repeat for each row of");
  await expect(app.root.locator('[data-step-number="3"]')).toContainText("Wait 4 s");
  await expect.poll(nodes).toBe(5);

  await switchMode(app, "Map");
  await app.root.getByRole("button", { name: "Undo" }).click();
  await expect(app.root.locator(".react-flow__node")).toHaveCount(4);
  await app.root.getByRole("button", { name: "Redo" }).click();
  await expect(app.root.locator(".react-flow__node")).toHaveCount(5);
  await switchMode(app, "Steps");
  await expect(app.root.locator('[data-step-number="2"]')).toContainText("Repeat for each row of");
});

// Before (Map) and After (Steps) pictures across light & dark, 1280x820 & 900x600.
for (const theme of ["light", "dark"] as const) {
  for (const [width, height] of [[1280, 820], [900, 600]] as const) {
    test(`pictures, ${theme}, ${width}x${height}`, async ({ app, api }) => {
      const suffix = `${theme}-${width}`;
      await app.page.setViewportSize({ width, height });
      api.on("POST /local/echo/post", { json: { json: { city: "London" } } });
      api.on("GET /local/echo/get", { json: { args: { name: "London" } } });
      api.on("GET /local/echo/status/404", { status: 404, json: { error: "Not found" } });

      const shotPair = async (id: string, beforeAction?: () => Promise<void>, afterAction?: () => Promise<void>) => {
        await switchMode(app, "Map");
        await beforeAction?.();
        await waitAnimations(app);
        await app.page.waitForTimeout(250);
        await app.shot(`${id}-${suffix}-before`);

        await switchMode(app, "Steps");
        await afterAction?.();
        await waitAnimations(app);
        await app.page.waitForTimeout(150);
        await app.shot(`${id}-${suffix}-after`);
      };

      // 1 & 2. Mockup flow (with run) and Suggestions open
      await app.open({
        section: "flows",
        theme,
        collections: mockupCollections(),
        suites: mockupSuites(),
        flows: [mockupBuiltFlow()],
        more: { "flow-open": "create-read", "flow-views": {} },
      });
      await app.root.locator(".flow-head").getByRole("button", { name: /^Run/ }).click();
      await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
      await shotPair(
        "mockup",
        undefined,
        async () => {
          await app.root.locator('[data-step-number="2"]').click({ position: { x: 4, y: 4 } });
        },
      );
      await shotPair(
        "suggestions",
        undefined,
        async () => {
          await app.root.locator('[data-step-number="2"]').click({ position: { x: 4, y: 4 } });
          await app.root.getByRole("combobox", { name: "What happens next?" }).focus();
        },
      );

      // 3. If with two sides
      await app.open({
        section: "flows",
        theme,
        collections: mockupCollections(),
        flows: [ifTwoSidesFlow()],
        more: { "flow-open": "if-flow", "flow-views": {} },
      });
      await shotPair("if-two-sides");

      // 4. Loop
      await app.open({
        section: "flows",
        theme,
        collections: mockupCollections(),
        flows: [loopFlow()],
        more: { "flow-open": "loop-flow", "flow-views": {} },
      });
      await shotPair("loop");

      // 5. Crossing flow (opens on Map, Steps shows read-only outline)
      await app.open({
        section: "flows",
        theme,
        collections: mockupCollections(),
        flows: [crossingFlow()],
        more: { "flow-open": "crossing-flow", "flow-views": {} },
      });
      await waitAnimations(app);
      await app.page.waitForTimeout(250);
      await app.shot(`crossing-${suffix}-before`);
      await switchMode(app, "Steps");
      await waitAnimations(app);
      await app.shot(`crossing-${suffix}-after`);

      // 6. Failed run
      await app.open({
        section: "flows",
        theme,
        collections: mockupCollections(),
        flows: [failedRunFlow()],
        more: { "flow-open": "failed-flow", "flow-views": {} },
      });
      await app.root.locator(".flow-head").getByRole("button", { name: /^Run/ }).click();
      await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
      await shotPair(
        "failed-run",
        undefined,
        async () => {
          await app.root.locator('[data-step-number="1"]').click({ position: { x: 4, y: 4 } });
        },
      );

      // 7. Empty flow
      await app.open({
        section: "flows",
        theme,
        collections: mockupCollections(),
        flows: [emptyFlow("empty-flow", "New flow")],
        more: { "flow-open": "empty-flow", "flow-views": {} },
      });
      await shotPair("empty");
    });
  }
}
