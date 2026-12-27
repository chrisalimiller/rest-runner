// Second review of "Where this request is used": the places offered in a flow, each use's own result.
import type { Collection } from "../../src/lib/collections";
import type { Flow, FlowEdge, FlowNode, RunRequestNode } from "../../src/lib/flows/types";
import type { SavedSuite } from "../../src/lib/testing/types";
import type { Tool } from "../../src/lib/tools/types";
import { environments, expect, request, saved, suite, test, type Api, type App, type Seed } from "../check";
import { everyStoredByte } from "../runs";

const position = { x: 80, y: 160 };
const paths = ["source", "a", "b", "c", "d", "row"];
const collections: Collection[] = [{ id: "requests", name: "Requests", items: paths.map((p) => saved(request(p, `{{baseUrl}}/${p}`, { name: `Request ${p}` }))) }];
const step = (id: string, more: Partial<RunRequestNode> = {}): RunRequestNode => ({ id, label: id, type: "run-request", position, requestId: id, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true, ...more });
const wire = (source: string, sourceHandle: FlowEdge["sourceHandle"], target: string): FlowEdge => ({ id: `${source}-${sourceHandle}-${target}`, source, sourceHandle, target });
const start: FlowNode = { id: "start", type: "start", position };
const schedule: FlowNode = { id: "schedule", type: "schedule", position, enabled: false, schedule: { kind: "interval", everyMinutes: 60 } } as unknown as FlowNode;
const choose: FlowNode = { id: "if", type: "if", position, condition: { source: "variable", property: "baseUrl", op: "contains", expected: "/local" } };
const loop: FlowNode = { id: "loop", type: "loop", position, data: { name: "rows.csv", text: "n\n1\n2\n" } };
const linked = (id: string, requestId = "source", more: object = {}) => ({ id, name: id, enabled: true, request: { kind: "linked", requestId, overrides: {} }, preScript: "", postScript: "", assertions: [], ...more });
const suites = (...list: object[]) => list as unknown as Seed["suites"];
const checks = (id: string, name: string, cases: object[], more: object = {}) => ({ ...suite(id, name, []), cases, ...more });
const base: Seed = { collections, more: { expanded: ["requests"] } };

const region = (app: App) => app.root.getByRole("region", { name: "Where this request is used" });
const results = (app: App) => region(app).locator(".where-used-result");
const menu = (app: App) => app.page.getByRole("dialog", { name: "Use this request in" });
const open = async (app: App, path = "source") => {
  await app.openItem(`Request ${path}`);
  await expect(app.root.getByRole("textbox", { name: "URL" })).toBeVisible();
};
const answers = (api: Api) => paths.forEach((p) => api.on(`GET /local/${p}`, { json: { name: p } }));
const runSuite = async (app: App, api: Api, name: string, calls: number) => {
  const from = api.calls.length;
  await app.openItem(name);
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect.poll(() => api.calls.length - from).toBe(calls);
  await expect(app.root.getByRole("button", { name: "Run suite" })).toBeEnabled();
};
const runFlow = async (app: App, api: Api, calls: number) => {
  const from = api.calls.length;
  await app.root.getByRole("button", { name: /^Run(?:$| .+warning)/ }).click();
  await expect.poll(() => api.calls.length - from).toBe(calls);
  await expect(app.root.getByRole("button", { name: /^Run(?:$| .+warning)/ })).toBeVisible();
  return api.calls.slice(from).map((c) => c.replace("GET /local/", ""));
};

