// A saved request used by a suite, a flow and a tool, in two projects: where it is used, putting it to use, and a save
// that changes all of them, with Undo.
import type { Collection } from "../../src/lib/collections";
import type { Flow } from "../../src/lib/flows/types";
import type { SavedSuite } from "../../src/lib/testing/types";
import type { Tool } from "../../src/lib/tools/types";
import { expect, request, saved, suite, test, type Api, type App, type Seed } from "../check";

const projects = [{ id: "alpha", name: "Alpha" }, { id: "beta", name: "Beta" }];
const echo = request("echo", "{{baseUrl}}/echo", { name: "Echo" });
const lonely = request("lonely", "{{baseUrl}}/lonely", { name: "Lonely" });
const collections: Collection[] = [{ id: "c", name: "Calls", projectId: "alpha", items: [saved(echo), saved(lonely)] }];

const linked = (id: string, requestId = "echo") => ({ id, name: id, enabled: true, request: { kind: "linked" as const, requestId, overrides: {} }, preScript: "", postScript: "", assertions: [] });
const checks: SavedSuite = { ...suite("checks", "Echo checks", []), projectId: "beta", cases: [linked("first")], data: { name: "rows.csv", text: "n\n1\n2\n3\n" } } as unknown as SavedSuite;
const flow: Flow = {
  id: "orders", name: "Order flow", description: "", projectId: "beta",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "step", type: "run-request", position: { x: 340, y: 160 }, requestId: "echo", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
  ],
  edges: [{ id: "e", source: "start", sourceHandle: "next", target: "step" }],
};
const tool: Tool = {
  id: "lookup", name: "Echo lookup", description: "", projectId: "alpha", inputs: [],
  calls: [{ id: "call", name: "Echo call", requestId: "echo", mappings: {}, write: false }],
  blocks: [{ id: "b", type: "fields", title: "Answer", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, callId: "call" }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

const seed: Seed = { collections, suites: [checks] as unknown as Seed["suites"], flows: [flow], tools: [tool], more: { projects, expanded: ["alpha", "beta", "c"] } };

const region = (app: App) => app.root.getByRole("region", { name: "Where this request is used" });
const toast = (app: App) => app.page.locator(".toast");
const undo = (app: App) => toast(app).getByRole("button", { name: "Undo" }).click();
const tabs = (app: App) => app.root.getByRole("tablist", { name: "Open tabs" });

function answers(api: Api) {
  for (const path of ["echo", "echo2"]) api.on(`GET /local/${path}`, { json: { name: "Grace Example" } });
}
async function openRequest(app: App, name = "Echo") {
  await app.openItem(new RegExp(`^.*${name}$`));
  await expect(app.root.getByRole("textbox", { name: "URL" })).toBeVisible();
}
const changeUrl = (app: App, path: string) => app.root.getByRole("textbox", { name: "URL" }).fill(`{{baseUrl}}/${path}`);

/** What the suite, the flow and the tool send when each is run. */
async function sends(app: App, api: Api) {
  const sent: Record<string, string[]> = {};
  const run = async (name: string, start: () => Promise<unknown>, count: number) => {
    const from = api.calls.length;
    await start();
    await expect.poll(() => api.calls.length - from).toBe(count);
    sent[name] = [...new Set(api.calls.slice(from))];
  };
  await app.openItem("Echo checks");
  await run("suite", () => app.root.getByRole("button", { name: "Run suite" }).click(), 3);
  await expect(app.root.getByRole("button", { name: "Run suite" })).toBeEnabled();
  await app.openItem("Order flow");
  await run("flow", () => app.root.getByRole("button", { name: /^Run( on .*)?$/ }).click(), 1);
  await app.openItem("Echo lookup");
  await run("tool", () => app.root.getByRole("button", { name: /^Look up/ }).click(), 1);
  return sent;
}
const all = (path: string) => ({ suite: [`GET /local/${path}`], flow: [`GET /local/${path}`], tool: [`GET /local/${path}`] });

test("every use is listed with its last result, and Open goes to it", async ({ app, api }) => {
  answers(api);
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open(seed);
  await sends(app, api);
  await openRequest(app);
  const uses = region(app);
  await expect(uses.getByRole("listitem")).toHaveCount(3);
  const row = (name: string) => uses.getByRole("listitem").filter({ hasText: name });
  await expect(row("Echo checks")).toContainText("Beta");
  await expect(row("Echo checks")).toContainText("Case 1, over 3 CSV rows. Overrides nothing. Passed today");
  await expect(row("Order flow")).toContainText("Step 1.");
  await expect(row("Order flow")).toContainText("Passed today");
  await expect(row("Echo lookup")).toContainText("Call Echo call.");
  for (const [name, check] of [
    ["Open Echo checks, Case 1", () => expect(app.root.getByRole("textbox", { name: "Suite name" })).toHaveValue("Echo checks")],
    ["Open Order flow, Step 1", () => expect(app.root.locator(".flows-layout")).toBeVisible()],
    ["Open Echo lookup", () => expect(app.root.locator(".tools-layout")).toBeVisible()],
  ] as const) {
    await openRequest(app);
    await region(app).getByRole("button", { name }).press("Enter");
    await check();
  }
});

test("a use whose last run failed says why", async ({ app, api }) => {
  api.on("GET /local/echo", { status: 500, json: { error: "down" } });
  await app.open(seed);
  await app.openItem("Echo checks");
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect.poll(() => api.calls.length).toBe(3);
  await openRequest(app);
  await expect(region(app).getByRole("listitem").filter({ hasText: "Echo checks" })).toContainText(/Failed|failed/);
  await app.shot("failed-use");
});

test("the newest CSV run of the request is listed, and opens", async ({ app, api }) => {
  answers(api);
  await app.open(seed);
  await openRequest(app);
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n") });
  await app.root.getByRole("button", { name: "Run 2 requests" }).click();
  await expect.poll(() => api.calls.length).toBe(2);
  await app.root.getByRole("button", { name: "Edit request" }).click();
  const row = region(app).getByRole("listitem").filter({ hasText: "people.csv" });
  await expect(row).toContainText("Run over 2 rows on Local. Passed today");
  await app.shot("csv-run-use");
  await row.getByRole("button", { name: "Open run people.csv" }).click();
  await expect(app.page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /^Runs/ })).toHaveAttribute("aria-current", "page");
});

