// The Flows section around the canvas: nothing saved, very much saved, long names, small windows and the keyboard.
import fs from "node:fs";
import type { Locator, Page } from "@playwright/test";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { environments, expect, suite, test, testCase, type Seed } from "../check";

const start: FlowNode = { id: "start", type: "start", position: { x: 80, y: 160 } };
const get = (id: string, x: number, y = 160, label = ""): FlowNode => ({ id, type: "run-request", position: { x, y }, label, requestId: "get-person", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true });
const wait = (id: string, x: number, ms = 1): FlowNode => ({ id, type: "wait", position: { x, y: 160 }, ms });
const LONG = "A very long name that a person really could give to something they run every night on every environment";
const flowOf = (id: string, name: string, nodes: FlowNode[], description = ""): Flow => ({
  id,
  name,
  description,
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ id: `${id}-${i}`, source: nodes[i].id, sourceHandle: nodes[i].type === "run-request" || nodes[i].type === "run-suite" ? "passed" : "next", target: n.id })),
});
const seed = (flows: Flow[], extra: Seed = {}): Seed => ({ section: "flows", flows, ...extra, more: { "flow-open": flows[0]?.id ?? null, ...extra.more } });
const size = (page: Page, width: number, height: number) => page.setViewportSize({ width, height });

/** Names of the shown controls in `scope` that are cut by the window or lie under something else at their centre. */
const unreachable = (scope: Locator) =>
  scope.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>("button, input:not([type=file]), a, select, label.link-btn")]
      .filter((el) => el.offsetParent !== null && getComputedStyle(el).visibility !== "hidden")
      .filter((el) => {
        const b = el.getBoundingClientRect();
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return b.left < 0 || b.right > innerWidth + 0.5 || !hit || !(el.contains(hit) || hit.contains(el));
      })
      .map((el) => el.getAttribute("aria-label") ?? el.textContent!.trim()),
  );

test("a small window finds one of many flows and its runs, by keyboard too", async ({ app }) => {
  await size(app.page, 900, 600);
  const { keyboard } = app.page;
  const many = Array.from({ length: 40 }, (_, i) => flowOf(`f${i}`, i === 0 ? LONG : `Flow number ${i}`, [start, wait("w", 340)]));
  await app.open(seed(many));
  for (let i = 0; i < 3; i++) {
    await app.root.getByRole("button", { name: "Run", exact: true }).click();
    await expect(app.root.getByRole("button", { name: "Run", exact: true })).toBeVisible();
    await app.page.waitForTimeout(150);
  }
  await keyboard.press("Control+b");
  await expect(app.sidebar).toBeInViewport({ ratio: 1 });
  await app.page.waitForTimeout(300);
  await app.shot("sidebar-many");
  for (const name of ["New", "Import", "Library menu"]) expect.soft(await app.sidebar.getByRole("button", { name, exact: true }).isVisible(), name).toBe(true);
  await app.sidebar.getByRole("textbox", { name: "Filter the library" }).focus();
  await keyboard.type("number 39");
  await keyboard.press("ArrowDown");
  await keyboard.press("ArrowDown");
  await keyboard.press("Enter");
  await expect(app.root.getByRole("textbox", { name: "Flow name" })).toHaveValue("Flow number 39");
  await app.root.getByRole("tab", { name: new RegExp(LONG) }).focus();
  await keyboard.press("Enter");
  const runs = app.root.getByRole("dialog", { name: "Earlier runs" }).getByRole("button");
  await app.root.getByRole("button", { name: "Earlier runs" }).press("Enter");
  await expect(runs).toHaveCount(3);
  await runs.last().focus();
  await app.shot("earlier-runs");
  await keyboard.press("Enter");
  await expect(app.root.locator(".flow-report-steps")).toBeVisible();
  await keyboard.press("Control+b");
  await expect(app.sidebar).toBeVisible();
  await keyboard.press("Escape");
  await expect(app.sidebar).toBeHidden();
  await expect(app.root.locator(".flow-report-steps"), "Escape closes only the sidebar").toBeVisible();
  // Delete the shown run: nothing must keep naming it.
  await app.root.getByRole("button", { name: "Run actions" }).click();
  await app.page.getByRole("menuitem", { name: /Delete/ }).click();
  await expect(app.root.getByRole("textbox", { name: "Flow name" })).toHaveValue(LONG);
  await app.root.getByRole("button", { name: "Earlier runs" }).click();
  await expect(runs).toHaveCount(2);
});

test("the title row stays usable with everything in it", async ({ app }) => {
  const nodes: FlowNode[] = [start, wait("w", 340, 15_000), { id: "when", type: "schedule", position: { x: 80, y: 360 }, enabled: true, schedule: { kind: "weekdays", time: "07:30", days: [1, 2, 3, 4, 5] }, environmentId: "production" }];
  const flow: Flow = { ...flowOf("busy", LONG, nodes, `${LONG}. ${LONG}.`), edges: [{ id: "1", source: "start", sourceHandle: "next", target: "w" }, { id: "2", source: "when", sourceHandle: "next", target: "w" }] };
  await app.open(seed([flow]));
  const head = app.root.locator(".flow-head");
  for (const [w, h] of [[900, 600], [1000, 700], [1001, 700], [1280, 850], [1920, 1080]]) {
    await size(app.page, w, h);
    await app.page.waitForTimeout(300);
    await app.shot(`head-${w}`);
    expect.soft(await unreachable(head), `${w}x${h}`).toEqual([]);
  }
  await size(app.page, 900, 600);
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Stop" })).toBeVisible();
  await app.page.waitForTimeout(300);
  await app.shot("head-running");
  expect.soft(await unreachable(head), "while it runs").toEqual([]);
  await size(app.page, 1280, 850);
  await size(app.page, 900, 600);
  await app.root.getByRole("button", { name: "Stop" }).click();
  await expect(app.root.getByRole("button", { name: "Run", exact: true })).toBeVisible();
});

