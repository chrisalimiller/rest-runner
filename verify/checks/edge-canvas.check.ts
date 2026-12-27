// The flow canvas in cases the UI review did not name: a click that is not a pan, the keyboard, other sections, big flows.
import type { Locator, Page } from "@playwright/test";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { expect, suite, test, testCase, type Seed } from "../check";

const start: FlowNode = { id: "start", type: "start", position: { x: 80, y: 160 } };
const get = (id: string, x: number, y = 160, label = ""): FlowNode => ({ id, type: "run-request", position: { x, y }, label, requestId: "get-person", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true });
const chain = (id: string, name: string, nodes: FlowNode[]): Flow => ({
  id,
  name,
  description: "",
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ id: `${id}-${i}`, source: nodes[i].id, sourceHandle: nodes[i].type === "start" ? "next" : "passed", target: n.id })),
});
const three = chain("three", "Three steps", [start, get("a", 340), get("b", 600)]);
const full = chain("full", "Sixty steps", [start, ...Array.from({ length: 60 }, (_, i) => get(`n${i}`, 340 + (i % 12) * 260, 160 + Math.floor(i / 12) * 160))]);
const seed = (flows: Flow[], extra: Seed = {}): Seed => ({
  section: "flows",
  flows,
  suites: [suite("checks", "Echo checks", [testCase("one", "One person", "{{baseUrl}}/people", [])])],
  ...extra,
  more: { "flow-open": flows[0].id, ...extra.more },
});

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
const size = (page: Page, width: number, height: number) => page.setViewportSize({ width, height });
const emptySpot = async (root: Locator) => {
  const b = (await root.locator(".react-flow__pane").boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + 40 };
};
const settings = (root: Locator) => root.getByRole("complementary", { name: "Step settings" });

test("steps added from the palette come into view one after another", async ({ app }) => {
  await size(app.page, 900, 600);
  await app.open(seed([chain("new", "New flow", [start])]));
  const seen = new Set(["start"]);
  for (const name of ["Run request", "Wait", "If", "Run suite", "Parallel", "Set variable"]) {
    await app.root.getByRole("toolbar", { name: "Add a step" }).getByRole("button", { name, exact: true }).click();
    const cut = await outside(app.root);
    const ids = await app.root.locator(".react-flow__node").evaluateAll((all) => all.map((n) => (n as HTMLElement).dataset.id!));
    const added = ids.find((id) => !seen.has(id))!;
    seen.add(added);
    expect.soft(cut, `${name} is in view`).not.toContain(added);
  }
  await app.shot("palette");
});

test("the canvas is right after the window changed while another section was on screen", async ({ app }) => {
  await size(app.page, 1600, 900);
  await app.open(seed([three], { section: "requests" }));
  await app.section("Flows");
  expect.soft(await outside(app.root), "first look at Flows").toEqual([]);
  await app.section("Testing");
  await size(app.page, 900, 600);
  await app.section("Flows");
  expect.soft(await outside(app.root), "after a resize elsewhere").toEqual([]);
  await size(app.page, 1920, 1080);
  expect.soft(await outside(app.root), "at 1920x1080").toEqual([]);
});

test("every flow opens fitted, whatever was done to the one before", async ({ app }) => {
  await app.open(seed([three, { ...three, id: "other", name: "Other steps" }]));
  await outside(app.root);
  const spot = await emptySpot(app.root);
  await app.page.mouse.move(spot.x, spot.y);
  await app.page.mouse.wheel(0, -600);
  await app.page.waitForTimeout(300);
  await app.openItem("Other steps");
  expect.soft(await outside(app.root), "the next flow").toEqual([]);
  // Its tab is still open and keeps the view the person chose. Opened again, the flow is fitted.
  await app.root.getByRole("tab", { name: /Three steps/ }).click();
  expect.soft(await outside(app.root), "the view that was left").not.toEqual([]);
  await app.page.keyboard.press("Control+w");
  await app.openItem("Three steps");
  expect.soft(await outside(app.root), "back to the first").toEqual([]);
});

