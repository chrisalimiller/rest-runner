import type { Flow, FlowEdge, FlowNode, RunRequestNode } from "../../src/lib/flows/types";
import type { SavedSuite } from "../../src/lib/testing/types";
import type { Tool } from "../../src/lib/tools/types";
import { environments, expect, request, saved, suite, test, type App, type Seed } from "../check";
import { asCsvRuns } from "../runs";
import { addRows, csvFile, ended, sendRows } from "../sheet";

const position = { x: 80, y: 160 };
const step = (id: string, requestId = id): RunRequestNode => ({ id, label: id, type: "run-request", position, requestId, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true });
const wire = (source: string, sourceHandle: FlowEdge["sourceHandle"], target: string): FlowEdge => ({ id: `${source}-${sourceHandle}-${target}`, source, sourceHandle, target });
const def = (path: string) => request(path, `{{baseUrl}}/${path}`, { name: `Request ${path}` });
const named = ["source", "a", "b", "c", "row", "p", "q", "failed", "finish", "unused", "example"];
const items = named.filter((s) => s !== "example").map((s) => s === "source"
  ? { ...saved(def(s)), examples: [{ id: "example", name: "Request example", request: def("example") }] }
  : saved(def(s)));
const start: FlowNode = { id: "start", type: "start", position };
const linked = (id: string, requestId = "source") => ({ id, name: id, enabled: true, request: { kind: "linked", requestId, overrides: {} }, preScript: "", postScript: "", assertions: [] });
const collection = { id: "requests", name: "Requests", projectId: "one", items };
const complex: Flow = {
  id: "complex", name: "Branching flow", description: "",
  nodes: [
    start, { id: "if", type: "if", position, condition: { source: "variable", property: "baseUrl", op: "contains", expected: "/local" } },
    step("a"), step("b"), step("c"), step("failed"),
    { id: "loop", type: "loop", position, data: { name: "rows.csv", text: "row\n1\n2\n" } },
    step("row"),
    { id: "parallel", type: "parallel", position },
    step("p"), step("q"), { id: "join", type: "join", position }, step("finish"),
  ],
  edges: [
    wire("start", "next", "if"), wire("if", "true", "a"), wire("if", "false", "c"),
    wire("a", "passed", "b"), wire("b", "passed", "loop"), wire("b", "failed", "failed"), wire("failed", "passed", "loop"), wire("c", "passed", "loop"),
    wire("loop", "row", "row"), wire("row", "passed", "loop"), wire("loop", "done", "parallel"),
    wire("parallel", "branches", "p"), wire("parallel", "branches", "q"), wire("p", "passed", "join"), wire("q", "passed", "join"), wire("join", "passed", "finish"),
  ],
};
const seed: Seed = {
  collections: [collection],
  more: { expanded: ["one", "two", "requests", "source"], projects: [{ id: "one", name: "One" }, { id: "two", name: "Two" }] },
};
const region = (app: App) => app.root.getByRole("region", { name: "Where this request is used" });
const toggle = (app: App) => region(app).getByRole("button", { name: /^Where this request is used/ });
const trigger = (app: App) => app.root.getByRole("button", { name: /Use this request in/ });
const menu = (app: App) => app.page.getByRole("dialog", { name: "Use this request in" });
const open = (app: App, path = "source") => app.openItem(`Request ${path}`);

test("inserting after step 3 keeps If, Loop, Parallel and failed sides wired and preserves existing send order", async ({ app, api }) => {
  let fail = false;
  for (const name of named) api.on(`GET /local/${name}`, () => ({ status: fail && name === "b" ? 500 : 200, json: { name } }));
  await app.open({ ...seed, flows: [complex] });
  const runFlow = async (paths: string[]) => {
    const from = api.calls.length;
    const run = app.root.getByRole("button", { name: "Run", exact: true });
    await run.click();
    await expect(run).toBeVisible();
    expect(api.calls.slice(from)).toEqual(paths.map((p) => `GET /local/${p}`));
  };
  await app.openItem("Branching flow");
  await runFlow(["a", "b", "row", "row", "p", "q", "finish"]);
  await open(app);
  await trigger(app).press("Enter");
  await menu(app).getByRole("button", { name: /^Branching flow/ }).press("Enter");
  await expect(menu(app).getByRole("button", { name: "At the end", exact: true })).toBeFocused();
  await menu(app).getByRole("button", { name: /^After step 3: b$/ }).press("Enter");
  const stored = (await app.stored<Flow[]>("flows"))[0];
  const added = stored.nodes.find((n) => n.type === "run-request" && n.requestId === "source")!;
  expect(stored.edges.filter((e) => e.source !== added.id && e.target !== added.id)).toEqual(complex.edges.filter((e) => e.id !== "b-passed-loop"));
  expect(stored.edges.filter((e) => e.source === added.id || e.target === added.id)).toMatchObject([
    { source: "b", sourceHandle: "passed", target: added.id }, { source: added.id, sourceHandle: "passed", target: "loop" },
  ]);
  await runFlow(["a", "b", "source", "row", "row", "p", "q", "finish"]);
  fail = true;
  await runFlow(["a", "b", "failed", "row", "row", "p", "q", "finish"]);
});

