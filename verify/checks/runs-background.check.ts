// A run belongs to the app: closing its tab, going to another section or opening its page again does not end it or send anything
// twice, and an app that is closed in the middle keeps what was done. The calls are counted where they arrive.
import type { Page } from "@playwright/test";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import type { KeyedItem, StoredPiece, StoredRun } from "../../src/lib/runs/record";
import type { Tool } from "../../src/lib/tools/types";
import { assertion, expect, request, saved, suite, test, testCase, type App, type Seed } from "../check";

const CLOSED = "The app closed during this run. The last results may be missing.";
const ROWS = Array.from({ length: 50 }, (_, i) => i + 1);

/** The saved runs of one kind, the oldest first, with their items in the order they were saved. A later item of a key takes the place of the first. */
function storedRuns(page: Page, kind: string) {
  return page.evaluate(async (kind) => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))));
    const db = await result(indexedDB.open("rest-runner-runs"));
    if (!db.objectStoreNames.contains("runs")) return db.close(), [];
    const tx = db.transaction(["runs", "pieces"]);
    const [runs, pieces] = (await Promise.all([result(tx.objectStore("runs").getAll()), result(tx.objectStore("pieces").getAll())])) as [StoredRun[], StoredPiece[]];
    db.close();
    return runs
      .filter((r) => r.summary.subject.kind === kind)
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
      .map((r) => {
        const items = new Map<string, unknown>();
        for (const p of pieces.filter((p) => p.runId === r.id && p.seq > 0).sort((a, b) => a.seq - b.seq)) for (const { key, item } of JSON.parse(new TextDecoder().decode(p.json)) as KeyedItem[]) items.set(key, item);
        return { summary: r.summary, items: [...items.values()] };
      });
  }, kind);
}

/** Answers `GET /local/people/<n>` for each n after `delayMs`, and notes when each answer left. */
function people(api: { on: (call: string, reply: () => { json: unknown; delayMs: number }) => void }, delayMs: number, numbers = ROWS) {
  const answered = new Map<number, number>();
  for (const n of numbers)
    api.on(`GET /local/people/${n}`, () => {
      setTimeout(() => answered.set(n, Date.now()), delayMs);
      return { json: { id: n, name: `Person ${n}` }, delayMs };
    });
  return answered;
}
/** What must be there after the app was closed at `closedAt`: all but the last two seconds, and one for the answer's way. */
const mustBeSaved = (answered: Map<number, number>, closedAt: number) => [...answered].filter(([, at]) => at < closedAt - 3000).map(([n]) => n);

/** The tab bar shows from two tabs on. */
const another = (app: App) => app.page.getByText("Add person", { exact: true }).first().dblclick();

async function startCsv(app: App, numbers = ROWS) {
  await another(app);
  await app.page.getByText("Get person", { exact: true }).first().click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from(["id", ...numbers].join("\n")) });
  await app.root.getByRole("button", { name: `Run ${numbers.length} requests` }).click();
}
const closeTab = (app: App, name: string) => tab(app, name).click({ button: "middle" });
const tab = (app: App, name: string) => app.root.getByRole("tab", { name: new RegExp(name) });
const bar = (app: App) => app.page.locator(".sb-activity");
const calls = (api: { calls: string[] }) => api.calls.filter((c) => c.startsWith("GET /local/people"));
const once = (list: string[]) => expect(list.length, "no call is sent twice").toBe(new Set(list).size);

const slowSuite = suite("slow", "Slow suite", ROWS.slice(0, 20).map((n) => testCase(`c${n}`, `Person ${n} answers`, `{{baseUrl}}/people/${n}`, [assertion(`a${n}`, "status", "", "eq", "200")])));
const node = (id: string, x: number, extra: object): FlowNode => ({ id, position: { x, y: 160 }, ...extra }) as FlowNode;
const suiteFlow: Flow = {
  id: "nightly",
  name: "Nightly",
  description: "",
  nodes: [node("start", 80, { type: "start" }), node("run", 340, { type: "run-suite", suiteId: "slow", retry: { times: 0, delayMs: 0 } })],
  edges: [{ id: "e", source: "start", sourceHandle: "next", target: "run" }],
};

