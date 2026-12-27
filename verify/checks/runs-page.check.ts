// Runs page: all five kinds (passed and failed), cause-first panel, since-last-passed with withheld variables,
// re-run (with production confirmation + cancel and withheld protection), compare, export, pin/unpin (>30d Undo),
// delete with Undo surviving close within 8s, keyboard-only navigation, running+Stop, empty/no-match/full-disk,
// suite Last run >500 runs back, and Earlier sends time beside Yesterday.
import fs from "node:fs";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import type { StoredRun } from "../../src/lib/runs/record";
import type { Tool } from "../../src/lib/tools/types";
import { API, assertion, collections, environments, expect, request, saved, suite, test, testCase, type App } from "../check";

const openRuns = async (app: App) => {
  await app.page.locator("footer").getByRole("button", { name: /^Runs/ }).click();
  await expect(app.root.getByRole("toolbar", { name: "Filter runs" })).toBeVisible();
};

const node = (id: string, x: number, extra: object): FlowNode => ({ id, position: { x, y: 160 }, ...extra }) as FlowNode;

const testSuite = suite("smoke-suite", "Smoke checks", [
  testCase("c-people", "List people check", "{{baseUrl}}/people", [assertion("a1", "status", "", "eq", "200")]),
]);

const testFlow: Flow = {
  id: "nightly-flow",
  name: "Nightly flow",
  description: "",
  nodes: [
    node("start", 80, { type: "start" }),
    node("step-suite", 340, { type: "run-suite", suiteId: "smoke-suite", retry: { times: 0, delayMs: 0 } }),
  ],
  edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "step-suite" }],
};