test("the open step stays in view through every window size, and while the panel is dragged", async ({ app }) => {
  await size(app.page, 1920, 1080);
  await app.open(seed([full]));
  await outside(app.root);
  await node(app.root, "n3").click({ position: { x: 10, y: 10 } });
  await expect(settings(app.root)).toBeVisible();
  for (const [w, h] of [[1280, 850], [1000, 700], [900, 600], [1920, 1080]]) {
    await size(app.page, w, h);
    expect.soft(await outside(app.root), `at ${w}x${h}`).not.toContain("n3");
    await app.shot(`full-${w}x${h}`);
  }
  await size(app.page, 1280, 850);
  await outside(app.root);
  const bar = (await app.root.getByRole("separator", { name: "Resize the right panel" }).boundingBox())!;
  await app.page.mouse.move(bar.x + bar.width / 2, bar.y + 200);
  await app.page.mouse.down();
  await app.page.mouse.move(bar.x - 400, bar.y + 200, { steps: 12 });
  await app.page.mouse.up();
  expect.soft(await outside(app.root), "after dragging the panel").not.toContain("n3");
  await app.shot("panel-dragged");
});

test("a wheel zoom, the zoom buttons and the minimap each keep the view the person chose", async ({ app }) => {
  await size(app.page, 1600, 900);
  await app.open(seed([three]));
  await outside(app.root);
  const view = () => app.root.locator(".react-flow__viewport").evaluate((e) => (e as HTMLElement).style.transform);
  const spot = await emptySpot(app.root);
  const map = (await app.root.locator(".flow-minimap").boundingBox())!;
  const ways: Record<string, () => Promise<void>> = {
    wheel: async () => {
      await app.page.mouse.move(spot.x, spot.y);
      await app.page.mouse.wheel(0, -300);
    },
    "Zoom In": () => app.root.getByRole("button", { name: "Zoom In" }).click(),
    minimap: async () => {
      await app.page.mouse.move(map.x + 70, map.y + 50);
      await app.page.mouse.down();
      await app.page.mouse.move(map.x + 90, map.y + 60, { steps: 5 });
      await app.page.mouse.up();
    },
  };
  for (const [name, act] of Object.entries(ways)) {
    await app.root.getByRole("button", { name: "Fit View" }).click();
    await app.page.waitForTimeout(500);
    const fitted = await view();
    await act();
    await app.page.waitForTimeout(500);
    const chosen = await view();
    expect.soft(chosen, `${name} moves the view`).not.toBe(fitted);
    await size(app.page, 1500, 860);
    await app.page.waitForTimeout(400);
    expect.soft(await view(), `${name} is kept on resize`).toBe(chosen);
    await size(app.page, 1600, 900);
    await app.page.waitForTimeout(300);
  }
});

test("with a step open, a flow that fits is still fitted whole after a resize", async ({ app }) => {
  await size(app.page, 1600, 900);
  await app.open(seed([three]));
  await outside(app.root);
  await node(app.root, "b").click({ position: { x: 10, y: 10 } });
  await expect(settings(app.root)).toBeVisible();
  for (const [w, h] of [[900, 600], [1280, 850], [1000, 700]]) {
    await size(app.page, w, h);
    expect.soft(await outside(app.root), `at ${w}x${h}`).toEqual([]);
  }
});

test("the open step does not leave the canvas while the panel is being dragged", async ({ app }) => {
  await size(app.page, 1280, 850);
  await app.open(seed([full]));
  await outside(app.root);
  // Reach a later step without panning: each click brings the next one in.
  for (const id of ["n0", "n1", "n2", "n3"]) {
    await node(app.root, id).click({ position: { x: 6, y: 10 } });
    await app.page.waitForTimeout(400);
  }
  const at = () =>
    app.root.locator(".flow-canvas").evaluate((c) => {
      const n = c.querySelector('.react-flow__node[data-id="n3"]')!.getBoundingClientRect();
      const b = c.getBoundingClientRect();
      return Math.round(Math.max(0, Math.min(n.right, b.right) - Math.max(n.left, b.left)) / n.width * 100);
    });
  expect(await at(), "the open step is in view before the drag").toBe(100);
  const bar = (await app.root.getByRole("separator", { name: "Resize the right panel" }).boundingBox())!;
  await app.page.mouse.move(bar.x + bar.width / 2, bar.y + 200);
  await app.page.mouse.down();
  const seen: number[] = [];
  for (let i = 1; i <= 15; i++) {
    await app.page.mouse.move(bar.x - i * 4, bar.y + 200);
    await app.page.waitForTimeout(30);
    seen.push(await at());
    if (i === 8) await app.shot("while-dragging");
  }
  await app.page.mouse.up();
  await app.page.waitForTimeout(500);
  expect.soft(await at(), "after the drag").toBe(100);
  expect(Math.min(...seen), `share of the open step in view during the drag: ${seen.join(", ")}`).toBeGreaterThan(50);
});