/** Every flow, and what it sends with the request at each offered place. "source" is the added one. */
const placed: { name: string; nodes: FlowNode[]; edges: FlowEdge[]; sends: Record<string, string[]> }[] = [
  { name: "only a start", nodes: [start], edges: [], sends: { "": ["source"] } },
  { name: "only a schedule", nodes: [schedule], edges: [], sends: { "": ["source"] } },
  { name: "a note", nodes: [start, { id: "note", type: "note", position, text: "Made-up note" } as FlowNode, step("a")], edges: [wire("start", "next", "a")], sends: { "At the end": ["a", "source"], "After step 1: a": ["a", "source"] } },
  {
    name: "a retry", nodes: [start, step("a", { retry: { times: 2, delayMs: 0 } }), step("b")], edges: [wire("start", "next", "a"), wire("a", "passed", "b")],
    sends: { "At the end": ["a", "b", "source"], "After step 1: a": ["a", "source", "b"], "After step 2: b": ["a", "b", "source"] },
  },
  { name: "an If with one open side", nodes: [start, choose, step("a")], edges: [wire("start", "next", "if"), wire("if", "true", "a")], sends: { "After step 2: a": ["a", "source"] } },
  {
    name: "a step after a loop", nodes: [start, loop, step("row"), step("a")], edges: [wire("start", "next", "loop"), wire("loop", "row", "row"), wire("row", "passed", "loop"), wire("loop", "done", "a")],
    sends: { "At the end": ["row", "row", "a", "source"], "After step 1: rows.csv": ["row", "row", "source", "a"], "After step 2: row": ["row", "source", "row", "source", "a"], "After step 3: a": ["row", "row", "a", "source"] },
  },
  { name: "a loop without a body", nodes: [start, loop], edges: [wire("start", "next", "loop")], sends: { "At the end": ["source"], "After step 1: rows.csv": ["source"] } },
  {
    name: "a Parallel", nodes: [start, { id: "parallel", type: "parallel", position } as FlowNode, step("a"), step("b"), { id: "join", type: "join", position } as FlowNode],
    edges: [wire("start", "next", "parallel"), wire("parallel", "branches", "a"), wire("parallel", "branches", "b"), wire("a", "passed", "join"), wire("b", "passed", "join")],
    sends: { "At the end": ["a", "b", "source"], "After step 2: a": ["a", "b", "source"], "After step 3: b": ["a", "b", "source"], "After step 4: ": ["a", "b", "source"] },
  },
  {
    name: "a node nobody reaches", nodes: [start, step("a"), step("d")], edges: [wire("start", "next", "a")],
    sends: { "After step 1: a": ["a", "source"] },
  },
];
for (const { name, nodes, edges, sends } of placed)
  test(`each place offered in a flow with ${name} is run once a pass, and Undo gives the flow back`, async ({ app, api }) => {
    answers(api);
    const flow: Flow = { id: "flow", name: "Made-up flow", description: "", nodes, edges };
    await app.open({ ...base, flows: [flow] });
    await open(app);
    const before = JSON.stringify(await app.stored("flows"));
    const choices = Object.keys(sends);
    for (const [at, choice] of choices.entries()) {
      if (at > 0) await open(app);
      await app.root.getByRole("button", { name: "Use this request in…" }).click();
      await menu(app).getByRole("button", { name: /^Made-up flow/ }).click();
      if (choice) {
        const offered = (await menu(app).locator(".use-in-list button").allInnerTexts()).map((t) => t.trim());
        expect(offered).toHaveLength(choices.length);
        const exact = offered.find((t) => (choice.endsWith(": ") || choice.startsWith("After step 1: rows") ? t.startsWith(choice.split(":")[0]) : t === choice));
        expect(exact, `${choice} among ${offered.join(" | ")}`).toBeDefined();
        await menu(app).locator(".use-in-list button").nth(offered.indexOf(exact!)).click();
      }
      await expect(app.root.locator(".react-flow__node").first()).toBeVisible();
      const sent = await runFlow(app, api, sends[choice].length);
      const same = name === "a Parallel" ? [...sent].sort() : sent;
      expect(same, choice).toEqual(name === "a Parallel" ? [...sends[choice]].sort() : sends[choice]);
      await app.page.locator(".toast").getByRole("button", { name: "Undo" }).click();
      await expect.poll(async () => JSON.stringify(await app.stored("flows"))).toBe(before);
    }
  });

test("a stopped suite run keeps the result of the case that ended, and the other was not run", async ({ app, api }) => {
  answers(api);
  api.on("GET /local/a", { delayMs: 4000, json: {} });
  const cases = [linked("ended"), linked("held", "source", { request: { kind: "linked", requestId: "source", overrides: { url: "{{baseUrl}}/a" } } })];
  await app.open({ ...base, suites: suites(checks("s", "Stopped checks", cases)) });
  await app.openItem("Stopped checks");
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect.poll(() => api.calls.length).toBe(2);
  await app.root.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Run suite" })).toBeEnabled();
  await open(app);
  await expect(results(app)).toHaveText([/^Passed today/, "Not run last time"]);
});