test("50 slow rows go on after their tab is closed, and are all saved", async ({ app, api }) => {
  people(api, 400);
  await app.open();
  await startCsv(app);
  await expect.poll(() => calls(api).length).toBeGreaterThan(4);
  await closeTab(app, "Get person");
  await expect(app.page.getByText("The CSV run of Get person goes on")).toBeVisible();
  await expect(bar(app)).toContainText("Requests running");
  // Opened again in the middle: live, with Stop, and nothing starts over.
  await bar(app).getByRole("button").click();
  await expect(tab(app, "Get person")).toBeVisible();
  await expect(app.root.locator(".batch-send")).toContainText("Stop");
  await expect(app.root.locator(".results-scroll tbody tr").first()).toBeVisible();
  await closeTab(app, "Get person");
  await expect(bar(app)).toContainText("Nothing running", { timeout: 15_000 });
  await expect.poll(async () => (await storedRuns(app.page, "csv"))[0]?.summary.state.at).toBe("ended");
  const [run] = await storedRuns(app.page, "csv");
  expect(run.items).toHaveLength(50);
  expect(run.summary.counts).toMatchObject({ passed: 50, failed: 0, planned: 50 });
  expect(calls(api)).toHaveLength(50);
  once(calls(api));
});

test("a request opened from the list during its CSV run shows the run live", async ({ app, api }) => {
  people(api, 700);
  await app.open();
  await startCsv(app, ROWS.slice(0, 20));
  await expect.poll(() => calls(api).length).toBeGreaterThan(4);
  await closeTab(app, "Get person");
  await app.page.getByText("Get person", { exact: true }).first().click();
  await expect(app.root.locator(".batch-send")).toContainText("Stop");
  await app.root.locator(".batch-send").click();
  await expect(app.root.getByText("Stopped").first()).toBeVisible();
  const sent = calls(api).length;
  await app.page.waitForTimeout(1500);
  expect(calls(api)).toHaveLength(sent);
  once(calls(api));
});

test("a reload in the middle of a CSV run keeps the rows that were done, and sends none again", async ({ app, api }) => {
  const answered = people(api, 500);
  await app.open();
  await startCsv(app);
  await expect.poll(() => answered.size, { timeout: 15_000 }).toBeGreaterThan(38);
  const closedAt = Date.now();
  await app.start();
  const sent = calls(api).length;
  await expect.poll(async () => (await storedRuns(app.page, "csv"))[0]?.summary.state).toMatchObject({ at: "broken", error: CLOSED });
  const [run] = await storedRuns(app.page, "csv");
  const items = run.items as { index: number; outcome: { response: { status: number; body: string } } }[];
  const rows = items.map((i) => i.index + 1);
  // Each saved row is what the server said, and only the last moment is missing.
  for (const { index, outcome } of items) expect(JSON.parse(outcome.response.body)).toEqual({ id: index + 1, name: `Person ${index + 1}` });
  const must = mustBeSaved(answered, closedAt);
  expect(must.length).toBeGreaterThan(5);
  expect(rows).toEqual(expect.arrayContaining(must));
  expect(run.summary.counts).toMatchObject({ passed: rows.length, planned: 50 });
  await app.page.waitForTimeout(1500);
  expect(calls(api)).toHaveLength(sent);
  once(calls(api));
  // Its page says what happened.
  await app.page.keyboard.press("Control+k");
  await app.page.getByRole("option", { name: /Get person.*\d+\/50/ }).last().click();
  await expect(app.root.getByText(CLOSED)).toBeVisible();
});

test("a suite goes on while another section is open, and a reload keeps its cases", async ({ app, api }) => {
  test.setTimeout(60_000);
  const answered = people(api, 300);
  await app.open({ section: "testing", suites: [slowSuite], more: { "test-open-suite": "slow" } });
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect.poll(() => calls(api).length).toBeGreaterThan(1);
  await app.section("Requests");
  await expect(bar(app)).toContainText("Testing running");
  await bar(app).getByRole("button").click();
  await expect(app.root.getByRole("button", { name: /^Stop/ }).first()).toBeVisible();
  await app.section("Flows");
  await expect.poll(async () => (await storedRuns(app.page, "suite"))[0]?.summary.state.at, { timeout: 15_000 }).toBe("ended");
  expect((await storedRuns(app.page, "suite"))[0].items).toHaveLength(20);
  expect(calls(api)).toHaveLength(20);
  once(calls(api));

  answered.clear();
  api.calls.length = 0;
  await app.section("Testing");
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect.poll(() => answered.size, { timeout: 15_000 }).toBeGreaterThan(14);
  const closedAt = Date.now();
  await app.start();
  const sent = calls(api).length;
  await expect.poll(async () => (await storedRuns(app.page, "suite"))[1]?.summary.state).toMatchObject({ at: "broken", error: CLOSED });
  const names = (await storedRuns(app.page, "suite"))[1].items.map((i) => (i as { caseName: string; passed: boolean }).caseName);
  expect(names).toEqual(slowSuite.cases.slice(0, names.length).map((c) => c.name));
  expect(names.length).toBeGreaterThanOrEqual(mustBeSaved(answered, closedAt).length);
  expect(names.length).toBeGreaterThan(0);
  await app.root.locator(".run-row").first().click();
  await expect(app.root.getByText(CLOSED).first()).toBeVisible();
  expect(calls(api)).toHaveLength(sent);
  once(calls(api));
});

