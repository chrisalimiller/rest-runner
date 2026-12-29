import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Locator, Request } from "@playwright/test";
import type { FlowEdge, FlowNode, FlowOutput } from "../../src/lib/flows/types";
import { API, expect, request, saved, test, type Api, type App } from "../check";
import original from "../fixtures/0310/workspace.json" with { type: "json" };
import { count, csvFile, sendCsv } from "../sheet";

// Record the released app with:
// $env:RR_RECORD_JOURNEY = '1'; node verify/cli.mjs beta-journey --base v0.3.10 --fresh
// Then unset RR_RECORD_JOURNEY and run the check again to test both upgrade paths.
const fixtureDir = path.resolve("verify/fixtures/beta-journey");
const recording = process.env.RR_RECORD_JOURNEY === "1";
const compareBetaBase = process.env.RR_JOURNEY_BETA_BASE === "1";
const journeyTime = new Date("2026-12-27T13:00:00Z");
const keychainValue = "synthetic-journey-secret";
const extraRequests = [
  request("text", "{{baseUrl}}/text", { name: "Send a note", method: "POST", bodyMode: "text", body: "Order {{id}}", auth: { type: "basic", username: "fixture", password: "{{user}}" } }),
  request("retry", "{{baseUrl}}/retry", { name: "Retry a reading", auth: { type: "apikey", key: "X-Reading-Key", value: "{{archiveKey}}", addTo: "header" } }),
  request("archive", "{{baseUrl}}/archive/{{id}}", { name: "Read the archive" }),
];
const cases = original.suites.map((suite) => ({ ...suite, options: { ...suite.options, concurrency: 1 } }));
const position = (x: number, y = 100) => ({ x, y });
const run = (id: string, requestId: string, x: number, y = 100, times = 0): FlowNode => ({
  id, type: "run-request", position: position(x, y), requestId, retry: { times, delayMs: 0 }, httpErrorsFail: true,
});
const wire = (source: string, sourceHandle: FlowOutput, target: string): FlowEdge => ({
  id: `${source}:${sourceHandle}:${target}`, source, sourceHandle, target,
});
const start = { id: "start", type: "start", position: position(0) } as const;
const branching = {
  id: "branching", name: "Restock and check", description: "Check the archive and reconcile stock",
  nodes: [
    start,
    { id: "weekly", type: "schedule", position: position(0, 260), schedule: { kind: "weekdays", time: "07:30", days: [1] }, enabled: true, environmentId: "e-live" },
    { id: "choose", type: "if", position: position(250), condition: { source: "variable", property: "id", op: "eq", expected: "3" } },
    run("attempt", "retry", 500, 100, 1),
    run("recover", "text", 750, 290),
    { id: "parallel", type: "parallel", position: position(1000) },
    run("read", "archive", 1250),
    run("form", "r-form", 1250, 290),
    { id: "join", type: "join", position: position(1500) },
    { id: "loop", type: "loop", position: position(1750), data: { name: "archive.csv", text: "id\n4\n5\n" } },
    run("each", "archive", 2000),
    { id: "suite", type: "run-suite", position: position(2000, 290), suiteId: "s-rows", retry: { times: 0, delayMs: 0 } },
  ] satisfies FlowNode[],
  edges: [
    wire("start", "next", "choose"), wire("weekly", "next", "choose"),
    wire("choose", "true", "attempt"), wire("choose", "false", "parallel"),
    wire("attempt", "failed", "recover"), wire("attempt", "passed", "parallel"),
    wire("recover", "passed", "parallel"), wire("parallel", "branches", "read"),
    wire("parallel", "branches", "form"), wire("read", "passed", "join"),
    wire("form", "passed", "join"), wire("join", "passed", "loop"),
    wire("loop", "row", "each"), wire("each", "passed", "loop"), wire("loop", "done", "suite"),
  ],
};
const tool = {
  ...original.tools[0],
  derived: [{ name: "cutoff", expr: "daysAgo(7)" }],
  settings: { ...original.tools[0].settings, environmentId: "e-test" },
  calls: original.tools[0].calls.map((call) => call.id === "t2"
    ? { ...call, lists: [{ id: "recent", name: "Recent orders", path: "$.orders", labelPath: "$.name", choose: { kind: "first" } }] }
    : call),
  blocks: [
    { id: "score", type: "fields", title: "Order status", callId: "t1", fields: [{ path: "$.score", label: "Score", format: "number", track: true }], row: 0 },
    { id: "recent", type: "table", title: "Recent orders", callId: "t2", listId: "recent", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 1 },
    { id: "action", type: "action", title: "Place order", callId: "t3", fields: [], row: 2 },
  ],
};
const collections = [...original.collections, { id: "c-archive", name: "Archive API", items: [{ id: "f-archive", kind: "folder", name: "Maintenance", items: extraRequests.map(saved) }] }];
const suites = cases;
const crossing = {
  id: "crossing", name: "Shared recovery path", description: "",
  nodes: [
    start,
    run("first", "r-form", 250),
    { id: "if", type: "if", position: position(500), condition: { source: "variable", property: "id", op: "eq", expected: "3" } },
    run("lower", "archive", 750, 320), run("upper", "r-gql", 750), run("finish", "text", 1000),
  ] satisfies FlowNode[],
  edges: [
    wire("start", "next", "first"), wire("first", "passed", "if"), wire("first", "failed", "lower"),
    wire("if", "true", "lower"), wire("if", "false", "upper"),
    wire("upper", "passed", "finish"), wire("lower", "passed", "finish"),
  ],
};
const flows = [branching, crossing, ...original.flows.map((flow) => ({ ...flow, nodes: flow.nodes.map((node, i) => ({ ...node, position: position(i * 250) })) }))];
const tools = [tool, { ...tool, id: "u-private", name: "Private order lookup", settings: { ...tool.settings, keepHistory: false } }];
const environments = original.environments.map((env) => env.id === "e-test" ? {
  ...env, name: "Test / 東京 & QA", vars: [...env.vars, { id: "secret", key: "archiveKey", value: keychainValue, enabled: true, secret: true }],
} : env);

