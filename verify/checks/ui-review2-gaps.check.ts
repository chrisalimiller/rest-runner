// Problems found in the second review of the Testing and Flows fixes for the 0.3.10 UI review. Each test fails until its problem is fixed.
import type { Locator, Page } from "@playwright/test";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { expect, suite, test, type Seed } from "../check";

const start: FlowNode = { id: "start", type: "start", position: { x: 80, y: 160 } };
const get = (id: string, x: number, requestId = "get-person"): FlowNode => ({ id, type: "run-request", position: { x, y: 160 }, requestId, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true });
const wait = (id: string, x: number, ms = 1): FlowNode => ({ id, type: "wait", position: { x, y: 160 }, ms });
const chain = (id: string, name: string, nodes: FlowNode[]): Flow => ({
  id,
  name,
  description: "",
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ id: `${id}-${i}`, source: nodes[i].id, sourceHandle: nodes[i].type === "run-request" ? "passed" : "next", target: n.id })),
});
const three = chain("three", "Three steps", [start, get("a", 340), get("b", 600)]);
const six = chain("six", "Six steps", [start, get("a", 340), get("b", 600), get("c", 860), get("d", 1120), get("e", 1380)]);
const slow = chain("slow", "Slow steps", [start, ...["a", "b", "c", "d", "e"].map((id, i) => wait(id, 340 + i * 260, 1000))]);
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
/** Drags the empty canvas, as a person does to look at another part of the flow. */
const pan = async (root: Locator, dx: number, dy = 0) => {
  const b = (await root.locator(".react-flow__pane").boundingBox())!;
  const [x, y] = [b.x + b.width / 2, b.y + b.height - 60];
  await root.page().mouse.move(x, y);
  await root.page().mouse.down();
  await root.page().mouse.move(x + dx, y + dy, { steps: 6 });
  await root.page().mouse.up();
};
const outside = (root: Locator) =>
  root.locator(".flow-canvas").evaluate((canvas) => {
    const c = canvas.getBoundingClientRect();
    return [...canvas.querySelectorAll<HTMLElement>(".react-flow__node")]
      .filter((n) => {
        const b = n.getBoundingClientRect();
        return b.left < c.left - 0.5 || b.right > c.right + 0.5 || b.top < c.top - 0.5 || b.bottom > c.bottom + 0.5;
      })
      .map((n) => n.dataset.id!);
  });

test("looking at another section with a step open leaves the canvas where it was", async ({ app }) => {
  await size(app.page, 1280, 800);
  await app.open(seed(three));
  await settled(app.root);
  await openStep(app.root, "b");
  const before = await view(app.root);
  expect(await outside(app.root), "before").toEqual([]);
  await app.section("Requests");
  await app.page.waitForTimeout(500);
  await app.section("Flows");
  const after = await settled(app.root);
  await app.shot("back-from-requests");
  expect.soft(after, "the view").toBe(before);
  expect(await outside(app.root), "steps cut off after coming back").toEqual([]);
});

test("while a flow runs, a person can pan away from the open step", async ({ app }) => {
  await size(app.page, 1280, 800);
  await app.open(seed(slow));
  await settled(app.root);
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await openStep(app.root, "start");
  await pan(app.root, -420);
  const chosen = await view(app.root);
  let now = chosen;
  for (let i = 0; i < 20 && now === chosen; i++) {
    await app.page.waitForTimeout(100);
    now = await view(app.root);
  }
  await app.page.waitForTimeout(300);
  await expect(app.root.getByRole("button", { name: "Stop" }), "it still runs").toBeVisible();
  await app.shot("running-panned");
  expect(await view(app.root)).toBe(chosen);
});

test("editing the open step does not move the canvas", async ({ app }) => {
  await size(app.page, 1280, 800);
  await app.open(seed(slow));
  await settled(app.root);
  await openStep(app.root, "a");
  await pan(app.root, -420);
  const chosen = await settled(app.root);
  await settings(app.root).locator("input").first().click();
  await app.page.keyboard.press("End");
  await app.page.keyboard.type("5");
  const after = await settled(app.root);
  await app.shot("edited-panned");
  expect(after).toBe(chosen);
});

test("a step dropped partly over the edge stays there", async ({ app }) => {
  await size(app.page, 1280, 800);
  await app.open(seed(three));
  const before = await settled(app.root);
  const canvas = (await app.root.locator(".flow-canvas").boundingBox())!;
  const b = (await node(app.root, "b").boundingBox())!;
  const target = { x: canvas.x + canvas.width - 90, y: canvas.y + canvas.height / 2 + 60 };
  await app.page.mouse.move(b.x + 8, b.y + 8);
  await app.page.mouse.down();
  await app.page.mouse.move(target.x, target.y, { steps: 20 });
  for (let i = 0; i < 20; i++) {
    await app.page.mouse.move(target.x - (i % 2), target.y);
    await app.page.waitForTimeout(30);
  }
  const during = await view(app.root);
  await app.page.mouse.up();
  const after = await settled(app.root);
  await app.shot("dropped-over-edge");
  expect.soft(during, "while dragging").toBe(before);
  expect(after, "after the drop").toBe(before);
});