test("a stopped flow says so on the step that was held, not on the one before", async ({ app, api }) => {
  answers(api);
  let n = 0;
  api.on("GET /local/source", () => ({ json: {}, delayMs: ++n === 2 ? 4000 : 0 }));
  const flow: Flow = { id: "flow", name: "Made-up flow", description: "", nodes: [start, step("one", { requestId: "source" }), step("two", { requestId: "source" }), step("three", { requestId: "source" })], edges: [wire("start", "next", "one"), wire("one", "passed", "two"), wire("two", "passed", "three")] };
  await app.open({ ...base, flows: [flow] });
  await app.openItem("Made-up flow");
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect.poll(() => api.calls.length).toBe(2);
  await app.root.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Run", exact: true })).toBeVisible();
  await open(app);
  await expect(results(app)).toHaveText([/^Passed today/, "Stopped", "Not run last time"]);
});

test("a run that a crash cut off keeps the results it had", async ({ separate, api }) => {
  answers(api);
  api.on("GET /local/a", { delayMs: 60_000, json: {} });
  api.on("GET /local/b", { status: 500, json: {} });
  const over = (path: string) => ({ request: { kind: "linked", requestId: "source", overrides: { url: `{{baseUrl}}/${path}` } } });
  const before = await separate.launch();
  await before.open({ ...base, suites: suites(checks("s", "Cut off checks", [linked("passes"), linked("fails", "source", over("b")), linked("held", "source", over("a"))])) });
  await before.openItem("Cut off checks");
  await before.root.getByRole("button", { name: "Run suite" }).click();
  await expect.poll(() => api.calls.length).toBe(3);
  // Results are written every 2 seconds, and local storage reaches the disk a few seconds after a change.
  await before.page.waitForTimeout(6000);
  await separate.crash();
  const app = await separate.launch();
  await app.start();
  await open(app);
  await expect(results(app)).toHaveText([/^Passed today/, /^Failed: .*500/, "Not run last time"]);
});

test("a case added after the last run has not run, and the others keep their results", async ({ app, api }) => {
  answers(api);
  await app.open({ ...base, suites: suites(checks("s", "Growing checks", [linked("first")])) });
  await runSuite(app, api, "Growing checks", 1);
  await open(app);
  await app.root.getByRole("button", { name: "Use this request in…" }).click();
  await menu(app).getByRole("button", { name: /^Growing checks/ }).click();
  await expect.poll(async () => (await app.stored<SavedSuite[]>("test-suites"))[0].cases.length).toBe(2);
  await open(app);
  await expect(results(app)).toHaveText([/^Passed today/, "Not run last time"]);
});

test("a suite run from inside a flow gives each case its own result", async ({ app, api }) => {
  answers(api);
  api.on("GET /local/b", { status: 500, json: {} });
  const cases = [linked("passes"), linked("fails", "source", { request: { kind: "linked", requestId: "source", overrides: { url: "{{baseUrl}}/b" } } })];
  const flow: Flow = { id: "flow", name: "Made-up flow", description: "", nodes: [start, { id: "suite", type: "run-suite", position, suiteId: "s", retry: { times: 1, delayMs: 0 } } as FlowNode], edges: [wire("start", "next", "suite")] };
  await app.open({ ...base, suites: suites(checks("s", "Inner checks", cases)), flows: [flow] });
  await app.openItem("Made-up flow");
  await runFlow(app, api, 4);
  await open(app);
  await expect(results(app)).toHaveText([/^Passed today/, /^Failed: .*500/]);
});

test("a skipped call has not run, and says so beside the one that failed", async ({ app, api }) => {
  api.on("GET /local/source", { status: 500, json: {} });
  const call = { requestId: "source", mappings: {}, write: false };
  const tool = {
    id: "tool", name: "Made-up lookup", description: "", inputs: [], blocks: [{ id: "b", type: "fields", title: "Answer", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, callId: "one" }],
    calls: [{ id: "one", name: "First call", ...call }, { id: "two", name: "Second call", ...call, mappings: { id: { call: { callId: "one", path: "$.name" } } }, requestId: "needs" }],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
  } as unknown as Tool;
  const needs = saved(request("needs", "{{baseUrl}}/needs/{{id}}", { name: "Request needs" }));
  await app.open({ ...base, collections: [{ ...collections[0], items: [...collections[0].items, needs] }], tools: [tool] });
  await app.openItem("Made-up lookup");
  await app.root.getByRole("button", { name: /^Look up/ }).click();
  await expect.poll(() => api.calls.length).toBe(1);
  await open(app);
  await expect(results(app)).toHaveText([/^Failed: .*500/]);
  await open(app, "needs");
  await expect(results(app)).toHaveText(["Not run last time"]);
  expect(api.calls).toEqual(["GET /local/source"]);
});