type WireCall = { method: string; url: string; headers: Record<string, string>; body: string | null };
type Trace = Record<string, WireCall[]>;
type StoredIdb = { name: string; stores: { name: string; records: { key?: unknown; value?: unknown }[] }[] };
type StoredOrigin = { origin: string; localStorage: { name: string; value: string }[]; indexedDB?: StoredIdb[] };
type StoredState = { cookies: unknown[]; origins: StoredOrigin[] };
type MetricPoint = { at: number; metricKey: string; toolId: string; value: number };
const capture = (calls: WireCall[]) => (req: Request) => {
  if (new URL(req.url()).origin !== API) return;
  const headers = req.headers();
  // Playwright reports Referer and User-Agent even for fetch requests with no app headers.
  delete headers.referer;
  delete headers["user-agent"];
  calls.push({ method: req.method(), url: req.url(), headers, body: req.postData() });
};
const byUrl = (a: WireCall, b: WireCall) => a.url.localeCompare(b.url);
function orderParallelBranches(calls: WireCall[]) {
  const read = calls.findIndex((call) => call.url.endsWith("/archive/3"));
  const form = calls.findIndex((call) => call.url.includes("/form?"));
  if (read < 0 || form < 0 || Math.abs(read - form) !== 1) return calls;
  const start = Math.min(read, form);
  return [...calls.slice(0, start), ...calls.slice(start, start + 2).sort(byUrl), ...calls.slice(start + 2)];
}

async function quick(app: App, title: string, group: string) {
  await app.page.keyboard.press("Control+k");
  const dialog = app.page.getByRole("dialog", { name: "Quick open" });
  await dialog.getByRole("combobox").fill(title);
  await dialog.getByRole("group", { name: group, exact: true }).getByRole("option").first().click();
  await expect(dialog).toBeHidden();
}

function answers(api: Api) {
  const json = { token: "synthetic-session-token", orders: [{ id: 3, name: "Lamp" }], data: { order: { id: "3" } }, score: 42 };
  for (const call of [
    "POST /shop/session", "GET /shop/orders", "GET /shop/orders/open", "POST /shop/orders", "PATCH /shop/orders",
    "POST /shop/graphql", "PUT /shop/form", "PUT /shop/own", "PUT /shop/gone", "POST /shop/text",
    "GET /shop/archive/1", "GET /shop/archive/2", "GET /shop/archive/3", "GET /shop/archive/4", "GET /shop/archive/5",
  ]) api.on(call, { json });
  api.on("GET /shop/retry", { status: 503, json: { message: "Synthetic outage" } });
}