test("a flow goes on while another section is open, and a reload keeps the cases of the step it was in", async ({ app, api }) => {
  test.setTimeout(60_000);
  const answered = people(api, 300);
  await app.open({ section: "flows", suites: [slowSuite], flows: [suiteFlow], more: { "flow-open": "nightly" } });
  const run = app.root.getByRole("button", { name: "Run", exact: true });
  await run.click();
  await expect.poll(() => calls(api).length).toBeGreaterThan(1);
  await app.section("Requests");
  await expect(bar(app)).toContainText("Flows running");
  await bar(app).getByRole("button").click();
  await expect(app.root.getByRole("button", { name: "Stop" })).toBeVisible();
  await app.section("Tools");
  await expect.poll(async () => (await storedRuns(app.page, "flow"))[0]?.summary.state.at, { timeout: 15_000 }).toBe("ended");
  expect(calls(api)).toHaveLength(20);
  once(calls(api));

  answered.clear();
  api.calls.length = 0;
  await app.section("Flows");
  await run.click();
  await expect.poll(() => answered.size, { timeout: 15_000 }).toBeGreaterThan(14);
  const closedAt = Date.now();
  await app.start();
  const sent = calls(api).length;
  await expect.poll(async () => (await storedRuns(app.page, "flow"))[1]?.summary.state).toMatchObject({ at: "broken", error: CLOSED });
  const cases = (await storedRuns(app.page, "flow"))[1].items.filter((i) => (i as { part?: string }).part === "case");
  expect(cases.length).toBeGreaterThan(0);
  expect(cases.length).toBeGreaterThanOrEqual(mustBeSaved(answered, closedAt).length);
  await app.root.locator(".run-row").first().click();
  await expect(app.root.getByText(CLOSED).first()).toBeVisible();
  expect(calls(api)).toHaveLength(sent);
  once(calls(api));
});

test("a tab closed while its script runs before the send still sends once, and the answer is in the history", async ({ app, api }) => {
  api.on("GET /local/people", { json: [{ name: "Ada Example" }] });
  await app.open({ collections: [{ id: "c", name: "People", items: [saved(request("list", "{{baseUrl}}/people", { name: "List people", preScript: "const end = Date.now() + 2000; while (Date.now() < end) {}" })), saved(request("add", "{{baseUrl}}/people", { name: "Add person", method: "POST" }))] }] });
  await another(app);
  await app.page.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.getByText("Sending request…")).toBeVisible();
  await closeTab(app, "List people");
  expect(api.calls).toEqual([]);
  await expect.poll(() => api.calls).toEqual(["GET /local/people"]);
  await expect.poll(async () => (await storedRuns(app.page, "send")).length).toBe(1);
  await app.start();
  await app.root.getByRole("tab", { name: "History", exact: true }).click();
  await app.root.locator(".hist-row").first().click();
  await expect(app.root.getByText("Ada Example").first()).toBeVisible();
  expect(api.calls).toHaveLength(1);
});

test("Earlier sends lists more than a handful, and they survive a restart", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await app.open();
  await app.page.getByText("List people", { exact: true }).first().click();
  for (let i = 1; i <= 9; i++) {
    await app.root.getByRole("button", { name: /^Send/ }).click();
    await expect.poll(async () => (await storedRuns(app.page, "send")).length).toBe(i);
  }
  await app.start();
  const earlier = app.root.getByRole("combobox", { name: "Earlier sends of this request" });
  await earlier.click();
  await expect(app.root.getByRole("option", { name: /200/ })).toHaveCount(9);
  await earlier.press("End");
  await expect(app.root.getByRole("option", { name: /200/ }).last()).toBeInViewport();
});

test("every kind of run asks before production, and Cancel sends nothing", async ({ app, api }) => {
  const dialog = app.page.getByRole("dialog").filter({ hasText: "Production environment" });
  const cancel = async () => {
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
  };
  await app.open({ environment: "production", suites: [slowSuite], flows: [suiteFlow], more: { "test-open-suite": "slow", "flow-open": "nightly" } });
  await app.page.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await cancel();
  await startCsv(app, [1, 2]);
  await cancel();
  await app.section("Testing");
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await cancel();
  await app.section("Flows");
  await app.root.getByRole("button", { name: "Run on Production" }).click();
  await cancel();
  await app.page.waitForTimeout(300);
  expect(api.calls).toEqual([]);
  await expect(bar(app)).toContainText("Nothing running");
  expect(await storedRuns(app.page, "csv")).toEqual([]);
});