test("the step number in Where used agrees with the number in the insertion menu", async ({ app }) => {
  await app.open({ ...seed, flows: [complex] });
  await open(app, "b");
  const label = await region(app).getByRole("button", { name: /^Open Branching flow/ }).getAttribute("aria-label");
  await trigger(app).click();
  await menu(app).getByRole("button", { name: /^Branching flow/ }).click();
  await expect(menu(app).getByRole("button", { name: /^After step 3: b$/ })).toBeVisible();
  expect(label).toBe("Open Branching flow, Step 3");
});

test("At the end of a flow adds a step the flow can run", async ({ app, api }) => {
  const terminal: Flow = {
    ...complex, name: "Ends explicitly",
    nodes: [start, step("a"), { id: "end", type: "end-row", position, result: "passed", reason: "" }],
    edges: [wire("start", "next", "a"), wire("a", "passed", "end")],
  };
  for (const path of ["a", "source"]) api.on(`GET /local/${path}`, { json: { path } });
  await app.open({ ...seed, flows: [terminal] });
  await open(app);
  await trigger(app).click();
  await menu(app).getByRole("button", { name: /^Ends explicitly/ }).click();
  await menu(app).getByRole("button", { name: "At the end", exact: true }).click();
  const run = app.root.getByRole("button", { name: /^Run(?:$| .+warning)/ });
  await run.click();
  await expect(run).toBeVisible();
  expect(api.calls).toEqual(["GET /local/a", "GET /local/source"]);
});

test("a configured secret used as a literal step value is absent from the usage row and its titles", async ({ app, api }) => {
  const synthetic = "synthetic-case-value-42";
  const flow: Flow = { ...complex, name: "Uses a step value", nodes: [start, { ...step("consumer", "source"), takes: [{ name: "token", value: synthetic }] }], edges: [wire("start", "next", "consumer")] };
  const withSecret = environments.map((e) => ({ ...e, vars: [...e.vars, { id: `${e.id}-test`, key: "token", value: synthetic, enabled: true, secret: true }] }));
  await app.open({ ...seed, environments: withSecret, flows: [flow] });
  await open(app);
  const detail = region(app).locator(".where-used-detail");
  await expect(detail).toContainText("Takes {{token}}");
  expect(await detail.getAttribute("title")).not.toContain(synthetic);
  expect(await detail.textContent()).not.toContain(synthetic);
  expect(api.calls).toEqual([]);
});

test("counts distinguish suite identities, duplicate names, examples and an unreachable flow reference", async ({ app }) => {
  const suites = [
    { ...suite("first", "Same name", []), projectId: "one", cases: [linked("a"), linked("b")] },
    { ...suite("second", "Same name", []), projectId: "two", cases: [linked("c")] },
    { ...suite("example", "Example checks", []), projectId: "removed-project", cases: [linked("d", "example")] },
  ] as unknown as Seed["suites"];
  const flow: Flow = { ...complex, name: "Disconnected reference", nodes: [start, step("unused", "source")], edges: [] };
  await app.open({ ...seed, suites, flows: [flow] });
  await open(app);
  await expect(region(app).getByRole("listitem")).toHaveCount(5);
  await expect(region(app).getByRole("listitem").filter({ hasText: "Example checks" })).toContainText("Via example Request example.");
  const inactive = region(app).getByRole("listitem").filter({ hasText: "Disconnected reference" });
  await expect(inactive.getByRole("button", { name: "Open Disconnected reference" })).toBeVisible();
  expect(await inactive.textContent()).not.toMatch(/Step \d/);
  await app.root.getByRole("textbox", { name: "URL" }).fill("{{baseUrl}}/edited");
  await expect(app.root.getByRole("button", { name: "Used by 2 suites, 1 flow" })).toBeVisible();
  await trigger(app).press("Enter");
  await expect(menu(app).getByRole("textbox", { name: "Filter suites, flows and tools" })).toBeFocused();
  await expect(menu(app).getByRole("button", { name: "Same name One" })).toBeVisible();
  await expect(menu(app).getByRole("button", { name: "Same name Two" })).toBeVisible();
  await expect(menu(app).getByRole("button", { name: /Example checks/ })).not.toContainText("removed-project");
  await app.page.keyboard.press("Escape");
  await expect(trigger(app)).toBeFocused();
  await open(app, "example");
  await expect(region(app).getByRole("listitem")).toHaveCount(1);
});