test("Save shows no dialog, says who uses the request, and every use sends the new one", async ({ app, api }) => {
  answers(api);
  await app.open(seed);
  await openRequest(app);
  await changeUrl(app, "echo2");
  const used = app.root.getByRole("button", { name: "Used by 1 suite, 1 flow, 1 tool" });
  await used.press("Enter");
  const list = app.page.getByRole("dialog", { name: "Used by 1 suite, 1 flow, 1 tool" });
  await expect(list.getByRole("button")).toHaveCount(3);
  await expect(list.getByRole("button").first()).toBeFocused();
  await app.page.keyboard.press("ArrowDown");
  await expect(list.getByRole("button").nth(1)).toBeFocused();
  await app.page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(used).toBeFocused();
  await app.page.keyboard.press("Control+s");
  await expect(app.page.getByRole("dialog")).toHaveCount(0);
  await expect(toast(app)).toContainText('Saved "Echo". Used by 1 suite, 1 flow, 1 tool.');
  expect(await sends(app, api)).toEqual(all("echo2"));
});

test("Undo of a save gives every use the old request back, also after the tab was closed", async ({ app, api }) => {
  answers(api);
  await app.open(seed);
  await openRequest(app);
  await changeUrl(app, "echo2");
  await app.page.keyboard.press("Control+s");
  await app.openItem("Order flow");
  await tabs(app).getByRole("tab", { name: /Echo/ }).click({ button: "middle" });
  await expect(tabs(app).getByRole("tab", { name: /Echo/ })).toHaveCount(0);
  await undo(app);
  expect(await sends(app, api)).toEqual(all("echo"));
});

test("Undo of a save keeps an edit made since", async ({ app }) => {
  await app.open(seed);
  await openRequest(app);
  await changeUrl(app, "echo2");
  await app.page.keyboard.press("Control+s");
  await changeUrl(app, "echo3");
  await undo(app);
  await expect(app.root.getByRole("textbox", { name: "URL" })).toHaveValue("{{baseUrl}}/echo3");
  await expect.poll(async () => JSON.stringify(await app.stored("collections"))).toContain("{{baseUrl}}/echo\"");
});