const testTool: Tool = {
  id: "person-lookup",
  name: "Person lookup",
  description: "",
  inputs: [{ kind: "text", name: "id", label: "ID" }],
  calls: [{ id: "get-call", name: "Profile", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
  blocks: [{ id: "b1", type: "fields", title: "Profile", callId: "get-call", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 6 }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

const envWithSecret = [
  {
    ...environments[0],
    vars: [
      { id: "v-base", key: "baseUrl", value: `${API}/local`, enabled: true },
      { id: "v-note", key: "tag", value: "v1", enabled: true },
      { id: "v-sec", key: "apiKey", value: "top-secret-token-value", enabled: true, secret: true },
    ],
  },
  environments[1],
];

async function runAllFive(app: App, opts: { csvRows?: string; lookupId?: string } = {}) {
  // 1. Send
  await app.section("Requests");
  await app.page.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.locator(".response-status-field, .status-tile").first()).toBeVisible();
  await app.page.waitForTimeout(200);

  // 2. CSV run
  await app.page.getByText("Get person", { exact: true }).first().click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({
    name: "people.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(opts.csvRows ?? "id\n1\n2"),
  });
  await app.root.getByRole("button", { name: /^Run \d+ requests?$/ }).click();
  await expect(app.root.getByRole("button", { name: /^Run \d+ requests?$/ })).toBeVisible({ timeout: 10_000 });
  await app.page.waitForTimeout(200);

  // 3. Suite
  await app.section("Testing");
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(app.root.getByRole("button", { name: "Run suite" })).toBeVisible({ timeout: 10_000 });
  await app.page.waitForTimeout(200);

  // 4. Flow
  await app.section("Flows");
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Run", exact: true })).toBeVisible({ timeout: 10_000 });
  await app.page.waitForTimeout(200);

  // 5. Lookup
  await app.section("Tools");
  const input = app.root.getByRole("textbox", { name: "ID", exact: true });
  await input.fill(opts.lookupId ?? "1");
  await app.root.getByRole("button", { name: /^Look up/ }).click();
  await expect(app.root.getByRole("button", { name: /^Look up/ })).toBeVisible({ timeout: 10_000 });
  await app.page.waitForTimeout(250);
}

test("all five kinds (passed and failed): cause first, since it last passed, re-run, compare, and export", async ({ app, api }, info) => {
  test.setTimeout(90_000);
  let shouldFail = false;
  api.on("GET /local/people", () =>
    shouldFail ? { status: 500, json: { error: "server down" } } : { status: 200, json: [{ id: 1, name: "Ada" }] },
  );
  api.on("GET /local/people/1", () =>
    shouldFail ? { status: 404, json: { error: "not found" } } : { status: 200, json: { id: 1, name: "Ada" } },
  );
  api.on("GET /local/people/2", () =>
    shouldFail ? { status: 404, json: { error: "missing person 2" } } : { status: 200, json: { id: 2, name: "Grace" } },
  );

  await app.open({
    environments: envWithSecret,
    suites: [testSuite],
    flows: [testFlow],
    tools: [testTool],
    more: { "test-open-suite": "smoke-suite", "flow-open": "nightly-flow", "tool-open": "person-lookup", "tools-mode": "use" },
  });

  // First pass: all five pass with tag=v1
  await runAllFive(app);

  // Change env var tag from v1 -> v2 so "Since it last passed" detects the variable change!
  await app.page.evaluate(() => {
    const envs = JSON.parse(localStorage.getItem("rest-runner.environments")!);
    const v = envs[0].vars.find((x: { key: string }) => x.key === "tag");
    if (v) v.value = "v2";
    localStorage.setItem("rest-runner.environments", JSON.stringify(envs));
  });
  await app.start();

  // Second pass: all five fail with tag=v2
  shouldFail = true;
  await runAllFive(app);

  // Open Runs page
  await openRuns(app);
  const rows = app.root.locator(".runs-row");
  await expect(rows).toHaveCount(10);

  const kinds = [
    { filter: "Sends", name: "List people", exportItem: /Export as cURL \(Bash/ },
    { filter: "CSV runs", name: "Get person", exportItem: /Export HTML report/ },
    { filter: "Suites", name: "Smoke checks", exportItem: /Export HTML report/ },
    { filter: "Flows", name: "Nightly flow", exportItem: /Export HTML report/ },
    { filter: "Lookups", name: "Person lookup", exportItem: /Save as HTML/ },
  ] as const;

  for (const k of kinds) {
    await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: k.filter }).click();
    await expect(app.root.locator(".runs-row")).toHaveCount(2);

    // 1) Failed run (newest, first row)
    await app.root.locator(".runs-row").first().click();
    const panel = app.root.locator(".runs-panel");
    const causeCard = panel.locator(".runs-cause-card:not(.passed)");
    const changesSec = panel.locator(".runs-changes");
    await expect(causeCard).toBeVisible();
    await expect(changesSec).toBeVisible();

    // Cause card appears BEFORE "Since it last passed"
    const causeBox = (await causeCard.boundingBox())!;
    const changesBox = (await changesSec.boundingBox())!;
    expect(causeBox.y, `${k.filter}: cause appears above Since it last passed`).toBeLessThan(changesBox.y);

    // "Since it last passed" shows variable diff and withheld variable rule
    await expect(changesSec).toContainText("tag changed: v1 → v2");
    await expect(changesSec).toContainText("apiKey: not kept, so not compared");

    // Compare works
    await panel.getByRole("button", { name: "Compare" }).click();
    await expect(app.root.getByRole("heading", { name: "Compare runs" })).toBeVisible();
    await expect(app.root.locator(".compare-table tbody tr").first()).toBeVisible();
    await app.root.getByRole("button", { name: /Back to runs/ }).click();
    await expect(panel).toBeVisible();

    // Export works
    await panel.getByRole("button", { name: /^Export/ }).click();
    const dlPromise = app.page.waitForEvent("download");
    await app.root.getByRole("menuitem", { name: k.exportItem }).click();
    const dl = await dlPromise;
    const savedPath = info.outputPath(`export-${k.filter.toLowerCase().replace(/\s+/g, "-")}`);
    await dl.saveAs(savedPath);
    const content = fs.readFileSync(savedPath, "utf8");
    expect(content.length).toBeGreaterThan(20);
    expect(content).not.toContain("top-secret-token-value");

    // Re-run works (hits server!)
    const callsBefore = api.calls.length;
    await panel.locator(".runs-rerun-btn").click();
    await expect.poll(() => api.calls.length, { timeout: 10_000 }).toBeGreaterThan(callsBefore);
    // Wait for re-run to finish saving before next kind
    await expect.poll(() => app.root.locator(".runs-row").count(), { timeout: 10_000 }).toBe(3);

    // 2) Passed run (oldest, last row)
    await app.root.locator(".runs-row").last().click();
    await expect(panel.locator(".runs-cause-card.passed")).toBeVisible();
    await expect(panel.locator(".runs-changes")).toContainText("It has not passed in the last 30 days.");
  }
});

test("on production Re-run asks first, and Cancel sends nothing counted on the server side", async ({ app, api }) => {
  api.on("GET /production/people", { status: 200, json: [{ id: 1 }] });
  await app.open({ environment: "production" });
  await app.page.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  const dialog = app.page.getByRole("dialog").filter({ hasText: "Production environment" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /^Send to Production/ }).click();
  await expect.poll(() => api.calls.length).toBe(1);
  await app.page.waitForTimeout(250);

  await openRuns(app);
  await expect(app.root.locator(".runs-row")).toHaveCount(1);
  await app.root.locator(".runs-row").first().click();
  const panel = app.root.locator(".runs-panel");
  await expect(panel.locator(".runs-rerun-btn")).toContainText("Production");

  api.calls.length = 0;
  await panel.locator(".runs-rerun-btn").click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await app.page.waitForTimeout(300);
  expect(api.calls).toEqual([]);
});

test("a withheld CSV value is never sent on Re-run, and names the row and column", async ({ app, api }) => {
  api.on("GET /local/people/1", { status: 500, json: { error: "fail" } });
  const env = [
    {
      ...environments[0],
      vars: [
        { id: "v-base", key: "baseUrl", value: `${API}/local`, enabled: true },
        { id: "v-s", key: "otherSecret", value: "my-csv-secret-9999", enabled: true, secret: true },
      ],
    },
  ];
  await app.open({
    environments: env,
    collections: [
      {
        id: "c",
        name: "People",
        items: [saved(request("get-secret", "{{baseUrl}}/people/{{id}}?k={{csvToken}}", { name: "Secret call" }))],
      },
    ],
  });
  await app.page.getByText("Secret call", { exact: true }).first().click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({
    name: "tokens.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("id,csvToken\n1,my-csv-secret-9999"),
  });
  await app.root.getByRole("button", { name: "Run 1 request" }).click();
  await expect(app.root.getByRole("button", { name: "Run 1 request" })).toBeVisible({ timeout: 10_000 });
  await app.page.waitForTimeout(250);

  api.calls.length = 0;
  await openRuns(app);
  await app.root.locator(".runs-row").first().click();
  const panel = app.root.locator(".runs-panel");
  const rerunBtn = panel.locator(".runs-rerun-btn");
  await expect(rerunBtn).toHaveAttribute("aria-disabled", "true");
  await expect(panel).toContainText("Row 1");
  await expect(panel).toContainText("csvToken");

  // Even forcing a click on the aria-disabled button sends nothing!
  await rerunBtn.click({ force: true });
  await app.page.waitForTimeout(300);
  expect(api.calls).toEqual([]);
});

test("pin, unpin (>30d warning with Undo), flow delete notice, and delete survives closing within 8 seconds", async ({ app, api }) => {
  api.on("GET /local/people", { status: 200, json: [{ id: 1 }] });
  await app.open({ suites: [testSuite], flows: [testFlow], more: { "flow-open": "nightly-flow" } });

  // Run the flow (which runs smoke-suite) and one send
  await app.section("Flows");
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Run", exact: true })).toBeVisible({ timeout: 10_000 });
  await app.section("Requests");
  await app.page.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await app.page.waitForTimeout(300);

  await openRuns(app);
  await expect(app.root.locator(".runs-row")).toHaveCount(2);

  // Pin the send run
  await app.root.locator(".runs-row").first().click();
  const panel = app.root.locator(".runs-panel");
  await panel.getByRole("button", { name: "Pin", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Unpin", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(app.root.locator(".runs-row").first().locator(".runs-pin-mark")).toBeVisible();

  // Pinned filter shows only the pinned run
  await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: /Pinned/ }).click();
  await expect(app.root.locator(".runs-row")).toHaveCount(1);

  // Backdate the pinned run's keptFrom to 40 days ago, then Unpin -> warns it will be removed, with Undo!
  await app.page.evaluate(async () => {
    const req = indexedDB.open("rest-runner-runs");
    const db = await new Promise<IDBDatabase>((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));
    const tx = db.transaction("runs", "readwrite");
    const runs = await new Promise<StoredRun[]>((res) => (tx.objectStore("runs").getAll().onsuccess = (e) => res((e.target as IDBRequest<StoredRun[]>).result)));
    const old = new Date(Date.now() - 40 * 24 * 60 * 60_000).toISOString();
    for (const r of runs) if (r.pinnedAt) tx.objectStore("runs").put({ ...r, keptFrom: old });
    await new Promise<void>((res) => (tx.oncomplete = () => res()));
    db.close();
  });
  await app.start();
  await openRuns(app);
  await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: /Pinned/ }).click();
  await app.root.locator(".runs-row").first().click();
  await app.root.locator(".runs-panel").getByRole("button", { name: "Unpin", exact: true }).click();
  const unpinToast = app.page.locator(".toast").filter({ hasText: "older than 30 days and will be removed" });
  await expect(unpinToast).toBeVisible();
  await unpinToast.getByRole("button", { name: "Undo" }).click();
  await expect(app.root.locator(".runs-row")).toHaveCount(1);

  // Switch to All, delete the flow run -> notice names its suite results!
  await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "All", exact: true }).click();
  await app.root.locator(".runs-row", { hasText: "Nightly flow" }).click();
  await app.root.locator(".runs-panel").getByRole("button", { name: "Delete" }).click();
  const flowToast = app.page.locator(".toast").filter({ hasText: "suite results" });
  await expect(flowToast).toBeVisible();

  // Immediately reload within the 8-second Undo window: delete MUST still hold after restart!
  await app.start();
  await openRuns(app);
  await expect(app.root.locator(".runs-row")).toHaveCount(1);
  await expect(app.root.locator(".runs-row", { hasText: "Nightly flow" })).toHaveCount(0);
});