async function exportFile(app: App, file: string) {
  const download = app.page.waitForEvent("download");
  await app.command("Export workspace…");
  const dialog = app.page.getByRole("dialog", { name: "Export workspace" });
  if (await dialog.isVisible()) {
    await dialog.getByRole("radio", { name: /^Include them/ }).check();
    await dialog.getByRole("button", { name: "Export", exact: true }).click();
  }
  await (await download).saveAs(file);
}

const openOld = (app: App, theme: "light" | "dark" = "dark") => app.open({ theme, more: {
  collections, environments, flows, tools, "test-suites": suites, "active-environment": "e-test",
  "test-environment": "e-test", "flow-environment": "e-test", "flow-views": {}, expanded: ["c-shop", "c-extra", "c-archive", "f-archive"],
} });

async function importOld(app: App, theme: "light" | "dark" = "dark") {
  const file = JSON.parse(await readFile(path.join(fixtureDir, "workspace.json"), "utf8"));
  await app.open({ theme, environment: null, collections: [], environments: [] });
  const dialog = await app.importFile("workspace.json", file);
  await app.page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await app.command("Environment: Test / 東京 & QA");
}

async function restoreOld(app: App, theme: "light" | "dark" = "dark"): Promise<StoredIdb[]> {
  const context = app.page.context();
  const origin = `http://127.0.0.1:${process.env.RR_VERIFY_PORT ?? 47631}`;
  const snapshot = JSON.parse(await readFile(path.join(fixtureDir, "stored.json"), "utf8")) as StoredState;
  if (!snapshot?.origins) throw new Error("No saved 0.3.10 browser state.");
  const origins = snapshot.origins.map((entry) => ({
    ...entry, origin,
    localStorage: entry.localStorage.map((item) => item.name === "rest-runner.theme" ? { ...item, value: JSON.stringify(theme) } : item),
  }));
  await context.setStorageState({ cookies: await context.cookies(), origins } as Parameters<typeof context.setStorageState>[0]);
  await app.start();
  return origins.flatMap((entry) => entry.indexedDB ?? []);
}

async function replay(app: App, api: Api, version: "0.3.10" | "beta", expected?: Trace): Promise<Trace> {
  answers(api);
  const requests: WireCall[] = [];
  app.page.on("request", capture(requests));
  const trace: Trace = {};
  const phase = async (name: string, act: () => Promise<void>, count?: number, order = (calls: WireCall[]) => calls) => {
    const from = requests.length;
    await test.step(name, async () => {
      await act();
      const recorded = expected?.[name];
      if (count !== undefined || recorded) await expect.poll(() => requests.length - from).toBe(recorded?.length ?? count);
      const calls = requests.slice(from);
      trace[name] = order(calls);
      if (recorded) expect(trace[name]).toEqual(recorded);
    });
  };
  for (const title of ["Sign in", "List orders", "Add order", "Find order", "Send form", ...extraRequests.map((item) => item.name), "Second page"]) {
    await phase(title, async () => {
      await quick(app, title, title === "Second page" ? "Examples" : "Requests");
      const send = app.root.getByRole("button", { name: /^Send(?: to .+)?$/ });
      await send.click();
      await expect(send).toBeVisible();
    }, 1);
  }
  await phase("Archive CSV", async () => {
    await quick(app, "Read the archive", "Requests");
    await expect(app.root.getByRole("textbox", { name: "URL" })).toHaveValue("{{baseUrl}}/archive/{{id}}");
    const file = csvFile("id\n4\n5\n", "archive.csv");
    if (version === "beta") {
      await sendCsv(app, file);
      await expect(count(app)).toHaveText("2 of 2 passed");
      return;
    }
    await app.root.getByRole("button", { name: "More actions", exact: true }).click();
    await app.page.getByRole("menuitem", { name: /Run with CSV/ }).click();
    await app.root.locator('.batch input[type="file"]').setInputFiles(file);
    await app.root.getByRole("button", { name: "Run 2 requests" }).click();
    await expect(app.root.locator(".batch-tile").filter({ hasText: "Finished" }).locator("strong")).toHaveText("2 / 2");
  }, 2, (calls) => calls.sort(byUrl));
  for (const suite of suites) {
    await phase(suite.name, async () => {
      await quick(app, suite.name, "Suites");
      const runSuite = app.root.getByRole("button", { name: /^Run suite/ });
      await runSuite.click();
      await expect(runSuite).toBeEnabled();
    });
  }
  for (const flow of flows) {
    await phase(flow.name, async () => {
      await quick(app, flow.name, "Flows");
      const runFlow = app.root.locator(".flow-head").getByRole("button", { name: /^Run(?:$| on | .*warning)/ });
      await runFlow.click();
      await expect(runFlow).toBeVisible();
    }, undefined, flow.id === "branching" ? orderParallelBranches : undefined);
  }
  for (const lookup of tools) {
    await phase(lookup.name, async () => {
      await quick(app, lookup.name, "Tools");
      await app.root.getByRole("button", { name: /^Look up(?: on .+)?$/ }).click();
      await expect(app.root.getByText("Lamp", { exact: true })).toBeVisible();
    }, 2, (calls) => calls.sort(byUrl));
    await phase(`${lookup.name} action`, async () => {
      await app.root.getByRole("button", { name: "Place order", exact: true }).click();
      const question = app.page.getByRole("dialog").filter({ hasText: "Place order" });
      if (await question.isVisible()) await question.getByRole("button", { name: "Place order" }).click();
      await expect(app.root.getByRole("button", { name: "Place order", exact: true })).toBeEnabled();
    }, 1);
  }
  expect(requests).toHaveLength(Object.values(trace).flat().length);
  if (expected) expect(trace).toEqual(expected);
  return trace;
}