test("undo with a step open does not move the canvas", async ({ app }) => {
  await size(app.page, 1280, 800);
  await app.open(seed(slow));
  await settled(app.root);
  await app.root.getByRole("textbox", { name: "Flow name" }).fill("Renamed");
  await openStep(app.root, "a");
  await pan(app.root, -420);
  const chosen = await settled(app.root);
  await app.root.getByRole("button", { name: "Undo" }).click();
  expect(await settled(app.root)).toBe(chosen);
});

test("a step picked from the problems list is put in the middle", async ({ app }) => {
  await size(app.page, 1280, 800);
  const broken = chain("broken", "Broken", [...six.nodes.slice(0, 5), get("far", 2400, "gone")]);
  await app.open(seed(broken));
  await settled(app.root);
  await app.root.locator(".flow-run-panel, aside").getByRole("button", { name: /request/i }).first().click();
  await app.page.waitForTimeout(700);
  await app.shot("problem-picked");
  const canvas = (await app.root.locator(".flow-canvas").boundingBox())!;
  const far = (await node(app.root, "far").boundingBox())!;
  const off = Math.abs(far.x + far.width / 2 - (canvas.x + canvas.width / 2));
  expect(off, "distance from the middle").toBeLessThan(60);
});

test("a click whose pointer slips by one pixel is not a pan either", async ({ app }) => {
  await size(app.page, 1600, 900);
  await app.open(seed(three));
  await settled(app.root);
  await openStep(app.root, "a");
  const b = (await app.root.locator(".react-flow__pane").boundingBox())!;
  const [x, y] = [b.x + b.width / 2, b.y + 40];
  await app.page.mouse.move(x, y);
  await app.page.mouse.down();
  await app.page.mouse.move(x + 1, y);
  await app.page.mouse.up();
  await expect(settings(app.root)).toBeHidden();
  await size(app.page, 900, 600);
  await settled(app.root);
  await app.shot("slipped-click");
  expect(await outside(app.root)).toEqual([]);
});

test("wiring two other steps does not bring the open step back", async ({ app }) => {
  await size(app.page, 1280, 800);
  const loose = { ...slow, edges: slow.edges.filter((e) => e.source !== "b") };
  await app.open(seed(loose));
  await settled(app.root);
  await openStep(app.root, "start");
  await pan(app.root, -420);
  const chosen = await settled(app.root);
  const from = (await node(app.root, "b").locator(".react-flow__handle.source").first().boundingBox())!;
  const to = (await node(app.root, "c").locator(".react-flow__handle.target").first().boundingBox())!;
  await app.page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await app.page.mouse.down();
  await app.page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await app.page.mouse.up();
  await expect.poll(async () => (await app.stored<Flow[]>("flows"))[0].edges.length, "the wire is made").toBe(5);
  expect(await settled(app.root)).toBe(chosen);
});

test("with no flows, the buttons are centred under the text", async ({ app }) => {
  for (const [w, h] of [[1280, 800], [900, 600]] as const) {
    await size(app.page, w, h);
    await app.open({ section: "flows", flows: [] });
    await app.shot(`no-flows-${w}`);
    const title = (await app.root.getByRole("heading", { name: "Flows", exact: true }).boundingBox())!;
    const { left, right } = await app.root.locator("main").evaluate((main) => {
      const all = [...main.querySelectorAll("button")].map((b) => b.getBoundingClientRect());
      return { left: Math.min(...all.map((b) => b.left)), right: Math.max(...all.map((b) => b.right)) };
    });
    expect.soft(Math.abs((left + right) / 2 - (title.x + title.width / 2)), `off centre at ${w}`).toBeLessThan(2);
  }
});

const TEXT = "Runs once for each row of the CSV.";
const described: Seed = { section: "testing", suites: [{ ...suite("first", "First suite", []), description: TEXT }], more: { "test-open-suite": "first" } };
const description = (root: Locator) => root.getByRole("textbox", { name: "Suite description" });
const state = (field: Locator) => field.evaluate((el) => ({ value: (el as HTMLTextAreaElement).value, caret: (el as HTMLTextAreaElement).selectionStart }));
/** Copies text from a plain text box and pastes it over [from, to], as a person does. */
async function paste(field: Locator, text: string, from: number, to = from) {
  const keyboard = field.page().keyboard;
  await field.page().evaluate((t) => {
    const box = document.body.appendChild(Object.assign(document.createElement("textarea"), { id: "copy-from", value: t }));
    box.focus();
    box.select();
  }, text);
  await keyboard.press("Control+c");
  await field.page().evaluate(() => document.getElementById("copy-from")!.remove());
  await field.focus();
  await field.evaluate((el, [a, b]) => (el as HTMLTextAreaElement).setSelectionRange(a, b), [from, to]);
  await keyboard.press("Control+v");
}

test("typing goes on in one place after pasting the same words on two lines", async ({ app }) => {
  await app.open(described);
  const field = description(app.root);
  await paste(field, "once\nfor", 5, 13);
  await expect(field).toHaveValue(TEXT);
  await app.page.keyboard.press("End");
  await app.page.keyboard.type(" Twice.");
  await expect(field).toHaveValue(`${TEXT} Twice.`, { timeout: 1000 });
});

test("Undo takes back a paste of several lines", async ({ app }) => {
  await app.open(described);
  const field = description(app.root);
  await paste(field, "one\ntwo", 0, TEXT.length);
  await expect(field).toHaveValue("one two");
  await app.page.keyboard.press("Control+z");
  await app.page.waitForTimeout(200);
  await app.shot("undo-paste");
  expect((await state(field)).value).toBe(TEXT);
});
