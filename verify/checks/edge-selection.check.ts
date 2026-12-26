// Selecting with a box, and zooming with a step open, leave the canvas where the person put it.
import type { Locator, Page } from "@playwright/test";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { expect, test, type Seed } from "../check";

const start: FlowNode = { id: "start", type: "start", position: { x: 80, y: 160 } };
const get = (id: string, x: number, requestId = "get-person"): FlowNode => ({ id, type: "run-request", position: { x, y: 160 }, requestId, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true });
const chain = (id: string, name: string, nodes: FlowNode[]): Flow => ({
  id,
  name,
  description: "",
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ id: `${id}-${i}`, source: nodes[i].id, sourceHandle: nodes[i].type === "run-request" ? "passed" : "next", target: n.id })),
});
const three = chain("three", "Three steps", [start, get("a", 340), get("b", 600)]);
const seed = (...flows: Flow[]): Seed => ({ section: "flows", flows, more: { "flow-open": flows[0].id } });

const size = (page: Page, width: number, height: number) => page.setViewportSize({ width, height });
const node = (root: Locator, id: string) => root.locator(`.react-flow__node[data-id="${id}"]`);
const settings = (root: Locator) => root.getByRole("complementary", { name: "Step settings" });
/** Where the canvas is, in whole pixels, and its zoom. */
const view = (root: Locator) =>
  root.locator(".react-flow__viewport").evaluate((e) => {
    const m = new DOMMatrix(getComputedStyle(e).transform);
    return `${Math.round(m.e)}, ${Math.round(m.f)} at ${m.a.toFixed(2)}`;
  });
const settled = async (root: Locator) => {
  await root.page().waitForTimeout(500);
  return view(root);
};
const openStep = async (root: Locator, id: string) => {
  await node(root, id).click({ position: { x: 8, y: 8 } });
  await expect(settings(root)).toBeVisible();
  await root.page().waitForTimeout(500);
};

test("a selection box around one step does not move the canvas", async ({ app }) => {
  await size(app.page, 1280, 800);
  await app.open(seed(three));
  const before = await settled(app.root);
  const a = (await node(app.root, "a").boundingBox())!;
  await app.page.keyboard.down("Shift");
  await app.page.mouse.move(a.x - 8, a.y - 30);
  await app.page.mouse.down();
  await app.page.mouse.move(a.x + a.width + 8, a.y + a.height + 30, { steps: 15 });
  await app.page.waitForTimeout(400);
  const during = await view(app.root);
  await app.page.mouse.up();
  await app.page.keyboard.up("Shift");
  await expect(settings(app.root)).toBeVisible();
  expect.soft(during, "while drawing").toBe(before);
  expect(await settled(app.root), "after").toBe(before);
});

test("zooming in elsewhere with a step open keeps the zoomed view", async ({ app }) => {
  await size(app.page, 900, 600);
  await app.open(seed(three));
  await settled(app.root);
  await openStep(app.root, "start");
  const b = (await node(app.root, "b").boundingBox())!;
  await app.page.mouse.move(b.x + b.width / 2, b.y + b.height + 60);
  const views: string[] = [];
  for (let i = 0; i < 5; i++) {
    await app.page.mouse.wheel(0, -150);
    await app.page.waitForTimeout(80);
    views.push(await view(app.root));
  }
  const last = views.at(-1)!;
  const after = await settled(app.root);
  await app.shot("zoomed-elsewhere");
  expect(after, views.join(" | ")).toBe(last);
});