test("Use this request in: a new suite, a flow after a step, and a new tool, each with Undo", async ({ app }) => {
  await app.open(seed);
  await openRequest(app, "Lonely");
  await expect(region(app)).toContainText("Nothing uses this request yet.");
  const trigger = app.root.getByRole("button", { name: "Use this request in…" });
  const menu = app.page.getByRole("dialog", { name: "Use this request in" });
  const stored = async <T,>(key: string) => app.stored<T>(key);

  await trigger.press("Enter");
  await app.page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await menu.getByRole("button", { name: "+ New suite" }).press("Enter");
  await expect(app.root.getByRole("textbox", { name: "Suite name" })).toHaveValue("Lonely");
  const made = (await stored<SavedSuite[]>("test-suites")).find((s) => s.name === "Lonely")!;
  expect(made.cases[0].request).toMatchObject({ kind: "linked", requestId: "lonely" });
  await undo(app);
  expect((await stored<SavedSuite[]>("test-suites")).map((s) => s.name)).toEqual(["Echo checks"]);
  await expect(app.root.getByRole("textbox", { name: "URL" })).toBeVisible();

  await trigger.click();
  await menu.getByRole("button", { name: /^Order flow/ }).click();
  await menu.getByRole("button", { name: /^After step 1/ }).click();
  await expect(app.root.locator(".flows-layout .react-flow__node")).toHaveCount(3);
  await undo(app);
  await expect(app.root.locator(".flows-layout .react-flow__node")).toHaveCount(2);
  expect((await stored<Flow[]>("flows"))[0].edges.map((e) => [e.source, e.target])).toEqual([["start", "step"]]);

  await openRequest(app, "Lonely");
  await trigger.click();
  await menu.getByRole("button", { name: "+ New tool" }).click();
  await expect(app.root.locator(".tools-layout")).toBeVisible();
  expect((await stored<Tool[]>("tools")).at(-1)!.calls[0].requestId).toBe("lonely");
  await undo(app);
  expect((await stored<Tool[]>("tools")).map((t) => t.id)).toEqual(["lookup"]);

  await openRequest(app, "Lonely");
  await trigger.click();
  await menu.getByRole("button", { name: /^Echo lookup/ }).click();
  await expect(app.root.locator(".tools-layout")).toBeVisible();
  await expect.poll(async () => (await stored<Tool[]>("tools"))[0].calls.length).toBe(2);
  await undo(app);
  await expect.poll(async () => (await stored<Tool[]>("tools"))[0].calls.length).toBe(1);
});

test("deleting the request says who uses it in the same words", async ({ app }) => {
  await app.open(seed);
  await app.showSidebar();
  await app.sidebar.locator(".tree-main").filter({ hasText: "Echo" }).filter({ hasNotText: /checks|lookup/ }).first().focus();
  await app.page.keyboard.press("Shift+F10");
  await app.page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  const dialog = app.page.getByRole("dialog", { name: "Delete used request" });
  await expect(dialog).toContainText("Used by 1 suite, 1 flow, 1 tool.");
  await expect(dialog.getByRole("listitem")).toHaveCount(3);
});

const long = "A very long name that goes on and on so that no row could ever hold all of it in one line of the window";
const many: Seed = {
  ...seed,
  suites: [{ ...checks, name: long, cases: Array.from({ length: 200 }, (_, i) => linked(`case-${i}`)) }] as unknown as Seed["suites"],
};

test("200 uses and long names stay inside a small window, folded at first", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open(many);
  await openRequest(app);
  const toggle = region(app).getByRole("button", { name: /^Where this request is used/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.press("Enter");
  await expect(region(app).getByRole("listitem")).toHaveCount(202);
  const inside = async () => app.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight);
  expect(await inside()).toBe(true);
  const box = (await region(app).boundingBox())!;
  expect(box.height).toBeLessThan(250);
  await app.shot("many-uses-900");
  await changeUrl(app, "echo2");
  await app.root.getByRole("button", { name: /^Used by/ }).click();
  const list = app.page.getByRole("dialog", { name: /^Used by/ });
  const listBox = (await list.boundingBox())!;
  expect(listBox.y).toBeGreaterThanOrEqual(0);
  expect(listBox.y + listBox.height).toBeLessThanOrEqual(600);
});