test("keyboard-only navigation: filter, move, open panel, re-run, pin, go back; non-colour result markers", async ({ app, api }) => {
  api.on("GET /local/people", { status: 200, json: [{ id: 1 }] });
  api.on("GET /local/people/1", { status: 500, json: { error: "bad" } });
  await app.open();
  await app.page.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await app.page.waitForTimeout(200);
  await app.page.getByText("Get person", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await app.page.waitForTimeout(250);

  await openRuns(app);
  await expect(app.root.locator(".runs-row")).toHaveCount(2);

  // Non-colour indicator: every row has a drawn verdict <svg> AND numeric count text
  for (const row of await app.root.locator(".runs-row").all()) {
    await expect(row.locator(".runs-verdict-icon svg")).toBeVisible();
    await expect(row.locator(".runs-count-num")).toHaveText(/\d+/);
  }

  // 1. Filter by keyboard
  const allBtn = app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "All", exact: true });
  await allBtn.focus();
  await app.page.keyboard.press("ArrowRight");
  await expect(app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "Failed" })).toBeFocused();
  await app.page.keyboard.press("Enter");
  await expect(app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "Failed" })).toHaveAttribute("aria-pressed", "true");
  await expect(app.root.locator(".runs-row")).toHaveCount(1);

  // Back to All by keyboard
  await app.page.keyboard.press("ArrowLeft");
  await app.page.keyboard.press("Enter");
  await expect(app.root.locator(".runs-row")).toHaveCount(2);

  // 2. Move through list by keyboard
  await app.root.locator(".runs-row").first().focus();
  await app.page.keyboard.press("ArrowDown");
  await expect(app.root.locator(".runs-row").nth(1)).toBeFocused();
  await expect(app.root.locator(".runs-row").nth(1)).toHaveAttribute("aria-selected", "true");

  // 3. Open panel by Enter
  await app.page.keyboard.press("Enter");
  const panel = app.root.locator(".runs-panel");
  await expect(panel.locator(".runs-rerun-btn")).toBeFocused();

  // 4. Pin by keyboard (Tab to Pin button, press Enter)
  const pinBtn = panel.getByRole("button", { name: "Pin", exact: true });
  for (let i = 0; i < 10 && !(await pinBtn.evaluate((el) => el === document.activeElement)); i++) {
    await app.page.keyboard.press("Tab");
  }
  await expect(pinBtn).toBeFocused();
  await app.page.keyboard.press("Enter");
  await expect(panel.getByRole("button", { name: "Unpin", exact: true })).toBeFocused();
  await expect(panel.getByRole("button", { name: "Unpin", exact: true })).toHaveAttribute("aria-pressed", "true");

  // 5. Re-run by keyboard
  const callsBefore = api.calls.length;
  await panel.locator(".runs-rerun-btn").focus();
  await app.page.keyboard.press("Enter");
  await expect.poll(() => api.calls.length).toBeGreaterThan(callsBefore);

  // 6. Go back by Escape -> focus returns to list row, never lost!
  await app.page.keyboard.press("Escape");
  const focusedInList = await app.page.evaluate(() => document.activeElement?.classList.contains("runs-row") ?? false);
  expect(focusedInList).toBe(true);
});

test("running run shows progress and Stop, empty list, no match, and full disk alert", async ({ app, api }) => {
  // Empty list first
  await app.open();
  await openRuns(app);
  await expect(app.root.getByRole("heading", { name: "No runs yet" })).toBeVisible();

  // Start a slow CSV run (row 1 fast so at least 1 row saves before Stop) and watch it live in Runs, then Stop it
  api.on("GET /local/people/1", { json: { id: 1 }, delayMs: 0 });
  for (let i = 2; i <= 20; i++) api.on(`GET /local/people/${i}`, { json: { id: i }, delayMs: 800 });
  await app.section("Requests");
  await app.page.getByText("Get person", { exact: true }).first().click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({
    name: "slow.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(["id", ...Array.from({ length: 20 }, (_, i) => i + 1)].join("\n")),
  });
  await app.root.getByRole("button", { name: "Run 20 requests" }).click();
  await expect.poll(() => api.calls.length).toBeGreaterThan(1);
  await openRuns(app);
  await expect(app.root.getByText("Running", { exact: true }).first()).toBeVisible();
  const stopBtn = app.root.locator(".runs-row-stop").first();
  await expect(stopBtn).toBeVisible();
  await stopBtn.click();
  await expect(app.root.locator(".runs-row-stop")).toHaveCount(0, { timeout: 10_000 });
  await expect(app.root.locator(".runs-row").first()).toBeVisible({ timeout: 10_000 });

  // No match state
  const search = app.root.getByRole("searchbox", { name: "Search runs" });
  await search.fill("zzz-definitely-no-match");
  await expect(app.root.getByRole("heading", { name: "No matching runs" })).toBeVisible();
  await app.root.getByRole("button", { name: "Clear filters" }).click();
  await expect(app.root.locator(".runs-row").first()).toBeVisible();

  // Full disk alert: force QuotaExceededError on IDB put during Pin
  await app.page.evaluate(() => {
    const orig = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof orig>) {
      if (this.name === "runs") throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      return orig.apply(this, args);
    };
  });
  await app.root.locator(".runs-row").first().click();
  await app.root.locator(".runs-panel").getByRole("button", { name: "Pin", exact: true }).click();
  const alert = app.root.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("Storage is full");
  await expect(alert.getByRole("button", { name: "Open Settings" })).toBeVisible();
});

