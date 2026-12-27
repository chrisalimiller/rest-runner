// Review 08b (Check 1): dropped/weakened checks — 60-row history (move, search, clear), hit areas next to Remove and sidebar buttons, suite & flow run lists, and 1100x720 flow fit.
import type { Locator } from "@playwright/test";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { API, assertion, expect, request, suite, test, testCase, type App, type Seed } from "../check";
import { copyRun } from "../runs";

const smoke = suite("smoke", "Smoke checks", [
  testCase("get", "Echo a GET", "{{baseUrl}}/people", [
    assertion("a1", "status", "", "eq", "200"),
    assertion("a2", "json", "$.args.name", "eq", "{{name}}"),
  ]),
]);

const startNode: FlowNode = { id: "start", type: "start", position: { x: 80, y: 160 } };
const flow: Flow = {
  id: "nightly",
  name: "Nightly flow",
  description: "",
  nodes: [
    startNode,
    { id: "w", type: "wait", position: { x: 340, y: 160 }, ms: 1 },
  ],
  edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "w" }],
};

const tool: Tool = {
  id: "person",
  name: "Find a person",
  description: "",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
  calls: [{ id: "c1", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
  blocks: [{ id: "b1", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 4, callId: "c1" }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
};

test("60 legacy history rows move cleanly, can be searched past row 6 and 50, and clear with Undo", async ({ app }) => {
  const base = Date.now() - 60 * 60_000;
  const history = Array.from({ length: 60 }, (_, i) => ({
    id: `h-${String(i).padStart(2, "0")}`,
    method: "GET",
    url: `${API}/local/items/row-${String(i).padStart(2, "0")}`,
    status: 200,
    sentAt: new Date(base - i * 60_000).toISOString(),
    durationMs: 10,
    def: request(`req-${i}`, `${API}/local/items/row-${String(i).padStart(2, "0")}`, { name: `History row ${String(i).padStart(2, "0")}` }),
  }));
  await app.open({ more: { history } });
  await expect.poll(() => app.stored("history")).toBeNull();

  // Quick open searches within the newest 50 sends (beyond the 6 shown by default).
  const q45 = await app.history("row-45");
  await expect(q45).toHaveCount(1);
  await expect(q45.first()).toContainText("History row 45");
  await app.page.keyboard.press("Escape");

  // Runs page searches across all 60 sends (including row 58 beyond MAX_HISTORY = 50).
  await app.goTo("Runs");
  await expect(app.root.getByRole("toolbar", { name: "Filter runs" })).toBeVisible();
  const search = app.root.getByRole("searchbox", { name: "Search runs" });
  await search.fill("History row 58");
  await expect(app.root.locator(".runs-row")).toHaveCount(1);
  await expect(app.root.locator(".runs-row").first()).toContainText("History row 58");
  await search.fill("");

  // Clear history and Undo keeps all 60 sends across reload.
  await app.command("Clear history");
  const undo = app.page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeVisible();
  await expect(app.root.getByRole("heading", { name: "No runs yet" })).toBeVisible();
  await undo.click();
  await search.fill("History row 58");
  await expect(app.root.locator(".runs-row")).toHaveCount(1);
  await app.start();
  await app.goTo("Runs");
  await app.root.getByRole("searchbox", { name: "Search runs" }).fill("History row 58");
  await expect(app.root.locator(".runs-row")).toHaveCount(1);
});

/** Effective hit rect of a button including negative ::after insets. */
async function hitRects(locator: Locator) {
  return locator.evaluateAll((buttons) =>
    buttons.map((button) => {
      const box = button.getBoundingClientRect();
      const style = getComputedStyle(button, "::after");
      const insets = [style.top, style.right, style.bottom, style.left].map((v) => Math.min(0, parseFloat(v) || 0));
      const x = box.x + insets[3];
      const y = box.y + insets[0];
      const width = box.width - insets[1] - insets[3];
      const height = box.height - insets[0] - insets[2];
      return { name: button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "", x, y, right: x + width, bottom: y + height, width, height };
    }),
  );
}

test("sidebar buttons and Remove assertion have 24px non-overlapping hit areas at 1280 and 800", async ({ app }) => {
  await app.open({ section: "testing", suites: [smoke], tools: [tool], more: { "test-open-suite": "smoke" } });
  for (const [w, h] of [[1280, 850], [800, 700]] as const) {
    await app.page.setViewportSize({ width: w, height: h });
    await app.showSidebar();
    await app.sidebar.locator('[data-kind="tool"] .tree-main').first().hover();
    const sidebarBtns = await hitRects(app.sidebar.getByRole("button", { name: /^(Library menu|New|Import|Actions for Find a person)$/ }));
    expect(sidebarBtns).toHaveLength(4);
    for (const b of sidebarBtns) {
      expect(b.width, `${b.name} width at ${w}`).toBeGreaterThanOrEqual(24);
      expect(b.height, `${b.name} height at ${w}`).toBeGreaterThanOrEqual(24);
    }
    for (let i = 0; i < sidebarBtns.length; i++) {
      for (let j = i + 1; j < sidebarBtns.length; j++) {
        const a = sidebarBtns[i];
        const b = sidebarBtns[j];
        const overlap = a.x < b.right - 0.5 && a.right > b.x + 0.5 && a.y < b.bottom - 0.5 && a.bottom > b.y + 0.5;
        expect(overlap, `${a.name} overlaps ${b.name} at ${w}`).toBe(false);
      }
    }
    if (w < 1100) await app.page.keyboard.press("Escape");

    // Remove assertion buttons must be >= 24px and not overlap each other or their neighbouring Expected input.
    const removes = app.root.getByRole("button", { name: "Remove assertion" });
    await expect(removes).toHaveCount(2);
    await removes.first().scrollIntoViewIfNeeded();
    const removeRects = await hitRects(removes);
    for (const r of removeRects) {
      expect(r.width, `Remove width at ${w}`).toBeGreaterThanOrEqual(24);
      expect(r.height, `Remove height at ${w}`).toBeGreaterThanOrEqual(24);
    }
    const [r0, r1] = removeRects;
    const overlapRows = r0.x < r1.right - 0.5 && r0.right > r1.x + 0.5 && r0.y < r1.bottom - 0.5 && r0.bottom > r1.y + 0.5;
    expect(overlapRows, `adjacent Remove assertion buttons overlap at ${w}`).toBe(false);

    // Check Remove assertion ::after does not steal clicks from the neighbouring Expected textbox.
    const stolen = await app.root.locator(".assertion-table input[aria-label='Expected']").evaluateAll((inputs) =>
      inputs.flatMap((el) => {
        const b = el.getBoundingClientRect();
        const hit = document.elementFromPoint(b.right - 2, b.top + b.height / 2);
        return hit && (el === hit || el.contains(hit)) ? [] : [`Expected stolen by ${hit?.getAttribute("aria-label") ?? hit?.tagName}`];
      }),
    );
    expect(stolen, `Expected input stolen at ${w}`).toEqual([]);
  }
});

test("deleting a suite run from its report updates Last run and Earlier runs immediately and after Undo expires", async ({ app, api }) => {
  api.on("GET /local/people", { json: { args: { name: "Ada" } } });
  await app.open({ section: "testing", suites: [smoke], more: { "test-open-suite": "smoke" } });
  await app.root.getByRole("button", { name: "Run suite" }).click();
  const lastRun = app.root.getByRole("complementary", { name: "Last run" });
  await expect(lastRun.getByRole("button", { name: "Open report" })).toBeVisible();
  await lastRun.getByRole("button", { name: "Open report" }).click();
  await app.root.getByRole("button", { name: "Run actions" }).click();
  await app.page.getByRole("menuitem", { name: "Delete run" }).click();

  // Back in the suite editor: the deleted run must be hidden immediately during the Undo window.
  await expect(app.page.getByText("Deleted the test run")).toBeVisible();
  await expect(lastRun.getByRole("button", { name: "Open report" })).toHaveCount(0);
  await expect(app.root.getByRole("button", { name: "Earlier runs" })).toHaveCount(0);

  // Undo restores it immediately.
  await app.page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(lastRun.getByRole("button", { name: "Open report" })).toBeVisible();
  await expect(await app.earlierRuns()).toHaveCount(1);
  await app.page.keyboard.press("Escape");

  // Delete again and wait for Undo to expire: still gone without reloading.
  await lastRun.getByRole("button", { name: "Open report" }).click();
  await app.root.getByRole("button", { name: "Run actions" }).click();
  await app.page.getByRole("menuitem", { name: "Delete run" }).click();
  await expect(app.page.getByText("Deleted the test run")).toHaveCount(0, { timeout: 15_000 });
  await expect(lastRun.getByRole("button", { name: "Open report" })).toHaveCount(0);
  await expect(app.root.getByRole("button", { name: "Earlier runs" })).toHaveCount(0);
});

test("deleting a flow run from its report stays gone after Undo expires without reloading", async ({ app }) => {
  await app.open({ section: "flows", flows: [flow], more: { "flow-open": "nightly" } });
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
  await app.root.getByRole("button", { name: "Open report" }).click();
  await app.root.getByRole("button", { name: "Run actions" }).click();
  await app.page.getByRole("menuitem", { name: "Delete run" }).click();
  await expect(app.page.getByText("Deleted the flow run")).toBeVisible();
  await expect(app.root.getByRole("button", { name: "Open report" })).toHaveCount(0);
  // After Undo expires, the deleted flow run must NOT reappear from the in-memory run registry.
  await expect(app.page.getByText("Deleted the flow run")).toHaveCount(0, { timeout: 15_000 });
  await expect(app.root.getByRole("button", { name: "Open report" })).toHaveCount(0);
});

test("60 flow runs are all listed in Earlier runs after reload and the 60th opens its report", async ({ app }) => {
  await app.open({ section: "flows", flows: [flow], more: { "flow-open": "nightly" } });
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
  await copyRun(app.page, { count: 59, daysAgo: 1, prefix: "flow" });
  await app.start();
  const runs = await app.earlierRuns();
  await expect(runs).toHaveCount(60);
  await runs.last().scrollIntoViewIfNeeded();
  await runs.last().click();
  await expect(app.root.locator(".flow-report-steps")).toBeVisible();
});
