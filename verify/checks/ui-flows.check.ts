import type { Locator, Page } from "@playwright/test";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { expect, suite, test, testCase, type Seed } from "../check";


const at = (x: number) => ({ x, y: 160 });
const runGet = (id: string, x: number, label = ""): FlowNode => ({ id, type: "run-request", position: at(x), label, requestId: "get-person", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true });
const chain = (id: string, name: string, nodes: FlowNode[], description = ""): Flow => ({
  id,
  name,
  description,
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ id: `${id}-${i}`, source: nodes[i].id, sourceHandle: nodes[i].type === "run-suite" || nodes[i].type === "run-request" ? "passed" : "next", target: n.id })),
});
const start: FlowNode = { id: "start", type: "start", position: at(80) };
const three = chain(
  "echo",
  "Echo check, then a missing page",
  [start, { id: "suite", type: "run-suite", position: at(340), suiteId: "checks", retry: { times: 0, delayMs: 0 } }, runGet("missing", 600, "Ask for a missing page")],
  "Runs the Echo checks suite, then asks for a page that does not exist and expects a 404",
);
const long = chain("long", "Long flow", [start, runGet("a", 340), runGet("b", 600), runGet("c", 860), runGet("d", 1120), runGet("e", 1380)]);
const wired = chain("nightly", "Nightly check of every person", [start, runGet("get", 340)]);
const nightly: Flow = {
  ...wired,
  nodes: [...wired.nodes, { id: "when", type: "schedule", position: { x: 80, y: 360 }, enabled: true, schedule: { kind: "weekdays", time: "07:30", days: [1, 2, 3, 4, 5] }, environmentId: "production" }],
  edges: [...wired.edges, { id: "timed", source: "when", sourceHandle: "next", target: "get" }],
};
const seed = (flow: Flow, extra: Seed = {}): Seed => ({
  section: "flows",
  flows: [flow],
  suites: [suite("checks", "Echo checks", [testCase("one", "One person", "{{baseUrl}}/people", [])])],
  ...extra,
  more: { "flow-open": flow.id, ...extra.more },
});

const node = (root: Locator, id: string) => root.locator(`.react-flow__node[data-id="${id}"]`);
/** Ids of the steps that are not wholly inside the canvas, once the view has stopped moving. */
async function outside(root: Locator): Promise<string[]> {
  await root.page().waitForTimeout(600);
  return root.locator(".flow-canvas").evaluate((canvas) => {
    const c = canvas.getBoundingClientRect();
    return [...canvas.querySelectorAll<HTMLElement>(".react-flow__node")]
      .filter((n) => {
        const b = n.getBoundingClientRect();
        return b.left < c.left || b.right > c.right || b.top < c.top || b.bottom > c.bottom;
      })
      .map((n) => n.dataset.id!);
  });
}
const viewport = (root: Locator) => root.locator(".react-flow__viewport").evaluate((e) => (e as HTMLElement).style.transform);

function has24pxTarget(control: Locator): Promise<boolean> {
  return control.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const x = b.left + b.width / 2;
    const y = b.top + b.height / 2;
    return [-11.5, 0, 11.5].every((dx) => [-11.5, 0, 11.5].every((dy) => el.contains(document.elementFromPoint(x + dx, y + dy))));
  });
}
const size = (page: Page, width: number, height: number) => page.setViewportSize({ width, height });

test("R06: a flow is fitted on open and on every size change until the person moves it", async ({ app }) => {
  await app.open(seed(three, { theme: "light" }));
  await app.shot("R06-U16");
  expect.soft(await outside(app.root), "cut off on open").toEqual([]);
  await size(app.page, 1100, 720);
  expect.soft(await outside(app.root), "cut off at 1100x720").toEqual([]);
  await size(app.page, 900, 600);
  await app.page.waitForTimeout(600);
  await app.shot("R06-U16-900");
  expect.soft(await outside(app.root), "cut off at 900x600").toEqual([]);
  await expect.soft(node(app.root, "missing").getByText("Ask for a missing page"), "a compact card's long name").toHaveCSS("text-overflow", "ellipsis");
  await expect.soft(app.root.locator(".flow-minimap"), "no minimap on a narrow canvas").toHaveCount(0);
  await size(app.page, 1600, 900);
  await expect(app.root.locator(".flow-minimap")).toBeVisible();
  expect.soft(await outside(app.root), "cut off at 1600x900").toEqual([]);

  const box = (await app.root.locator(".react-flow__pane").boundingBox())!;
  await app.page.mouse.move(box.x + 100, box.y + 80);
  await app.page.mouse.down();
  await app.page.mouse.move(box.x + 220, box.y + 140, { steps: 8 });
  await app.page.mouse.up();
  const moved = await viewport(app.root);
  await size(app.page, 1280, 800);
  await app.page.waitForTimeout(600);
  expect(await viewport(app.root), "a moved view stays where the person put it").toBe(moved);
  await app.root.getByRole("button", { name: "Fit View" }).click();
  await size(app.page, 900, 600);
  expect.soft(await outside(app.root), "Fit View hands the view back").toEqual([]);
});