for (const entry of ["stored data", "workspace import"] as const) {
  test(`0.3.10 journey through ${entry}`, async ({ app, api }, info) => {
    test.setTimeout(90_000);
    await app.page.clock.install({ time: journeyTime });
    if (info.project.name === "before" && !compareBetaBase) {
      await openOld(app);
      if (entry === "workspace import") return;
      await expect(app.page.getByRole("complementary", { name: "Collections and history" })).toBeVisible();
      const trace = await replay(app, api, "0.3.10");
      if (recording) {
        await exportFile(app, path.join(fixtureDir, "workspace.json"));
        await writeFile(path.join(fixtureDir, "calls.json"), JSON.stringify(trace, null, 2) + "\n");
        const state = await app.page.context().storageState({ indexedDB: true });
        await writeFile(path.join(fixtureDir, "stored.json"), JSON.stringify({ ...state, cookies: [] }) + "\n");
      }
      return;
    }
    if (entry === "workspace import") {
      await importOld(app);
      await app.goTo("Runs");
      await expect(app.root.locator(".runs-row")).toHaveCount(0);
    } else {
      const oldDatabases = await restoreOld(app);
      await app.goTo("Runs");
      // The approved beta keeps old reports in their original databases. Only the local send history migrates.
      for (const [filter, count] of [["Sends", 9], ["CSV runs", 0], ["Suites", 0], ["Flows", 0], ["Lookups", 0]] as const) {
        await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: filter, exact: true }).click();
        await expect(app.root.locator(".runs-row"), filter).toHaveCount(count);
      }
      const { origins } = (await app.page.context().storageState({ indexedDB: true })) as StoredState;
      const oldReports = new Set(["rest-runner", "rest-runner-tests"]);
      const current = origins.flatMap((origin) => origin.indexedDB ?? []);
      expect(current.filter((db) => oldReports.has(db.name))).toEqual(oldDatabases.filter((db) => oldReports.has(db.name)));
      const metrics = (databases: StoredIdb[]): MetricPoint[] | undefined => databases.find((db) => db.name === "rest-runner-tool-metrics")?.stores[0].records.map((record) =>
        record.value as MetricPoint);
      const readings = metrics(oldDatabases);
      expect(readings).toHaveLength(2);
      expect(metrics(current)).toEqual(readings?.map((point) => ({
        ...point, metricKey: JSON.stringify([...JSON.parse(point.metricKey), "e-test"]),
      })));
    }
    expect((await app.stored<unknown[]>("collections"))).toHaveLength(collections.length);
    const savedEnvironments = await app.stored<{ id: string; name: string; isProduction: boolean }[]>("environments");
    expect(savedEnvironments).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "e-test", name: "Test / 東京 & QA" }),
      expect.objectContaining({ id: "e-live", isProduction: true }),
    ]));
    const actualFlows = await app.stored<{ id: string; nodes: FlowNode[] }[]>("flows");
    const schedule = actualFlows.find((flow) => flow.id === "branching")?.nodes.find((node) => node.type === "schedule");
    expect(schedule).toMatchObject({ enabled: entry === "stored data", environmentId: "e-live" });
    const savedSuites = await app.stored<{ cases: { id: string }[] }[]>("test-suites");
    expect(savedSuites.map((suite) => suite.cases.map((item) => item.id))).toEqual(suites.map((suite) => suite.cases.map((item) => item.id)));
    await replay(app, api, "beta", JSON.parse(await readFile(path.join(fixtureDir, "calls.json"), "utf8")) as Trace);
    await app.goTo("Runs");
    await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "Lookups", exact: true }).click();
    const lookups = app.root.locator(".runs-row");
    await expect(lookups).toHaveCount(1);
    await expect(lookups.first()).toContainText("Order lookup");
    await expect(lookups.first()).not.toContainText("Private order lookup");
  });
}

