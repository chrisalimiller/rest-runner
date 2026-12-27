// Problems found in the review of the Testing and Flows fixes for the 0.3.10 UI review. Each test fails until its problem is fixed.
import type { Locator, Page } from "@playwright/test";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { assertion, expect, suite, test, testCase, type Seed } from "../check";

const LONG = "A very long name that a person really could give to something they run every night on every environment";
const size = (page: Page, width: number, height: number) => page.setViewportSize({ width, height });

const start: FlowNode = { id: "start", type: "start", position: { x: 80, y: 160 } };
const get = (id: string, x: number): FlowNode => ({ id, type: "run-request", position: { x, y: 160 }, requestId: "get-person", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true });
const wait = (id: string, x: number): FlowNode => ({ id, type: "wait", position: { x, y: 160 }, ms: 1 });
const flowOf = (id: string, name: string, nodes: FlowNode[]): Flow => ({
  id,
  name,
  description: "",
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ id: `${id}-${i}`, source: nodes[i].id, sourceHandle: nodes[i].type === "run-request" ? "passed" : "next", target: n.id })),
});
const three = flowOf("three", "Three steps", [start, get("a", 340), get("b", 600)]);
const six = flowOf("six", "Six steps", [start, get("a", 340), get("b", 600), get("c", 860), get("d", 1120), get("e", 1380)]);
const flowSeed = (flows: Flow[]): Seed => ({ section: "flows", flows, more: { "flow-open": flows[0]?.id ?? null } });

const node = (root: Locator, id: string) => root.locator(`.react-flow__node[data-id="${id}"]`);
/** Ids of the steps that are not wholly inside the canvas, once the view has stopped moving. */
async function outside(root: Locator): Promise<string[]> {
  await root.page().waitForTimeout(500);
  return root.locator(".flow-canvas").evaluate((canvas) => {
    const c = canvas.getBoundingClientRect();
    return [...canvas.querySelectorAll<HTMLElement>(".react-flow__node")]
      .filter((n) => {
        const b = n.getBoundingClientRect();
        return b.left < c.left - 0.5 || b.right > c.right + 0.5 || b.top < c.top - 0.5 || b.bottom > c.bottom + 0.5;
      })
      .map((n) => n.dataset.id!);
  });
}
const emptySpot = async (root: Locator) => {
  const b = (await root.locator(".react-flow__pane").boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + 40 };
};
const settings = (root: Locator) => root.getByRole("complementary", { name: "Step settings" });

const cases = (n: number, name = (i: number) => `Case ${i}`) =>
  Array.from({ length: n }, (_, i) => testCase(`c${i}`, name(i), "{{baseUrl}}/people", [assertion(`s${i}`, "status", "", "eq", "200"), assertion(`j${i}`, "json", "$.args.name", "eq", "Ada")]));
const echo = { ...suite("echo", "Echo checks", cases(2)), description: "Runs once for each row of the CSV." };
const seed: Seed = { section: "testing", suites: [echo], more: { "test-open-suite": "echo" } };

test("a click on empty canvas is not a pan: the flow is still refitted", async ({ app }) => {
  await size(app.page, 1600, 900);
  await app.open(flowSeed([three]));
  await node(app.root, "a").click({ position: { x: 10, y: 10 } });
  await expect(settings(app.root)).toBeVisible();
  const spot = await emptySpot(app.root);
  await app.page.mouse.click(spot.x, spot.y);
  await expect(settings(app.root)).toBeHidden();
  await size(app.page, 900, 600);
  const cut = await outside(app.root);
  await app.shot("click-then-resize");
  expect(cut).toEqual([]);
});

test("a step opened with the keyboard comes into view", async ({ app }) => {
  await size(app.page, 900, 600);
  await app.open(flowSeed([six]));
  await outside(app.root);
  const canvas = (await app.root.locator(".flow-canvas").boundingBox())!;
  let cut = "";
  for (const n of six.nodes) {
    const b = (await node(app.root, n.id).boundingBox())!;
    if (b.x < canvas.x + canvas.width && b.x + b.width > canvas.x + canvas.width) cut = n.id;
  }
  expect(cut, "a step is cut by the edge").not.toBe("");
  await node(app.root, "start").focus();
  for (let i = 0; i < 20 && (await app.page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.id)) !== cut; i++) await app.page.keyboard.press("Tab");
  await app.page.keyboard.press("Enter");
  await expect(settings(app.root)).toBeVisible();
  const still = await outside(app.root);
  await app.shot("keyboard-open");
  expect(still).not.toContain(cut);
});