test("a report with branches and rows keeps its Where column and whole results", async ({ app, api }) => {
  api.on("GET /local/people/1", { json: {} });
  const nodes: FlowNode[] = [start, { id: "loop", type: "loop", position: { x: 340, y: 160 }, data: { name: "people.csv", text: "id\n1\n2\n" } }, get("get", 600, 160, LONG)];
  const flow: Flow = { ...flowOf("rows", "Every row", nodes), edges: [{ id: "1", source: "start", sourceHandle: "next", target: "loop" }, { id: "2", source: "loop", sourceHandle: "row", target: "get" }] };
  await app.open(seed([flow]));
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await app.root.getByRole("button", { name: "Open report" }).click();
  const table = app.root.locator("table.flow-report-steps");
  await expect(table.getByRole("columnheader", { name: "Where" })).toBeVisible();
  for (const [w, h] of [[900, 600], [1000, 700], [1280, 850], [1920, 1080]]) {
    await size(app.page, w, h);
    await app.page.waitForTimeout(200);
    await app.shot(`report-${w}`);
    const cut = await table.locator("td, th").evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
    expect.soft(cut, `cut cells at ${w}x${h}`).toEqual([]);
  }
  await app.root.getByRole("radio", { name: /^Failed/ }).check();
  await expect(table.getByRole("columnheader", { name: "Where" }), "the filter keeps the column").toBeVisible();
});

test("the schedule's environment field takes a long name and works by keyboard", async ({ app }) => {
  await size(app.page, 900, 600);
  const flow: Flow = { ...flowOf("night", "Nightly", [start, wait("w", 340)]) };
  flow.nodes.push({ id: "when", type: "schedule", position: { x: 80, y: 360 }, enabled: true, schedule: { kind: "weekdays", time: "07:30", days: [1] }, environmentId: "long" });
  flow.edges.push({ id: "t", source: "when", sourceHandle: "next", target: "w" });
  await app.open(seed([flow], { environments: [...environments, { ...environments[1], id: "long", name: LONG }] }));
  await app.page.waitForTimeout(500);
  await app.root.locator('.react-flow__node[data-id="when"]').click({ position: { x: 10, y: 10 } });
  const panel = app.root.getByRole("complementary", { name: "Step settings" });
  const button = panel.locator(".env-picker-btn");
  await button.scrollIntoViewIfNeeded();
  await app.shot("schedule-long-environment");
  const [b, p] = [(await button.boundingBox())!, (await panel.boundingBox())!];
  expect.soft(b.x + b.width, "inside the panel").toBeLessThanOrEqual(p.x + p.width);
  expect.soft(await button.evaluate((e) => e.scrollWidth <= e.clientWidth), "nothing spills out of the field").toBe(true);
  await button.focus();
  await app.page.keyboard.press("Enter");
  await app.page.waitForTimeout(300);
  const popover = panel.locator(".env-picker-popover");
  await app.shot("schedule-environment-open");
  await expect.soft(popover).toBeInViewport({ ratio: 1 });
  await app.page.keyboard.type("Local");
  await app.page.keyboard.press("Enter");
  await expect(button).toContainText("Local");
});

test("hit areas in Flows do not take clicks from their neighbours", async ({ app }) => {
  await app.open(seed([flowOf("one", "One", [start, wait("w", 340)])]));
  const name = app.root.getByRole("textbox", { name: "Flow name" });
  await name.fill("Two");
  await name.press("Tab");
  await app.root.getByRole("button", { name: "Undo" }).click();
  await name.fill("Three");
  for (const scope of [app.sidebar, app.root.locator(".flow-head")]) {
    const stolen = await scope.evaluate((root) => {
      const controls = [...root.querySelectorAll<HTMLElement>("button, input:not([type=file]), label.link-btn")].filter((e) => e.offsetParent !== null);
      return controls.flatMap((el) => {
        const b = el.getBoundingClientRect();
        const points = [[b.left + 1, b.top + b.height / 2], [b.right - 1, b.top + b.height / 2], [b.left + b.width / 2, b.top + 1], [b.left + b.width / 2, b.bottom - 1]];
        return points.flatMap(([x, y]) => {
          const hit = document.elementFromPoint(x, y)?.closest("button, input, label");
          return hit && hit !== el && !el.contains(hit) && !hit.contains(el) ? [`${el.getAttribute("aria-label") ?? el.textContent} is under ${hit.getAttribute("aria-label") ?? hit.textContent}`] : [];
        });
      });
    });
    expect.soft(stolen).toEqual([]);
  }
});

test("the exported flow report counts case runs", async ({ app, api }, info) => {
  api.on("GET /local/people", { json: [] });
  const flow = flowOf("child", "One suite", [start, { id: "s", type: "run-suite", position: { x: 340, y: 160 }, suiteId: "checks", retry: { times: 0, delayMs: 0 } }]);
  await app.open(seed([flow], { suites: [{ ...suite("checks", "Echo checks", ["one", "two"].map((id) => testCase(id, id, "{{baseUrl}}/people", []))), data: { name: "people.csv", text: "name\nAda\nAlan\nGrace\n" } }] }));
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await app.root.getByRole("button", { name: "Open report" }).click();
  const download = app.page.waitForEvent("download");
  await app.root.getByRole("button", { name: /Export HTML/ }).click();
  const file = info.outputPath("flow.html");
  await (await download).saveAs(file);
  const html = fs.readFileSync(file, "utf8");
  expect(html).toContain("6 of 6 case runs passed");
  expect(html).not.toMatch(/\d+ (of \d+ )?cases (passed|failed|ran|planned)/);
});