for (const input of ["mouse", "keyboard"] as const) {
  test(`a day in the imported workspace by ${input}`, async ({ app, api }, info) => {
    test.setTimeout(90_000);
    if (info.project.name === "before") return;
    await importOld(app);
    answers(api);
    if (recording) return;
    const key = input === "keyboard";
    const activate = (control: Locator) => key ? control.press("Enter") : control.click();
    const button = (name: string | RegExp) => app.root.getByRole("button", { name, exact: typeof name === "string" });
    const open = async (title: string, group: string) => {
      if (!key) {
        await app.showSidebar();
        const filter = app.sidebar.getByRole("textbox", { name: "Filter the library" });
        await filter.fill(title);
        await app.sidebar.locator(".tree-main").getByText(title, { exact: true }).click();
        await filter.clear();
        return;
      }
      await app.page.keyboard.press("Control+k");
      const dialog = app.page.getByRole("dialog", { name: "Quick open" });
      const search = dialog.getByRole("combobox");
      await search.fill(title);
      const option = dialog.getByRole("group", { name: group, exact: true }).getByRole("option").first();
      await expect(option).toBeVisible();
      await option.press("Enter");
      await expect(dialog).toBeHidden();
    };
    const edit = app.root.getByRole("textbox", { name: "URL" });
    const where = app.root.getByRole("region", { name: "Where this request is used" });
    const undo = () => activate(app.page.locator(".toast").getByRole("button", { name: "Undo" }).last());
    const archive = () => open("Read the archive", "Requests");
    const originalUrl = "{{baseUrl}}/archive/{{id}}";
    await archive();
    await expect(edit).toHaveValue(originalUrl);
    await edit.fill(`${originalUrl}?draft=1`);
    await expect(where.getByRole("listitem").filter({ hasText: "Restock and check" })).toHaveCount(2);
    if (key) await edit.press("Control+s");
    else await activate(app.root.locator(".unsaved-bar").getByRole("button", { name: /^Save/ }));
    await expect.poll(async () => JSON.stringify(await app.stored("collections"))).toContain("?draft=1");
    if (key) await app.page.keyboard.press("Control+2");
    else await app.goTo("Runs");
    await undo();
    await expect.poll(async () => JSON.stringify(await app.stored("collections"))).not.toContain("?draft=1");

    const use = async (target: string | RegExp) => {
      if (key) await app.page.keyboard.press("Control+1");
      await archive();
      const trigger = button(/Use this request in/);
      await activate(trigger);
      const dialog = app.page.getByRole("dialog", { name: "Use this request in" });
      await app.page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      await activate(trigger);
      await activate(dialog.getByRole("button", { name: target }));
      return dialog;
    };
    await use(/^Rows/);
    const destination = await use(/^Order flow/);
    await activate(destination.getByRole("button", { name: "At the end", exact: true }));
    const view = app.root.getByRole("radiogroup", { name: "Flow view" });
    if (await view.getByRole("radio", { name: "Steps" }).getAttribute("aria-checked") !== "true") {
      if (key) await view.getByRole("radio", { name: "Map" }).press("ArrowLeft");
      else await view.getByRole("radio", { name: "Steps" }).click();
    }
    const composer = app.root.getByRole("combobox", { name: "What happens next?" });
    await composer.fill("Wait 1 s");
    if (key) await composer.press("Enter");
    else await activate(app.root.getByRole("option", { name: /^Wait/ }).first());
    await expect(app.root.locator("[data-step-number]").last()).toContainText("Wait");
    if (key) await view.getByRole("radio", { name: "Steps" }).press("ArrowRight");
    else await view.getByRole("radio", { name: "Map" }).click();
    await expect(app.root.locator(".react-flow__node").getByText("Wait", { exact: true })).toBeVisible();
    await use(/^Order lookup/);
    expect(api.calls).toEqual([]);
    await activate(button(/^Look up(?: on .+)?$/));
    await expect(app.root.getByText("Lamp", { exact: true })).toBeVisible();
    await expect(app.root.getByText("Answers you can add", { exact: true })).toBeVisible();
    await activate(app.root.locator('[data-block-id="score"]'));
    const title = app.page.getByRole("textbox", { name: "Block title" });
    await title.fill("Stock score");
    await title.press("Escape");
    await activate(button("Save and finish"));
    await expect(app.root.getByText("Stock score", { exact: true })).toBeVisible();
    const lookupCalls = ["GET /shop/archive/3", "GET /shop/orders?limit=5&page=2", "POST /shop/graphql"].sort();
    expect([...api.calls].sort()).toEqual(lookupCalls);
    await activate(button(/^Look up(?: on .+)?$/));
    await expect.poll(() => api.calls.slice(3).sort()).toEqual(lookupCalls);
    await expect(button(/^Look up(?: on .+)?$/)).toBeEnabled();

    await archive();
    await activate(button(/^Send(?: to Test .+)?$/));
    await expect.poll(() => api.calls.slice(6)).toEqual(["GET /shop/archive/3"]);
    await open("Rows", "Suites");
    const runSuite = button(/^Run suite/);
    await activate(runSuite);
    const rowCalls = ["POST /shop/orders", "POST /shop/graphql", "GET /shop/archive/1", "POST /shop/orders", "POST /shop/graphql", "GET /shop/archive/2"];
    await expect.poll(() => api.calls.slice(7)).toEqual(rowCalls);
    await expect(runSuite).toBeEnabled();
    await open("Order flow", "Flows");
    const runFlow = app.root.locator(".flow-head").getByRole("button", { name: /^Run(?:$| on )/ });
    await activate(runFlow);
    await expect.poll(() => api.calls.slice(13)).toEqual([
      "POST /shop/session", "GET /shop/orders?limit=5&page=2", "GET /shop/orders/open?limit=5", ...rowCalls, "GET /shop/archive/3",
    ]);
    await expect(runFlow).toBeVisible();

    if (key) await app.page.keyboard.press("Control+2");
    else await app.goTo("Runs");
    const panel = app.root.locator(".runs-panel");
    for (const [filter, name] of [["Sends", "Read the archive"], ["Suites", "Rows"], ["Flows", "Order flow"], ["Lookups", "Order lookup"]] as const) {
      await activate(app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: filter, exact: true }));
      await activate(app.root.locator(".runs-row").filter({ hasText: name }).first());
      await expect(panel).toBeVisible();
      if (filter === "Suites" || filter === "Flows") {
        await activate(panel.getByRole("button", { name: "Open report", exact: true }));
        await activate(button(/Back to runs/));
      }
    }
    await activate(panel.getByRole("button", { name: /Look up again/ }));
    await expect.poll(() => api.calls.slice(23).sort()).toEqual(lookupCalls);
    await expect(panel.getByRole("button", { name: "Delete", exact: true })).toBeEnabled();
    await activate(panel.getByRole("button", { name: "Delete", exact: true }));
    await activate(app.page.locator(".toast").filter({ hasText: 'Deleted "Order lookup"' }).getByRole("button", { name: "Undo" }));
    await expect(app.root.locator(".runs-row").filter({ hasText: "Order lookup" })).toHaveCount(2);

    if (key) await app.page.keyboard.press("Control+1");
    await archive();
    await app.command("Environment: Live");
    await activate(button(/^Send to Live$/));
    await expect(app.page.getByRole("dialog", { name: "Send to Live?" })).toBeVisible();
    await app.page.keyboard.press("Escape");
    await expect(app.page.getByRole("dialog", { name: "Send to Live?" })).toBeHidden();
    expect(api.calls).toHaveLength(26);

    const definitions = async () => Promise.all(["collections", "test-suites", "flows", "tools", "environments"]
      .map((name) => app.stored<({ projectId?: string } & Record<string, unknown>)[]>(name)));
    const portableDefinitions = async () => {
      const projects = await app.stored<{ id: string; name: string }[]>("projects");
      const names = new Map(projects.map(({ id, name }) => [id, name]));
      return (await definitions()).map((items) => items.map(({ projectId, ...item }) =>
        projectId ? { ...item, projectName: names.get(projectId) } : item));
    };
    const before = await definitions();
    const beforeExport = await portableDefinitions();
    await app.start();
    expect(await definitions()).toEqual(before);
    const roundTripFile = info.outputPath("workspace.json");
    await exportFile(app, roundTripFile);
    const contents = JSON.parse(await readFile(roundTripFile, "utf8"));
    const context = app.page.context();
    await app.page.goto(`http://127.0.0.1:${process.env.RR_VERIFY_PORT ?? 47631}/__rr/blank`);
    await context.setStorageState({ cookies: await context.cookies(), origins: [] });
    await app.open({ environment: null, collections: [], environments: [] });
    await app.importFile("workspace.json", contents);
    expect(await portableDefinitions()).toEqual(beforeExport);
    expect(api.calls).toHaveLength(26);
  });
}