test("deleting a run updates a case before Undo expires, and Undo restores its result", async ({ app, api }) => {
  answers(api);
  await app.open({ ...base, suites: suites(checks("s", "Deleted checks", [linked("only")])) });
  await runSuite(app, api, "Deleted checks", 1);
  api.on("GET /local/source", { status: 500, json: {} });
  await runSuite(app, api, "Deleted checks", 1);
  await open(app);
  await expect(results(app)).toHaveText([/^Failed/]);
  await app.openItem("Deleted checks");
  await app.root.getByRole("complementary", { name: "Last run" }).getByRole("button", { name: "Open report" }).click();
  await app.root.getByRole("button", { name: "Run actions" }).click();
  await app.page.getByRole("menuitem", { name: "Delete run" }).click();
  await open(app);
  const notice = app.page.locator(".toast").filter({ hasText: "Deleted the test run" });
  await expect(notice).toBeVisible();
  await expect(results(app)).toHaveText([/^Passed today/]);
  await notice.getByRole("button", { name: "Undo" }).click();
  await expect(results(app)).toHaveText([/^Failed/]);
});

test("a secret in the reason of a failure is masked in the row and its tooltip", async ({ app, api }) => {
  const secret = "synthetic-secret-value-42";
  api.on("GET /local/source", { json: { name: secret } });
  const local = { ...environments[0], vars: [...environments[0].vars, { id: "tok", key: "tok", value: secret, enabled: true, secret: true }] };
  const check = { id: "c", enabled: true, source: "json", property: "$.name", op: "eq", expected: "Ada" };
  await app.open({ ...base, environments: [local], suites: suites(checks("s", "Secret checks", [linked("only", "source", { assertions: [check] })])) });
  await runSuite(app, api, "Secret checks", 1);
  await open(app);
  await expect(results(app)).toHaveText([/^Failed: .*••••/]);
  expect(await region(app).evaluate((el) => el.outerHTML)).not.toContain(secret);
  expect(await everyStoredByte(app.page)).not.toContain(secret);
});

test("saved runs are not read again while a run goes on, or while another item is edited", async ({ app, api }) => {
  answers(api);
  await app.page.addInitScript(() => {
    const seen = ((window as unknown as { reads: { pieces: number } }).reads = { pieces: 0 });
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...args) {
      if (this.name === "pieces") seen.pieces += 1;
      return getAll.apply(this, args);
    };
  });
  const reads = () => app.page.evaluate(() => (window as unknown as { reads: { pieces: number } }).reads.pieces);
  const rows = `n\n${Array.from({ length: 40 }, (_, i) => i).join("\n")}\n`;
  await app.open({ ...base, suites: suites(checks("s", "Row checks", [linked("each")], { data: { name: "rows.csv", text: rows } }), checks("t", "Other checks", [linked("other")])) });
  await runSuite(app, api, "Other checks", 1);
  await runSuite(app, api, "Row checks", 40);
  await open(app);
  await expect(results(app)).toHaveText([/^Passed today/, /^Passed today/]);
  api.on("GET /local/source", { json: {}, delayMs: 60 });
  await app.openItem("Row checks");
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await open(app);
  await expect(results(app).first()).toHaveText("Running");
  const from = await reads();
  const url = app.root.getByRole("textbox", { name: "URL" });
  await url.press("End");
  await url.pressSequentially("?made=up", { delay: 60 });
  await expect(results(app).first()).toHaveText("Running");
  expect(api.calls.length).toBeGreaterThan(45);
  expect(await reads(), "runs read while rows came in").toBe(from);
  await expect(results(app).first()).toHaveText(/^Passed today/, { timeout: 15_000 });
  // Only the run that just ended is new.
  expect((await reads()) - from).toBeLessThanOrEqual(1);
});

test("switching requests quickly never shows the results of the one before", async ({ app, api }) => {
  answers(api);
  api.on("GET /local/a", { status: 500, json: {} });
  await app.open({ ...base, suites: suites(checks("s", "Source checks", [linked("one")]), checks("t", "Other checks", [linked("two", "a")])) });
  await runSuite(app, api, "Source checks", 1);
  await runSuite(app, api, "Other checks", 1);
  for (let i = 0; i < 6; i++) {
    await app.openItem("Request source");
    await app.openItem("Request a");
  }
  await expect(results(app)).toHaveText([/^Failed: .*500/]);
  await app.openItem("Request source");
  await expect(results(app)).toHaveText([/^Passed today/]);
});