test("a schedule that comes due while its flow runs is skipped with the reason, and starts nothing", async ({ app, api }) => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  api.on("GET /local/people/1", { json: {} });
  const flow: Flow = {
    ...suiteFlow,
    nodes: [...suiteFlow.nodes, node("daily", 80, { type: "schedule", schedule: { kind: "daily", time: "21:30" }, enabled: true, environmentId: "local" })],
    edges: [...suiteFlow.edges, { id: "s", source: "daily", sourceHandle: "next", target: "run" }],
  };
  await app.page.route("**/local/people/1", async (route) => {
    await held;
    await route.fallback();
  });
  await app.page.clock.install({ time: new Date("2026-12-25T21:29:30Z") });
  await app.open({ section: "flows", suites: [{ ...slowSuite, cases: slowSuite.cases.slice(0, 1) }], flows: [flow], more: { "flow-open": "nightly" } });
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Stop" })).toBeVisible();
  const skipped = async () => {
    await app.page.clock.runFor(5_000);
    return (await app.stored<Record<string, { skipped?: { reason: string }; ranDue?: string }>>("flow-schedules")).daily;
  };
  await expect.poll(skipped).toMatchObject({ skipped: { reason: "the previous run was still going" } });
  expect((await skipped()).ranDue).toBeUndefined();
  answer();
  await expect(app.root.getByRole("button", { name: "Run", exact: true })).toBeVisible();
  await app.page.clock.runFor(40_000);
  expect(calls(api)).toHaveLength(1);
  expect(await storedRuns(app.page, "flow")).toHaveLength(1);
});

test("a lookup goes on while another section is open, and calls once", async ({ app, api }) => {
  people(api, 1500, [1, 2]);
  const call = (n: number) => ({ id: `c${n}`, name: `Person ${n}`, requestId: `p${n}`, write: false, mappings: {} });
  const tool = { id: "pair", name: "A pair", inputs: [], calls: [call(1), call(2)], blocks: [], settings: { environment: { kind: "follow" }, keepHistory: true, runOnOpen: false } } as unknown as Tool;
  await app.open({ section: "tools", tools: [tool], collections: [{ id: "c", name: "People", items: [1, 2].map((n) => saved(request(`p${n}`, `{{baseUrl}}/people/${n}`))) }], more: { "tool-open": "pair" } });
  await app.root.getByRole("button", { name: "Look up" }).click();
  await expect.poll(() => calls(api).length).toBe(2);
  await app.section("Requests");
  await expect(bar(app)).toContainText("Tools running");
  await expect.poll(async () => (await storedRuns(app.page, "lookup"))[0]?.summary.state.at).toBe("ended");
  expect((await storedRuns(app.page, "lookup"))[0].items).toHaveLength(2);
  expect(calls(api)).toHaveLength(2);
});

const LOOKS: Pick<Seed, "theme">[] = [{ theme: "light" }, { theme: "dark" }];
for (const { theme } of LOOKS)
  for (const [width, height] of [[1280, 820], [900, 600]])
    test(`what a run shows with its tab closed, on coming back and after a crash, ${theme} at ${width}x${height}`, async ({ app, api }) => {
      people(api, 600);
      const name = (part: string) => `${part}-${theme}-${width}`;
      await app.open({ theme });
      await startCsv(app);
      await app.page.setViewportSize({ width, height });
      await expect.poll(() => calls(api).length).toBeGreaterThan(9);
      await closeTab(app, "Get person");
      await app.page.waitForTimeout(400);
      await app.shot(name("tab-closed"));
      await bar(app).getByRole("button").first().click();
      await expect(app.root.locator(".results-scroll tbody tr").first()).toBeVisible();
      await app.page.waitForTimeout(400);
      await app.shot(name("back"));
      await expect.poll(() => calls(api).length, { timeout: 15_000 }).toBeGreaterThan(34);
      await app.start();
      await app.page.waitForTimeout(600);
      await app.page.keyboard.press("Control+k");
      const saved = app.page.getByRole("option", { name: /Get person.*\d+\/50/ }).last();
      await saved.click({ timeout: 3000 }).catch(() => app.page.keyboard.press("Escape"));
      await app.page.waitForTimeout(400);
      await app.shot(name("after-crash"));
      await expect(app.root.getByText(CLOSED)).toBeVisible();
    });