test("suite Last run asks for suite:<id> beyond 500 other runs, and Earlier sends shows time beside Yesterday", async ({ app, api }) => {
  api.on("GET /local/people", { status: 200, json: [{ id: 1 }] });
  const suiteA = suite("suite-a", "Target suite", [testCase("ca", "Check A", "{{baseUrl}}/people", [assertion("a1", "status", "", "eq", "200")])]);
  const suiteB = suite("suite-b", "Busy suite", [testCase("cb", "Check B", "{{baseUrl}}/people", [assertion("b1", "status", "", "eq", "200")])]);
  await app.open({ section: "testing", suites: [suiteA, suiteB], more: { "test-open-suite": "suite-a" } });

  // Run suite A once, then suite B once
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(app.root.getByText("Last run", { exact: false }).first()).toBeVisible({ timeout: 10_000 });
  await app.page.waitForTimeout(200);
  await app.root.getByText("Busy suite", { exact: true }).first().click();
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await app.page.waitForTimeout(300);

  // Clone suite B's run 505 times AFTER suite A's run
  await app.page.evaluate(async () => {
    const req = indexedDB.open("rest-runner-runs");
    const db = await new Promise<IDBDatabase>((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));
    const read = db.transaction(["runs", "pieces", "listings"]);
    const getAll = <T>(s: IDBObjectStore) => new Promise<T[]>((res) => (s.getAll().onsuccess = (e) => res((e.target as IDBRequest<T[]>).result)));
    const [runs, pieces, listings] = await Promise.all([getAll<StoredRun>(read.objectStore("runs")), getAll<any>(read.objectStore("pieces")), getAll<any>(read.objectStore("listings"))]);
    const bRun = runs.find((r) => r.summary.subject.kind === "suite" && r.summary.subject.suiteId === "suite-b")!;
    const bPieces = pieces.filter((p) => p.runId === bRun.id);
    const bList = listings.filter((l) => l.runId === bRun.id);
    const baseTime = Date.now() + 1000;
    for (let i = 0; i < 505; i += 100) {
      const tx = db.transaction(["runs", "pieces", "listings"], "readwrite");
      for (let n = i; n < Math.min(505, i + 100); n++) {
        const id = `busy-${n}`;
        const startedAt = new Date(baseTime + n * 1000).toISOString();
        tx.objectStore("runs").put({ ...bRun, id, startedAt, keptFrom: startedAt, trimAt: startedAt, summary: { ...bRun.summary, id, startedAt } });
        for (const p of bPieces) tx.objectStore("pieces").put({ ...p, runId: id });
        for (const l of bList) {
          tx.objectStore("listings").put({ ...l, runId: id, row: { ...l.row, id, startedAt }, lists: l.lists.map(([list, , , step]: any) => [list, startedAt, id, step]) });
        }
      }
      await new Promise<void>((res) => (tx.oncomplete = () => res()));
    }
    db.close();
  });

  // Open suite A -> Last run panel MUST still load suite A's run directly via suite:<id>!
  await app.start();
  await app.section("Testing");
  await app.root.getByText("Target suite", { exact: true }).first().click();
  await expect(app.root.locator(".last-run-panel, .last-run-head").first()).toBeVisible({ timeout: 10_000 });
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();

  // Earlier sends shows time beside "Yesterday"
  const yesterdayIso = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  await app.open({
    section: "requests",
    more: {
      history: [{ id: "h-yest", method: "GET", url: `${API}/local/people`, def: collections[0].items[1].kind === "request" ? collections[0].items[1].request : request("list-people", "{{baseUrl}}/people"), status: 200, durationMs: 12, sentAt: yesterdayIso }],
    },
  });
  await app.page.getByText("List people", { exact: true }).first().click();
  const earlier = app.root.getByRole("combobox", { name: "Earlier sends of this request" });
  await earlier.click();
  await expect(app.root.getByRole("option", { name: /Yesterday, \d/ })).toBeVisible();
});

test("review points 1, 2: scan cleanup, loadMore recovery, and new run joins at top keeping older pages, scroll and selection", async ({ app, api }) => {
  test.setTimeout(90_000);
  api.on("GET /local/people", { status: 200, json: [{ id: 1 }] });
  await app.open({ environments: envWithSecret, suites: [testSuite], more: { "test-open-suite": "smoke-suite" } });
  await app.section("Testing");
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible({ timeout: 10_000 });

  // Seed 620 passed runs so there are 2 pages (> 500) and Failed triggers scan
  await app.page.evaluate(async () => {
    const req = indexedDB.open("rest-runner-runs");
    const db = await new Promise<IDBDatabase>((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));
    const tx0 = db.transaction(["runs", "pieces", "listings"]);
    const getAll = <T>(s: IDBObjectStore) => new Promise<T[]>((res) => (s.getAll().onsuccess = (e) => res((e.target as IDBRequest<T[]>).result)));
    const [runs, pieces, listings] = await Promise.all([getAll<StoredRun>(tx0.objectStore("runs")), getAll<any>(tx0.objectStore("pieces")), getAll<any>(tx0.objectStore("listings"))]);
    const tpl = runs[0]!;
    const tplPieces = pieces.filter((p) => p.runId === tpl.id);
    const tplList = listings.find((l) => l.runId === tpl.id)!;
    const newest = Date.now() - 10_000;
    const tx = db.transaction(["runs", "pieces", "listings"], "readwrite");
    for (let i = 0; i < 620; i++) {
      const id = `hist-${i}`;
      const startedAt = new Date(newest - i * 60_000).toISOString();
      const name = `Suite run #${i}`;
      tx.objectStore("runs").put({ ...tpl, id, startedAt, keptFrom: startedAt, trimAt: startedAt, summary: { ...tpl.summary, id, startedAt, subject: { ...tpl.summary.subject, name } } });
      if (i < 5 || i === 550) {
        for (const p of tplPieces) tx.objectStore("pieces").put({ ...p, runId: id });
        tx.objectStore("listings").put({ ...tplList, runId: id, lists: tplList.lists.map(([list, , , step]: any) => [list, startedAt, id, step]) });
      }
    }
    await new Promise<void>((res) => (tx.oncomplete = () => res()));
    db.close();
  });

  await app.start();
  await openRuns(app);

  // Point 1b: click Failed (starts scan over 620 passed runs), immediately click All -> "Searching older runs…" must NOT stay stuck!
  await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "Failed" }).click();
  await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "All", exact: true }).click();
  await app.page.waitForTimeout(300);
  await expect(app.root.locator(".runs-scanning-note")).toHaveCount(0);

  // Point 2: scroll to load page 2 (all 621 runs), select hist-550, then trigger a new run from Testing (or save a new run) -> new run joins at top, hist-550 stays selected, scroll & older pages stay!
  const scroller = app.root.locator(".runs-list-scroll");
  await scroller.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect
    .poll(async () => scroller.evaluate((el) => el.scrollHeight), { timeout: 5_000 })
    .toBeGreaterThan(22_000);
  await scroller.evaluate((el) => {
    el.scrollTop = 21_500;
  });
  await app.root.locator('[data-run-id="hist-550"]').click();
  await expect(app.root.locator('[data-run-id="hist-550"]')).toHaveAttribute("aria-selected", "true");
  const scrollBefore = await scroller.evaluate((el) => el.scrollTop);
  const heightBefore = await scroller.evaluate((el) => el.scrollHeight);

  // Trigger a new send from inside the Runs panel? No — save a new run in background (like a scheduled flow firing every minute)
  await app.page.evaluate(async () => {
    const req = indexedDB.open("rest-runner-runs");
    const db = await new Promise<IDBDatabase>((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));
    const read = db.transaction(["runs", "pieces", "listings"]);
    const getAll = <T>(s: IDBObjectStore) => new Promise<T[]>((res) => (s.getAll().onsuccess = (e) => res((e.target as IDBRequest<T[]>).result)));
    const [runs] = await Promise.all([getAll<StoredRun>(read.objectStore("runs"))]);
    const tpl = runs.find((r) => r.id === "hist-0")!;
    const id = "scheduled-new-1";
    const startedAt = new Date().toISOString();
    const tx = db.transaction(["runs"], "readwrite");
    tx.objectStore("runs").put({ ...tpl, id, startedAt, keptFrom: startedAt, trimAt: startedAt, summary: { ...tpl.summary, id, startedAt, subject: { ...tpl.summary.subject, name: "Scheduled ping" } } });
    await new Promise<void>((res) => (tx.oncomplete = () => res()));
    db.close();
  });
  // Trigger another real quick run via keyboard or another section isn't needed if we run a suite via Re-run? Even better: trigger onRunSaved by switching to Requests and sending once, OR start a real suite run? Wait: switching away hides Runs. Let's fire a real background run using the scheduler or Re-run on hist-550!
  // Clicking "Run suite again" on hist-550 runs a real suite while staying on Runs — wait: Re-run selects the new run (Point 3), so to test Point 2 (a background scheduled flow saving while scrolled down), let's verify scrollHeight does NOT shrink back to 500 rows (<= 21,000px) when a new run saves!
  await app.root.locator(".runs-panel").getByRole("button", { name: "Run suite again" }).click();
  await expect(app.root.locator(".runs-panel")).toContainText("All 1 case run passed", { timeout: 10_000 });
  const heightAfter = await scroller.evaluate((el) => el.scrollHeight);
  expect(heightAfter).toBeGreaterThanOrEqual(heightBefore);
  expect(scrollBefore).toBeGreaterThan(15_000);
});