test("delete keeps the case runnable and describes what the flow and tool will display", async ({ app, api }) => {
  const flow: Flow = { ...complex, name: "Flow using source", nodes: [start, step("source")], edges: [wire("start", "next", "source")] };
  const tool: Tool = {
    id: "tool", name: "Tool using source", description: "", inputs: [], blocks: [],
    calls: [{ id: "call", name: "Source", requestId: "source", mappings: {}, write: false }],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
  };
  const suites = [{ ...suite("checks", "Checks using source", []), cases: [linked("case")] }] as unknown as Seed["suites"];
  api.on("GET /local/source", { json: { name: "Synthetic answer" } });
  await app.open({ ...seed, suites, flows: [flow], tools: [tool] });
  await open(app);
  await app.showSidebar();
  await app.sidebar.getByRole("treeitem", { name: /Request source/ }).focus();
  await app.page.keyboard.press("Shift+F10");
  await app.page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  const dialog = app.page.getByRole("dialog", { name: "Delete used request" });
  const copy = await dialog.locator("p").innerText();
  expect(copy).toContain("Used by 1 suite, 1 flow, 1 tool.");
  expect(copy).toContain("Its test case keeps its own copy.");
  await dialog.getByRole("button", { name: "Delete anyway" }).click();
  expect((await app.stored<SavedSuite[]>("test-suites"))[0].cases[0].request.kind).toBe("own");
  await app.openItem("Checks using source");
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect.poll(() => [...api.calls]).toEqual(["GET /local/source"]);
  await app.openItem("Tool using source");
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(app.root.getByText(/This request was deleted from the library/).first()).toBeVisible();
  await app.openItem("Flow using source");
  await expect(app.root.getByRole("button", { name: "Run", exact: true })).toBeDisabled();
  await app.root.locator('.react-flow__node[data-id="source"]').click();
  await expect(app.root.getByText(/The saved request this step runs was deleted/).first()).toBeVisible();
  expect(copy).toContain("the flow step and the tool call will need another request.");
});

test("two CSV inputs appear as two uses, with the newest run for a reused input", async ({ app, api }) => {
  api.on("GET /local/source", { json: { name: "Synthetic answer" } });
  await app.open(seed);
  await open(app);
  const run = async (csv?: string) => {
    if (csv) await addRows(app, csvFile("id\n1\n2\n", csv));
    else await app.command("Add rows or a CSV");
    const from = api.calls.length;
    await sendRows(app).click();
    await expect.poll(() => api.calls.slice(from)).toEqual(["GET /local/source", "GET /local/source"]);
    await ended(app);
    await app.root.getByRole("button", { name: "Edit request" }).click();
  };
  await run("first.csv");
  await run();
  await run("second.csv");
  // As a version that sent CSV files left them.
  await asCsvRuns(app.page);
  await app.start();
  await app.root.getByRole("button", { name: "Edit request" }).click();
  const rows = region(app).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("second.csv");
  await expect(rows.nth(1)).toContainText("first.csv");
  expect(api.calls).toHaveLength(6);
});