test("R05: opening a step's settings brings the step into view", async ({ app }) => {
  await size(app.page, 900, 600);
  await app.open(seed(long, { theme: "light" }));
  await app.page.waitForTimeout(600);
  const canvas = (await app.root.locator(".flow-canvas").boundingBox())!;
  let id = "";
  let target = { x: 0, y: 0 };
  for (const n of long.nodes) {
    const b = (await node(app.root, n.id).boundingBox())!;
    if (b.x < canvas.x + canvas.width - 12 && b.x + b.width > canvas.x + canvas.width) {
      id = n.id;
      target = { x: b.x + 6, y: b.y + 12 };
      break;
    }
  }
  expect(id, "the flow has a step cut by the right edge").not.toBe("");
  await app.page.mouse.click(target.x, target.y);
  await expect(app.root.getByRole("complementary", { name: "Step settings" })).toBeVisible();
  await app.page.waitForTimeout(600);
  await app.shot("R05");
  expect(await outside(app.root)).not.toContain(id);
});

test("R05: at 900x600 the settings panel leaves the title row and Run alone", async ({ app }) => {
  await size(app.page, 900, 600);
  await app.open(seed(nightly, { environment: "production" }));
  await app.page.waitForTimeout(600);
  await node(app.root, "start").click({ position: { x: 10, y: 10 } });
  const panel = app.root.getByRole("complementary", { name: "Step settings" });
  await expect(panel).toBeVisible();
  await app.page.waitForTimeout(400);
  await app.shot("R05-title-row");
  const left = (await panel.boundingBox())!.x;
  for (const control of await app.root.locator(".flow-head").locator("input:not([type=checkbox]), button").all()) {
    const b = (await control.boundingBox())!;
    expect.soft(b.x + b.width, `${await control.getAttribute("class")} ends before the panel`).toBeLessThanOrEqual(left);
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`R12: the schedule's environment picker looks like the Repeat field (${theme})`, async ({ app }) => {
    await app.open(seed(nightly, { theme }));
    await node(app.root, "when").click({ position: { x: 10, y: 10 } });
    const panel = app.root.getByRole("complementary", { name: "Step settings" });
    await expect(panel).toBeVisible();
    await app.page.waitForTimeout(400);
    await app.shot(`R12-${theme}`);
    const look = (l: Locator) =>
      l.evaluate((e) => {
        const s = getComputedStyle(e);
        return { border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, background: s.backgroundColor, radius: s.borderTopLeftRadius, width: e.getBoundingClientRect().width };
      });
    expect(await look(panel.locator(".env-picker-btn"))).toEqual(await look(panel.getByLabel("Repeat")));
  });
}

test("R22: a run report without branches or rows has no Where column and shows the whole result", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await app.open(seed(chain("fail", "Echo check, then a missing page", [start, runGet("get", 340, "Ask for a missing page")])));
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await app.root.getByRole("button", { name: "Open report" }).click();
  const table = app.root.locator("table.flow-report-steps");
  await expect(table).toBeVisible();
  await app.shot("R22-U18");
  await expect.soft(table.getByRole("columnheader", { name: "Where" })).toHaveCount(0);
  for (const cell of [table.getByRole("cell", { name: /failed · 404/ }), table.getByRole("cell", { name: /Ask for a missing page/ })])
    expect.soft(await cell.evaluate((e) => e.scrollWidth <= e.clientWidth), `${await cell.innerText()} is not cut`).toBe(true);
});

test("R23: the Run request settings call the checkbox a checkbox", async ({ app }) => {
  await app.open(seed(chain("one", "One request", [start, runGet("missing", 340, "Ask for a missing page")])));
  await node(app.root, "missing").click({ position: { x: 10, y: 10 } });
  const panel = app.root.getByRole("complementary", { name: "Step settings" });
  await panel.getByLabel("4xx/5xx counts as failed").uncheck();
  await app.page.waitForTimeout(400);
  await app.shot("R23-U20");
  await expect.soft(panel).toContainText("With this unchecked, a 4xx/5xx alone does not fail it.");
  await expect.soft(panel).toContainText("replaces the 4xx/5xx checkbox");
  await expect(panel).not.toContainText("switch");
});