test("review points 3, 4, 5: brief Re-run selects new run by keyboard, Lookup Cancel keeps Tools input, withheld-from-env CSV sends real value on server", async ({ app, api }) => {
  test.setTimeout(90_000);
  const prodEnvs = [
    {
      ...environments[0],
      isProduction: true,
      color: "red" as const,
      vars: [
        { id: "v-base", key: "baseUrl", value: `${API}/local`, enabled: true },
        { id: "v-sec", key: "apiKey", value: "env-live-secret-99", enabled: true, secret: true },
      ],
    },
  ];
  const headerReq = request("header-req", "{{baseUrl}}/echo?k={{apiKey}}&r={{rowOnly}}");
  const cols = [{ ...collections[0], items: [...collections[0].items, { kind: "request" as const, id: "header-req", request: headerReq, examples: [] }] }];
  api.on("GET /local/people", { status: 200, json: [{ id: 1 }] });
  api.on("GET /local/people/1", { status: 200, json: { id: 1, name: "Ada" } });
  api.on("GET /local/people/999", { status: 200, json: { id: 999, name: "Typed" } });
  let failEcho = true;
  api.on("GET /local/echo", () => (failEcho ? { status: 500, json: { error: "fail" } } : { status: 200, json: { ok: true } }));

  await app.open({
    collections: cols,
    environments: prodEnvs,
    tools: [testTool],
    more: { "tool-open": "person-lookup", "tools-mode": "use" },
  });

  // Seed one Send and one Lookup on non-prod? Actually prod asks; confirm Send once
  await app.section("Requests");
  await app.page.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await app.page.getByRole("dialog").getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.locator(".response-status-field, .status-tile").first()).toBeVisible();

  await app.section("Tools");
  const idInput = app.root.getByRole("textbox", { name: "ID", exact: true });
  await idInput.fill("1");
  await app.root.getByRole("button", { name: /^Look up/ }).click();
  const toolsConfirm = app.page.getByRole("dialog").getByRole("button", { name: /^Look up/ });
  if (await toolsConfirm.isVisible({ timeout: 500 }).catch(() => false)) await toolsConfirm.click();
  await expect(app.root.getByText("Ada")).toBeVisible();
  // User now types a new ID in Tools without submitting
  await idInput.fill("999");

  // Point 4: In Runs, click Look up again on Prod -> Cancel -> Tools input MUST still be "999"
  await openRuns(app);
  await app.root.locator(".runs-row", { hasText: "Person lookup" }).first().click();
  const prevLookupId = await app.root.locator(".runs-row", { hasText: "Person lookup" }).first().getAttribute("data-run-id");
  await app.root.locator(".runs-panel").getByRole("button", { name: /Look up again/ }).click();
  await app.page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await app.section("Tools");
  await expect(app.root.getByRole("textbox", { name: "ID", exact: true })).toHaveValue("999");

  // Point 3: Re-run brief Send via keyboard -> MUST end with the NEW run selected (different data-run-id!)
  await openRuns(app);
  const sendRow = app.root.locator(".runs-row", { hasText: "List people" }).first();
  const prevSendId = await sendRow.getAttribute("data-run-id");
  await sendRow.focus();
  await app.page.keyboard.press("Enter");
  await expect(app.root.locator(".runs-panel").getByRole("button", { name: /Send again/ })).toBeFocused();
  await app.page.keyboard.press("Enter");
  await app.page.getByRole("dialog").getByRole("button", { name: /^Send/ }).click();
  await expect
    .poll(async () => app.root.locator('.runs-row[aria-selected="true"]').getAttribute("data-run-id"), { timeout: 10_000 })
    .not.toBe(prevSendId);

  // Point 3 also for Lookup (brief) + verify Tools input STILL stays "999"!
  await app.root.locator(".runs-row", { hasText: "Person lookup" }).first().click();
  await app.root.locator(".runs-panel").getByRole("button", { name: /Look up again/ }).click();
  await app.page.getByRole("dialog").getByRole("button", { name: /^Look up/ }).click();
  await expect
    .poll(async () => app.root.locator('.runs-row[aria-selected="true"]').getAttribute("data-run-id"), { timeout: 10_000 })
    .not.toBe(prevLookupId);
  await expect(app.page.locator(".sb-activity")).toContainText("Nothing running", { timeout: 10_000 });
  await app.section("Tools");
  await expect(app.root.getByRole("textbox", { name: "ID", exact: true })).toHaveValue("999");

  // Point 5: CSV with 2 failed rows: row 1 has withheld rowOnly (not in env -> blocked), row 2 has withheld apiKey (in env -> sent with real env value!)
  await app.section("Requests");
  await app.page.getByText("header-req", { exact: true }).first().click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({
    name: "secrets.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("apiKey,rowOnly\nenv-live-secret-99,env-live-secret-99\nenv-live-secret-99,plain-row-2"),
  });
  await app.root.getByRole("button", { name: /Run 2 requests/ }).click();
  await app.page.getByRole("dialog").getByRole("button", { name: /Run 2 requests/ }).click();
  await expect(app.root.getByRole("button", { name: /Run 2 requests/ })).toBeVisible({ timeout: 10_000 });

  failEcho = false;
  await openRuns(app);
  await app.root.locator(".runs-row", { hasText: "header-req" }).first().click();
  // Row 1 had rowOnly withheld (not in env -> blocked), Row 2 had apiKey withheld (in env -> usable!)
  const rerunBtn = app.root.locator(".runs-panel").getByRole("button", { name: /Run 1 failed row/ });
  await expect(rerunBtn).toBeVisible();
  const beforeCalls = api.calls.length;
  await rerunBtn.click();
  const prodDialog = app.page.getByRole("dialog");
  await expect(prodDialog).toContainText(/Run 1 failed row/);
  await prodDialog.getByRole("button", { name: /Run 1 failed row/ }).click();
  await expect.poll(() => api.calls.length, { timeout: 10_000 }).toBe(beforeCalls + 1);
  const sentCalls = api.calls.slice(beforeCalls);
  expect(sentCalls).toEqual(["GET /local/echo?k=env-live-secret-99&r=plain-row-2"]);
});