const runStep = (id: string, requestId = "echo") => ({ id, type: "run-request" as const, position: { x: 340, y: 160 }, requestId, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true });
const link = (source: string, sourceHandle: Flow["edges"][number]["sourceHandle"], target: string) => ({ id: `${source}-${sourceHandle}-${target}`, source, sourceHandle, target });
const results = (app: App) => region(app).locator(".where-used-result");
/** Answers 500 to the call with this number and 200 to the others. */
function failsOnce(api: Api, which: number) {
  let n = 0;
  api.on("GET /local/echo", () => ({ status: ++n === which ? 500 : 200, json: { name: "Grace Example" } }));
}
const runsFlow = async (app: App) => {
  await app.openItem("Order flow");
  const run = app.root.getByRole("button", { name: /^Run( on .*)?$/ });
  await run.click();
  await expect(run).toBeEnabled();
};

test("each flow step shows its own result, and one on the side not taken was not run", async ({ app, api }) => {
  failsOnce(api, 2);
  const nodes: Flow["nodes"] = [
    flow.nodes[0], runStep("one"), runStep("two"),
    { id: "if", type: "if", position: { x: 600, y: 160 }, condition: { source: "variable", property: "baseUrl", op: "contains", expected: "/nowhere" } },
    runStep("never"),
  ];
  const edges = [link("start", "next", "if"), link("if", "false", "one"), link("if", "true", "never"), link("one", "passed", "two")];
  await app.open({ ...seed, suites: [], tools: [], flows: [{ ...flow, nodes, edges }] });
  await runsFlow(app);
  await expect.poll(() => api.calls.length).toBe(2);
  await openRequest(app);
  await expect(results(app).filter({ hasText: "Passed today" })).toHaveCount(1);
  await expect(results(app).filter({ hasText: /^Failed: .*500/ })).toHaveCount(1);
  await expect(results(app).filter({ hasText: "Not run last time" })).toHaveCount(1);
});

test("a step in a loop shows the worst of its rows with the count, and the step after it its own", async ({ app, api }) => {
  failsOnce(api, 2);
  const nodes: Flow["nodes"] = [
    flow.nodes[0],
    { id: "loop", type: "loop", position: { x: 340, y: 160 }, data: { name: "rows.csv", text: "n\n1\n2\n3\n" } },
    runStep("row"), runStep("after"),
  ];
  const edges = [link("start", "next", "loop"), link("loop", "row", "row"), link("row", "passed", "loop"), link("loop", "done", "after")];
  await app.open({ ...seed, suites: [], tools: [], flows: [{ ...flow, nodes, edges }] });
  await runsFlow(app);
  // A failed row fails the loop, so the step after it does not run.
  await expect.poll(() => api.calls.length).toBe(3);
  await openRequest(app);
  await expect(results(app).filter({ hasText: /^1 of 3 rows failed: .*500/ })).toHaveCount(1);
  await expect(results(app).filter({ hasText: "Not run last time" })).toHaveCount(1);
});

test("a suite case over CSV rows counts its own failed rows", async ({ app, api }) => {
  failsOnce(api, 2);
  await app.open({ ...seed, flows: [], tools: [] });
  await app.openItem("Echo checks");
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect.poll(() => api.calls.length).toBe(3);
  await openRequest(app);
  await expect(results(app)).toHaveText([/^1 of 3 rows failed: /]);
});

test("each tool call shows its own result", async ({ app, api }) => {
  api.on("GET /local/echo", { json: { name: "Grace Example" } });
  api.on("GET /local/lonely", { status: 500, json: {} });
  const calls = [tool.calls[0], { ...tool.calls[0], id: "other", name: "Lonely call", requestId: "lonely" }];
  await app.open({ ...seed, suites: [], flows: [], tools: [{ ...tool, calls }] });
  await app.openItem("Echo lookup");
  await app.root.getByRole("button", { name: /^Look up/ }).click();
  await expect.poll(() => api.calls.length).toBe(2);
  await openRequest(app);
  // The tool failed, and the row of the call that passed still says so.
  await expect(results(app)).toHaveText([/^Passed today/]);
  await openRequest(app, "Lonely");
  await expect(results(app)).toHaveText([/^Failed: .*500/]);
});