for (const theme of ["light", "dark"] as const) {
  for (const [width, height] of [[1280, 820], [900, 600]]) {
    test(`the workspace in ${theme} at ${width}×${height}`, async ({ app, api }, info) => {
      test.setTimeout(75_000);
      if (recording || (compareBetaBase && info.project.name === "before")) return;
      await app.page.clock.install({ time: journeyTime });
      const legacy = info.project.name === "before";
      if (legacy) await restoreOld(app, theme);
      else {
        await importOld(app, theme);
        await replay(app, api, "beta", JSON.parse(await readFile(path.join(fixtureDir, "calls.json"), "utf8")) as Trace);
      }
      const shot = (view: string) => app.shot(`${view}-${theme}-${width}x${height}`);
      await quick(app, "List orders", "Requests");
      await expect(app.root.getByRole("textbox", { name: "URL" })).toHaveValue("{{baseUrl}}/orders");
      await app.page.setViewportSize({ width, height });
      if (legacy) {
        const legacySide = app.page.getByRole("complementary", { name: "Collections and history" });
        if (width < 1100) await expect(legacySide).toBeHidden();
        if (!(await legacySide.isVisible())) await app.page.keyboard.press("Control+b");
        await expect(legacySide).toBeVisible();
      } else {
        await app.showSidebar();
      }
      await shot("library");
      if (legacy) {
        await app.page.getByRole("tab", { name: "History", exact: true }).click();
        await expect(app.page.locator(".hist-row").first()).toBeVisible();
      } else {
        await app.goTo("Runs");
        await expect(app.root.locator(".runs-row").first()).toBeVisible();
      }
      await shot("runs");
      await quick(app, "Order flow", "Flows");
      await expect(app.root.getByRole("textbox", { name: "Flow name" })).toHaveValue("Order flow");
      if (!legacy) await expect(app.root.locator(".steps-view")).toBeVisible();
      else await expect(app.root.locator(".react-flow__node").first()).toBeVisible();
      await shot("flow");
      await quick(app, "Order lookup", "Tools");
      await expect(app.root.getByText("Order status", { exact: true })).toBeVisible();
      await expect(app.root.getByText("Lamp", { exact: true })).toBeVisible();
      await shot("tool");
    });
  }
}