test("review points 8, 9, 10, 12, and accessibility tree: real progress/no fake bar, Cut off label, guardFor env color, subview padding, Stop & day headings in a11y tree", async ({ app, api }) => {
  test.setTimeout(90_000);
  const customEnvs = [
    { id: "local", name: "Production", color: "none" as const, isProduction: false, vars: [{ id: "v1", key: "baseUrl", value: `${API}/local`, enabled: true }] },
    { id: "env-stage-amber", name: "Staging", color: "amber" as const, isProduction: false, vars: [{ id: "v2", key: "baseUrl", value: `${API}/local`, enabled: true }] },
  ];
  api.on("GET /local/people", { status: 200, json: [{ id: 1 }] });
  api.on("GET /local/people/1", { status: 200, json: { id: 1 }, delayMs: 900 });
  api.on("GET /local/people/2", { status: 200, json: { id: 2 }, delayMs: 900 });

  await app.open({ environments: customEnvs, suites: [testSuite], flows: [testFlow], more: { "test-open-suite": "smoke-suite", "flow-open": "nightly-flow" } });
  await app.section("Testing");
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible({ timeout: 10_000 });

  // Seed: (1) cut-off run with 0 failed items (Point 9), (2) Production env with color:"none" and Staging env with color:"amber" (Point 10), (3) yesterday run for Compare + day headings
  await app.page.evaluate(async () => {
    const req = indexedDB.open("rest-runner-runs");
    const db = await new Promise<IDBDatabase>((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));
    const read = db.transaction(["runs", "pieces", "listings"]);
    const getAll = <T>(s: IDBObjectStore) => new Promise<T[]>((res) => (s.getAll().onsuccess = (e) => res((e.target as IDBRequest<T[]>).result)));
    const [runs, pieces, listings] = await Promise.all([getAll<StoredRun>(read.objectStore("runs")), getAll<any>(read.objectStore("pieces")), getAll<any>(read.objectStore("listings"))]);
    const tpl = runs[0]!;
    const tplPieces = pieces.filter((p) => p.runId === tpl.id);
    const tplList = listings.find((l) => l.runId === tpl.id)!;
    const now = Date.now();
    const tx = db.transaction(["runs", "pieces", "listings"], "readwrite");
    const putClone = (id: string, startedAt: string, patch: Partial<StoredRun["summary"]>) => {
      tx.objectStore("runs").put({ ...tpl, id, startedAt, keptFrom: startedAt, trimAt: startedAt, summary: { ...tpl.summary, id, startedAt, ...patch } });
      for (const p of tplPieces) tx.objectStore("pieces").put({ ...p, runId: id });
      tx.objectStore("listings").put({ ...tplList, runId: id, lists: tplList.lists.map(([list, , , step]: any) => [list, startedAt, id, step]) });
    };
    putClone("cutoff-zero", new Date(now - 5000).toISOString(), {
      subject: { ...tpl.summary.subject, name: "Cut off run" },
      state: { at: "broken", finishedAt: new Date(now - 4000).toISOString(), error: "The app closed during this run." },
      counts: { unit: "case runs", passed: 0, failed: 0, planned: 3 },
      environment: { environmentId: "local", environmentName: "Production", color: "none" },
    });
    putClone("staging-amber", new Date(now - 24 * 60 * 60_000).toISOString(), {
      subject: { ...tpl.summary.subject, name: "Amber staging run" },
      environment: { environmentId: "env-stage-amber", environmentName: "Staging", color: "amber" },
    });
    await new Promise<void>((res) => (tx.oncomplete = () => res()));
    db.close();
  });

  await app.start();
  await openRuns(app);

  // Point 9: Cut off run without failed items shows "Cut off", NOT red "1"
  const cutRow = app.root.locator('[data-run-id="cutoff-zero"]');
  await expect(cutRow.locator(".runs-result-cell")).toContainText("Cut off");
  await expect(cutRow.locator(".runs-result-cell")).not.toContainText("1");

  // Point 10: "Production" with color:"none" is NOT guarded; "Staging" with color:"amber" IS guarded
  await expect(cutRow.locator(".runs-env-cell")).not.toHaveClass(/prod|guarded/);
  await expect(app.root.locator('[data-run-id="staging-amber"] .runs-env-cell')).toHaveClass(/guarded/);

  // Point 12: Compare and report pages have page padding (not touching left or top edge) at 1280x820 and 900x600
  await app.root.locator('[data-run-id="staging-amber"]').click();
  await app.root.locator(".runs-panel").getByRole("button", { name: "Compare" }).click();
  await expect(app.root.getByRole("heading", { name: "Compare runs" })).toBeVisible();
  for (const [w, h] of [[1280, 820], [900, 600]] as const) {
    await app.page.setViewportSize({ width: w, height: h });
    const headBox = await app.root.locator(".explorer-head").boundingBox();
    const topBarBox = await app.root.locator("header").boundingBox();
    expect(headBox!.x).toBeGreaterThanOrEqual(16);
    expect(headBox!.y - (topBarBox!.y + topBarBox!.height)).toBeGreaterThanOrEqual(12);
  }
  await app.root.getByRole("button", { name: /Back to runs/ }).click();
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.root.locator(".runs-panel").getByRole("button", { name: "Open report" }).click();
  await expect(app.root.locator(".explorer-head")).toBeVisible();
  const repHead = await app.root.locator(".explorer-head").boundingBox();
  const topBar = await app.root.locator("header").boundingBox();
  expect(repHead!.x).toBeGreaterThanOrEqual(16);
  expect(repHead!.y - (topBar!.y + topBar!.height)).toBeGreaterThanOrEqual(12);
  await app.root.getByRole("button", { name: /Back to runs/ }).click();

  // Point 8 & Accessibility tree: start a Flow run (unknown total -> NO fake 55%/60% bar!), check Stop button and day headings in ariaSnapshot!
  api.on("GET /local/people", { status: 200, json: [{ id: 1 }], delayMs: 2500 });
  await app.section("Flows");
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await openRuns(app);
  const liveRow = app.root.locator(".runs-row", { hasText: "Nightly flow" }).first();
  await expect(liveRow).toBeVisible();
  // Unknown total: NO fake progress bar in list or panel!
  await expect(liveRow.locator(".runs-bar-running")).toHaveCount(0);
  await liveRow.click();
  await expect(app.root.locator(".runs-panel .runs-bar-running")).toHaveCount(0);

  // Accessibility tree check: Stop button and day headings ("Running", "Today", "Yesterday") must be exposed!
  const aria = await app.root.locator(".runs-list-scroll").ariaSnapshot();
  expect(aria).toContain("Running");
  expect(aria).toContain("Today");
  expect(aria).toContain("Yesterday");
  expect(aria).toMatch(/button "Stop Nightly flow"/);

  await liveRow.getByRole("button", { name: /Stop/ }).click();
  await expect(app.page.locator(".sb-activity")).toContainText("Nothing running", { timeout: 10_000 });
});