test("R32: a small window reaches another flow from the sidebar, and the runs of a flow in the flow", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await size(app.page, 900, 600);
  const other = chain("other", "Second flow", [start]);
  await app.open(seed(chain("one", "First flow", [start, { id: "w", type: "wait", position: at(340), ms: 1 }]), {}));
  await app.page.evaluate((flow) => {
    const flows = JSON.parse(localStorage.getItem("rest-runner.flows")!);
    localStorage.setItem("rest-runner.flows", JSON.stringify([...flows, flow]));
  }, other);
  await app.start();
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
  await app.shot("R32-U17");

  await app.page.keyboard.press("Control+b");
  await expect(app.sidebar).toBeInViewport({ ratio: 1 });
  await app.openItem("Second flow");
  await expect(app.root.getByRole("textbox", { name: "Flow name" })).toHaveValue("Second flow");
  await expect(app.sidebar, "it makes room for the flow").toBeHidden();
  await app.openItem("First flow");
  await app.root.getByRole("button", { name: "Earlier runs" }).click();
  await app.root.getByRole("dialog", { name: "Earlier runs" }).getByRole("button").click();
  await expect(app.root.getByRole("heading", { name: "First flow" })).toBeVisible();
  await app.openItem("Second flow");
  await expect(app.root.getByRole("textbox", { name: "Flow name" })).toHaveValue("Second flow");
});
  await switcher.click();
  await expect(list).toBeInViewport({ ratio: 1 });
  await list.getByRole("button", { name: /Second flow/ }).click();
  await expect(app.root.getByRole("textbox", { name: "Flow name" })).toHaveValue("Second flow");
  await switcher.click();
  await list.getByRole("button", { name: /Run: First flow/ }).click();
  await expect(app.root.getByRole("heading", { name: "First flow" })).toBeVisible();
  await switcher.click();
  await list.getByRole("button", { name: /^Second flow/ }).click();
  await expect(app.root.getByRole("textbox", { name: "Flow name" })).toHaveValue("Second flow");
});

test("R04: the description and the schedule chip end in an ellipsis and say the rest on hover", async ({ app }) => {
  await size(app.page, 900, 600);
  const flow: Flow = { ...nightly, description: three.description };
  await app.open(seed(flow));
  const description = app.root.getByRole("textbox", { name: "Description" });
  await app.page.waitForTimeout(400);
  await app.shot("R04-U19");
  await expect.soft(description).toHaveCSS("text-overflow", "ellipsis");
  await expect.soft(description).toHaveAttribute("title", flow.description);
  await expect.soft(app.root.getByRole("textbox", { name: "Flow name" })).toHaveCSS("text-overflow", "ellipsis");
  await expect(app.root.locator(".schedule-chip")).toHaveAttribute("title", /Production · next /);
});

test("R08: New, Import, Export, Undo and Redo have 24px targets", async ({ app }) => {
  await app.open(seed(three));
  const name = app.root.getByRole("textbox", { name: "Flow name" });
  await name.fill("Renamed");
  await name.press("Tab");
  await app.root.getByRole("button", { name: "Undo" }).click();
  await app.shot("R08-U33");
  const nav = app.root.getByRole("navigation", { name: "Flows and flow runs" });
  const controls = {
    New: nav.getByRole("button", { name: "New", exact: true }),
    Import: nav.getByTitle("Import flows from a file"),
    Export: nav.getByRole("button", { name: "Export" }),
    "Hide the list": nav.getByRole("button", { name: "Hide the list" }),
    Redo: app.root.getByRole("button", { name: "Redo" }),
    "Flow actions": app.root.getByRole("button", { name: "Flow actions" }),
  };
  for (const [label, control] of Object.entries(controls)) expect.soft(await has24pxTarget(control), label).toBe(true);
  await app.root.getByRole("button", { name: "Redo" }).click();
  expect(await has24pxTarget(app.root.getByRole("button", { name: "Undo" })), "Undo").toBe(true);
});

test("U15: a suite step's counts are case runs, in the run panel, the report and the rows", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  const loop: FlowNode = { id: "loop", type: "loop", position: at(340), data: { name: "people.csv", text: "id\n1\n2\n" } };
  const step: FlowNode = { id: "suite", type: "run-suite", position: at(600), suiteId: "checks", retry: { times: 0, delayMs: 0 } };
  const flow: Flow = {
    ...chain("rows", "Every row", [start, loop, step]),
    edges: [
      { id: "1", source: "start", sourceHandle: "next", target: "loop" },
      { id: "2", source: "loop", sourceHandle: "row", target: "suite" },
    ],
  };
  const two = suite("checks", "Echo checks", ["one", "two"].map((id) => testCase(id, id, "{{baseUrl}}/people", [])));
  await app.open(seed(flow, { suites: [two] }));
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  const panel = app.root.locator(".flow-panel");
  await expect(panel.getByRole("button", { name: "Open report" })).toBeVisible();
  await panel.getByRole("button", { name: /Echo checks/ }).first().click();
  await expect.soft(panel).toContainText("2 of 2 case runs passed");
  await app.shot("U15");
  await panel.getByRole("button", { name: "Open report" }).click();
  const report = app.root.locator(".flow-report");
  await report.getByRole("cell", { name: /Echo checks/ }).first().click();
  await expect.soft(report.locator(".flow-report-child")).toContainText("2 of 2 case runs passed");
  await report.getByRole("tab", { name: "Rows" }).click();
  await report.getByRole("button", { name: /Echo checks/ }).first().click();
  await expect(report.locator(".rows-step-body")).toContainText("2 of 2 case runs passed");
});