test("a flow with no single end offers no At the end, and a flow with no place opens the Map", async ({ app }) => {
  const branch = { id: "if", type: "if" as const, position: { x: 340, y: 160 }, condition: { source: "variable" as const, property: "baseUrl", op: "contains" as const, expected: "/local" } };
  const two: Flow = { ...flow, id: "two", name: "Two ends", nodes: [flow.nodes[0], branch, runStep("yes", "lonely"), runStep("no", "lonely")], edges: [link("start", "next", "if"), link("if", "true", "yes"), link("if", "false", "no")] };
  const none: Flow = { ...flow, id: "none", name: "No place", nodes: [flow.nodes[0], branch], edges: [link("start", "next", "if")] };
  await app.open({ ...seed, flows: [two, none] });
  await openRequest(app);
  const menu = app.page.getByRole("dialog", { name: "Use this request in" });
  const trigger = app.root.getByRole("button", { name: "Use this request in…" });
  await trigger.click();
  await menu.getByRole("button", { name: /^Two ends/ }).click();
  await expect(menu.getByRole("button", { name: /^After step/ })).toHaveCount(2);
  await expect(menu.getByRole("button", { name: "At the end" })).toHaveCount(0);
  // Escape goes back to the list of places to add to.
  await app.page.keyboard.press("Escape");
  await menu.getByRole("button", { name: /^No place/ }).click();
  await menu.getByRole("button", { name: "Open the Map to place it yourself" }).click();
  await expect(app.root.locator('.react-flow__node[data-id="if"]')).toBeVisible();
  expect((await app.stored<Flow[]>("flows")).map((f) => f.nodes.length)).toEqual([4, 2]);
});

for (const [width, height, theme] of [[1280, 820, "light"], [1280, 820, "dark"], [900, 600, "light"], [900, 600, "dark"]] as const)
  test(`a long answer with many uses, ${theme}, ${width}`, async ({ app, api }) => {
    await app.page.setViewportSize({ width, height });
    api.on("GET /local/echo", { json: { lines: Array.from({ length: 120 }, (_, i) => `Line ${i}`) } });
    await app.open({ ...many, theme });
    await openRequest(app);
    await app.root.getByRole("button", { name: /^Send/ }).click();
    const tab = app.root.getByRole("tab", { name: "Response", exact: true });
    if (await tab.count()) await tab.click();
    await expect(app.root.locator(".response-body")).toContainText("Line 0");
    const toggle = region(app).getByRole("button", { name: /^Where this request is used/ });
    if ((await toggle.count()) && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
    await app.shot(`long-answer-${theme}-${width}`);
  });

for (const theme of ["light", "dark"] as const)
  for (const [width, height] of [[1280, 820], [900, 600]] as const)
    test(`what it looks like, ${theme}, ${width}`, async ({ app, api }) => {
      answers(api);
      await app.page.setViewportSize({ width, height });
      await app.open({ ...seed, theme });
      await sends(app, api);
      const tag = `${theme}-${width}`;
      await openRequest(app);
      const toggle = app.root.getByRole("button", { name: /^Where this request is used/ });
      if ((await toggle.count()) && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
      await expect(region(app).getByText("Passed today")).toHaveCount(3);
      await app.shot(`list-${tag}`);
      await changeUrl(app, "echo2");
      const used = app.root.getByRole("button", { name: /^Used by/ });
      if (await used.count()) await used.click();
      await app.shot(`save-bar-${tag}`);
      await app.page.keyboard.press("Escape");
      await app.page.keyboard.press("Control+s");
      await toast(app).getByRole("button", { name: "Dismiss" }).click();
      await expect(toast(app)).toHaveCount(0);
      await openRequest(app, "Lonely");
      if ((await toggle.count()) && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
      await app.shot(`unused-${tag}`);
      const trigger = app.root.getByRole("button", { name: "Use this request in…" });
      if (await trigger.count()) await trigger.click();
      await app.shot(`menu-${tag}`);
    });