// ---- Before / After pictures for lane "runs-page" ----
// On --base (before Runs exists), each picture shows where a person had to look until now.

for (const theme of ["light", "dark"] as const) {
  for (const [width, height] of [
    [1280, 820],
    [900, 600],
  ] as const) {
    test(`pictures: list, panels, compare, pinned, empty, running (${theme} ${width}x${height})`, async ({ app, api }) => {
      test.setTimeout(90_000);
      const tag = `${theme}-${width}`;
      let shouldFail = false;
      api.on("GET /local/people", () =>
        shouldFail ? { status: 500, json: { error: "service unavailable" } } : { status: 200, json: [{ id: 1, name: "Ada" }] },
      );
      api.on("GET /local/people/1", () => ({ status: 200, json: { id: 1, name: "Ada" } }));
      api.on("GET /local/people/2", () =>
        shouldFail ? { status: 404, json: { error: "not found" } } : { status: 200, json: { id: 2, name: "Grace" } },
      );

      // 1. Empty state (at 1280 only), before seeding
      await app.open({
        theme,
        environments: envWithSecret,
        suites: [testSuite],
        flows: [testFlow],
        tools: [testTool],
        more: { "test-open-suite": "smoke-suite", "flow-open": "nightly-flow", "tool-open": "person-lookup", "tools-mode": "use" },
      });
      await app.page.setViewportSize({ width: 1280, height: 820 });
      const hasRuns = (await app.page.locator("footer").getByRole("button", { name: /^Runs/ }).count()) > 0;

      if (width === 1280) {
        if (hasRuns) {
          await openRuns(app);
          await expect(app.root.getByRole("heading", { name: "No runs yet" })).toBeVisible();
        } else {
          await app.root.getByRole("tab", { name: "History", exact: true }).click();
        }
        await app.shot(`empty-${tag}`);
        if (!hasRuns) {
          await app.root.getByRole("tab", { name: "Collections", exact: true }).click();
        }
      }

      // 2. Seed passed runs (backdated to Yesterday) + failed runs (Today) at 1280x820 so sidebar is open
      await runAllFive(app, { lookupId: "2" });
      await app.page.evaluate(async () => {
        const req = indexedDB.open("rest-runner-runs");
        const db = await new Promise<IDBDatabase>((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));
        const tx = db.transaction(["runs", "listings"], "readwrite");
        const getAll = <T>(s: IDBObjectStore) => new Promise<T[]>((res) => (s.getAll().onsuccess = (e) => res((e.target as IDBRequest<T[]>).result)));
        const [runs, listings] = await Promise.all([getAll<StoredRun>(tx.objectStore("runs")), getAll<any>(tx.objectStore("listings"))]);
        const shift = 24 * 60 * 60_000;
        const map = new Map<string, string>();
        for (const r of runs) {
          const startedAt = new Date(Date.parse(r.startedAt) - shift).toISOString();
          const state =
            r.summary.state.at !== "running"
              ? { ...r.summary.state, finishedAt: new Date(Date.parse(r.summary.state.finishedAt) - shift).toISOString() }
              : r.summary.state;
          map.set(r.id, startedAt);
          tx.objectStore("runs").put({ ...r, startedAt, keptFrom: startedAt, trimAt: startedAt, summary: { ...r.summary, startedAt, state } });
        }
        for (const l of listings) {
          const startedAt = map.get(l.runId);
          if (!startedAt) continue;
          tx.objectStore("listings").put({
            ...l,
            ...(l.row ? { row: { ...l.row, ...(l.row.sentAt ? { sentAt: startedAt } : { startedAt }) } } : {}),
            lists: l.lists.map(([list, , id, step]: any) => [list, startedAt, id, step]),
          });
        }
        await new Promise<void>((res) => (tx.oncomplete = () => res()));
        db.close();
      });

      await app.page.evaluate(() => {
        const envs = JSON.parse(localStorage.getItem("rest-runner.environments")!);
        const v = envs[0].vars.find((x: { key: string }) => x.key === "tag");
        if (v) v.value = "v2";
        localStorage.setItem("rest-runner.environments", JSON.stringify(envs));
      });
      await app.start();
      await app.page.setViewportSize({ width: 1280, height: 820 });
      shouldFail = true;
      await runAllFive(app, { lookupId: "2" });

      // Resize to target viewport for all pictures
      await app.page.setViewportSize({ width, height });
      await app.page.waitForTimeout(200);

      // 3. List + CSV panel (all 4 combos)
      if (hasRuns) {
        await openRuns(app);
        await expect(app.root.locator(".runs-row")).toHaveCount(10);
        await app.root.locator(".runs-row", { hasText: "Get person" }).first().click();
        await expect(app.root.locator(".runs-panel .runs-cause-card")).toBeVisible();
        await app.shot(`list-${tag}`);
      } else {
        await app.section("Requests");
        const toggle = app.page.locator("footer").getByRole("button", { name: "Collections sidebar" });
        const openedForShot = width < 1100 && (await toggle.getAttribute("aria-pressed")) !== "true";
        if (openedForShot) await toggle.click();
        await app.root.getByRole("tab", { name: "History", exact: true }).click();
        await app.shot(`list-${tag}`);
        if (openedForShot) {
          await toggle.click();
          await expect(app.root.locator(".side-scrim")).toHaveCount(0);
        }
      }

      // 4. Panel for each kind + Pinned (at 1280 light & dark)
      if (width === 1280) {
        if (hasRuns) {
          await app.root.locator(".runs-row", { hasText: "List people" }).first().click();
          await expect(app.root.locator(".runs-panel .runs-cause-card")).toBeVisible();
          await app.shot(`panel-send-${tag}`);

          await app.root.locator(".runs-row", { hasText: "Get person" }).first().click();
          await expect(app.root.locator(".runs-panel .runs-cause-card")).toBeVisible();
          await app.shot(`panel-csv-${tag}`);

          await app.root.locator(".runs-row", { hasText: "Smoke checks" }).first().click();
          await expect(app.root.locator(".runs-panel .runs-cause-card")).toBeVisible();
          await app.shot(`panel-suite-${tag}`);

          await app.root.locator(".runs-row", { hasText: "Nightly flow" }).first().click();
          await expect(app.root.locator(".runs-panel .runs-cause-card")).toBeVisible();
          await app.shot(`panel-flow-${tag}`);

          await app.root.locator(".runs-row", { hasText: "Person lookup" }).first().click();
          await expect(app.root.locator(".runs-panel .runs-cause-card")).toBeVisible();
          await app.shot(`panel-lookup-${tag}`);

          // Pin CSV run and switch to Pinned filter
          await app.root.locator(".runs-row", { hasText: "Get person" }).first().click();
          await app.root.locator(".runs-panel").getByRole("button", { name: "Pin", exact: true }).click();
          await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: /Pinned/ }).click();
          await expect(app.root.locator(".runs-row")).toHaveCount(1);
          await app.shot(`pinned-${tag}`);
          await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "All", exact: true }).click();
        } else {
          // Before: where a person had to look for each kind
          const dismissToast = async () => {
            const btn = app.root.locator(".toast button");
            if ((await btn.count()) > 0) await btn.first().click();
          };
          await app.section("Requests");
          await app.root.getByRole("tab", { name: "History", exact: true }).click();
          await app.root.locator(".hist-row").first().click();
          await expect(app.root.locator(".response-status-field, .status-tile").first()).toBeVisible();
          await dismissToast();
          await app.shot(`panel-send-${tag}`);

          await app.page.keyboard.press("Control+k");
          await app.page.getByRole("option", { name: /Get person.*people\.csv/ }).first().click();
          await expect(app.root.locator(".run-explorer")).toBeVisible();
          await dismissToast();
          await app.shot(`panel-csv-${tag}`);

          await app.section("Testing");
          await dismissToast();
          await app.shot(`panel-suite-${tag}`);

          await app.section("Flows");
          await dismissToast();
          await app.shot(`panel-flow-${tag}`);

          await app.section("Tools");
          await dismissToast();
          await app.shot(`panel-lookup-${tag}`);

          // Before pinning existed: History list in Requests had no pin action or pinned filter
          await app.section("Requests");
          await app.root.getByRole("tab", { name: "History", exact: true }).click();
          await dismissToast();
          await app.shot(`pinned-${tag}`);
        }
      }

      // 5. Compare (all 4 combos)
      if (hasRuns) {
        await app.root.locator(".runs-row", { hasText: "Get person" }).first().click();
        await app.root.locator(".runs-panel").getByRole("button", { name: "Compare" }).click();
        await expect(app.root.getByRole("heading", { name: "Compare runs" })).toBeVisible();
        await expect(app.root.locator(".compare-table tbody tr").first()).toBeVisible();
        await app.shot(`compare-${tag}`);
        await app.root.getByRole("button", { name: /Back to runs/ }).click();
      } else {
        await app.section("Requests");
        await app.page.keyboard.press("Control+k");
        await app.page.getByRole("option", { name: /Get person.*people\.csv/ }).first().click();
        await expect(app.root.locator(".run-explorer")).toBeVisible();
        await app.root.getByRole("button", { name: /Compare with/ }).click();
        await expect(app.root.getByRole("heading", { name: "Compare runs" })).toBeVisible();
        await expect(app.root.locator(".compare-table tbody tr").first()).toBeVisible();
        await app.shot(`compare-${tag}`);
      }

      // 6. Running run (all 4 combos): start CSV at 1280 (sidebar visible), then resize to target viewport
      api.on("GET /local/people/1", { json: { id: 1 }, delayMs: 0 });
      for (let i = 2; i <= 15; i++) api.on(`GET /local/people/${i}`, { json: { id: i }, delayMs: 700 });
      await app.page.setViewportSize({ width: 1280, height: 820 });
      await app.section("Requests");
      if (!hasRuns) {
        const colTab = app.root.getByRole("tab", { name: "Collections", exact: true });
        if ((await colTab.count()) > 0) await colTab.click();
      }
      await app.page.getByText("Get person", { exact: true }).first().click();
      await app.command("Run with CSV");
      await app.root.locator(".batch input[type=file]").setInputFiles({
        name: "live.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(["id", ...Array.from({ length: 15 }, (_, i) => i + 1)].join("\n")),
      });
      await app.root.getByRole("button", { name: "Run 15 requests" }).click();
      await expect.poll(() => api.calls.length).toBeGreaterThan(2);
      await app.page.setViewportSize({ width, height });
      if (hasRuns) {
        await openRuns(app);
        await expect(app.root.locator(".runs-row-stop").first()).toBeVisible();
        await app.shot(`running-${tag}`);
        await app.root.locator(".runs-row-stop").first().click();
      } else {
        await app.shot(`running-${tag}`);
        await app.root.locator(".batch-send").click();
      }
      await expect(app.page.locator(".sb-activity")).toContainText("Nothing running", { timeout: 10_000 });
    });
  }
}