for (const [w, h] of [[1000, 700], [900, 600]] as const)
  test(`with no flows, a flow file can still be imported at ${w}x${h}`, async ({ app }) => {
    await size(app.page, w, h);
    await app.open(flowSeed([]));
    await app.showSidebar();
    await app.shot(`no-flows-${w}`);
    await expect(app.root.getByText("Import", { exact: true }).filter({ visible: true }).first()).toBeVisible({ timeout: 3000 });
  });

test("in a small window, runs of one flow can be told apart by their result and time", async ({ app }) => {
  await size(app.page, 900, 600);
  for (const name of ["Echo check, then a missing page", "Nightly check of every person in every region", LONG]) {
    await app.open(flowSeed([flowOf("one", name, [start, wait("w", 340)])]));
    await app.root.getByRole("button", { name: "Run", exact: true }).click();
    await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
    await app.root.getByRole("button", { name: "Earlier runs" }).click();
    const list = app.root.getByRole("dialog", { name: "Earlier runs" });
    const detail = list.getByRole("button").first().locator(".nav-row-count");
    await expect(detail.getByRole("img", { name: "✓" })).toBeVisible();
    await app.page.waitForTimeout(300);
    await app.shot(`earlier-run-${name.length}`);
    const [d, l] = [(await detail.boundingBox())!, (await list.boundingBox())!];
    expect.soft(d.x + d.width, `the result of "${name}" is inside the list`).toBeLessThanOrEqual(l.x + l.width);
  }
});

test("opening another suite in a short window starts at its top", async ({ app, api }) => {
  api.on("GET /local/people", { json: { args: { name: "Person 0" } } });
  await size(app.page, 900, 600);
  await app.open({ ...seed, suites: [{ ...echo, cases: cases(12) }, { ...suite("second", "Second suite", cases(12)) }] });
  await app.root.locator("main").hover();
  await app.page.mouse.wheel(0, 700);
  await app.page.waitForTimeout(300);
  await app.root.getByRole("navigation", { name: "Suites and test runs" }).getByRole("button", { name: /Second suite/ }).click();
  await expect(app.root.getByRole("textbox", { name: "Suite name" })).toHaveValue("Second suite");
  await app.page.waitForTimeout(300);
  await app.shot("second-suite-900");
  await expect.soft(app.root.getByRole("textbox", { name: "Suite name" }), "its name").toBeInViewport({ timeout: 1000 });
  await expect.soft(app.root.getByRole("button", { name: "Run suite" }), "its Run button").toBeInViewport({ timeout: 1000 });
});

test("long suite and case names end in an ellipsis and say the rest on hover", async ({ app }) => {
  await size(app.page, 900, 600);
  await app.open({ ...seed, suites: [{ ...echo, name: LONG, cases: cases(2, () => LONG) }] });
  for (const label of ["Suite name", "Test case name"]) {
    const field = app.root.getByRole("textbox", { name: label }).first();
    expect.soft(await field.evaluate((e) => e.scrollWidth > e.clientWidth), `${label} is cut`).toBe(true);
    await expect.soft(field, label).toHaveAttribute("title", LONG);
    await expect.soft(field, label).toHaveCSS("text-overflow", "ellipsis", { timeout: 1000 });
  }
});

test("pasting several lines into a description leaves the caret after them", async ({ app }) => {
  await app.open(seed);
  const field = app.root.getByRole("textbox", { name: "Suite description" });
  await field.focus();
  await field.evaluate((el) => (el as HTMLTextAreaElement).setSelectionRange(5, 5));
  await app.page.keyboard.insertText("one\ntwo");
  await expect.poll(async () => (await app.stored<{ description: string }[]>("test-suites"))[0].description).toContain("Runs one two");
  expect(await field.evaluate((el) => (el as HTMLTextAreaElement).selectionStart)).toBe(12);
});