test("the usage row does not attribute a value to a step on the other side of an If", async ({ app, api }) => {
  const choose: FlowNode = {
    id: "if", type: "if", position,
    condition: { source: "variable", property: "baseUrl", op: "contains", expected: "/choose-true" },
  };
  const producer: FlowNode = { id: "var", label: "True-side producer", type: "set-var", position, name: "token", value: "true-side" };
  const read = request("read", "{{baseUrl}}/read/{{token}}", { name: "Read value" });
  const use = { ...step("read"), takes: [{ name: "token", value: "{{token}}" }] };
  const flow: Flow = {
    ...complex, name: "Opposite branches", nodes: [start, choose, producer, use],
    edges: [wire("start", "next", "if"), wire("if", "true", "var"), wire("if", "false", "read")],
  };
  const local = environments[0];
  api.on("GET /local/read/environment-value", { json: { name: "Synthetic answer" } });
  await app.open({
    ...seed,
    collections: [{ ...collection, items: [saved(read)] }],
    flows: [flow],
    environments: [{ ...local, vars: [...local.vars, { id: "token", key: "token", value: "environment-value", enabled: true }] }],
  });
  await app.openItem("Opposite branches");
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect.poll(() => [...api.calls]).toEqual(["GET /local/read/environment-value"]);
  await app.openItem("Read value");
  await expect(region(app).getByRole("listitem")).toContainText("Takes {{token}}");
  expect(await region(app).getByRole("listitem").innerText()).not.toContain("from True-side producer");
});

test("each linked case shows its own latest result when the suite has mixed outcomes", async ({ app, api }) => {
  api.on("GET /local/source", { status: 200, json: { name: "Synthetic answer" } });
  api.on("GET /local/failure", { status: 500, json: { error: "Synthetic failure" } });
  const suites = [{
    ...suite("checks", "Mixed results", []),
    cases: [
      linked("passes"),
      { ...linked("fails"), request: { kind: "linked", requestId: "source", overrides: { url: "{{baseUrl}}/failure" } } },
    ],
  }] as unknown as Seed["suites"];
  await app.open({ ...seed, suites });
  await app.openItem("Mixed results");
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect.poll(() => [...api.calls]).toEqual(["GET /local/source", "GET /local/failure"]);
  await expect(app.root.getByRole("button", { name: "Run suite" })).toBeEnabled();
  await open(app);
  const row = (caseNumber: number) => region(app).getByRole("listitem").filter({ has: app.page.getByRole("button", { name: `Open Mixed results, Case ${caseNumber}` }) });
  await expect(row(2).locator(".where-used-result")).toContainText(/Failed|failed/);
  expect(await row(1).locator(".where-used-result").innerText()).toMatch(/^Passed/);
});

for (const [width, height, theme, count] of [[1280, 820, "light", 1], [1280, 820, "dark", 200], [900, 600, "dark", 200]] as const) {
  test(`long answer and ${count} uses at ${width}×${height} in ${theme}`, async ({ app, api }) => {
    await app.page.setViewportSize({ width, height });
    api.on("GET /local/source", { json: { lines: Array.from({ length: 130 }, (_, i) => `Synthetic answer line ${i}`) } });
    const suites = [{ ...suite("checks", "A long suite name that should remain readable in its tooltip".repeat(3), []), cases: Array.from({ length: count }, (_, i) => linked(`case-${i}`)) }] as unknown as Seed["suites"];
    await app.open({ ...seed, suites, theme });
    await open(app);
    await app.root.getByRole("button", { name: /^Send/ }).click();
    if (width === 900) {
      await expect(toggle(app)).toHaveAttribute("aria-expanded", "false");
      await app.root.getByRole("tab", { name: "Response", exact: true }).click();
    }
    const body = app.root.locator(".response-body");
    await expect(body).toContainText("Synthetic answer line");
    if (await toggle(app).count()) {
      if (await toggle(app).getAttribute("aria-expanded") === "true") await toggle(app).press("Enter");
      const folded = Math.round((await body.boundingBox())!.height);
      await app.shot(`answer-folded-${width}-${theme}`);
      await toggle(app).press("Enter");
      await expect(region(app).getByRole("listitem")).toHaveCount(count);
      const expanded = Math.round((await body.boundingBox())!.height);
      await app.shot(`answer-expanded-${width}-${theme}`);
      expect.soft(expanded, `response viewport at ${width}x${height}: folded ${folded}px, expanded ${expanded}px`).toBeGreaterThanOrEqual(Math.floor((folded * 2) / 3));
      await region(app).getByRole("listitem").last().getByRole("button", { name: /^Open / }).focus();
      expect(await region(app).getByRole("listitem").last().getByRole("button", { name: /^Open / }).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    }
  });
}
