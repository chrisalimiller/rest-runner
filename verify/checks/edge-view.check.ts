// The flow canvas moves only when the person asks: a click, Enter or Space on a step, a new step, or a problem picked from the list.
import type { Locator, Page } from "@playwright/test";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { expect, test, type Seed } from "../check";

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
/** Too long to fit, so it opens on Start at full size and one step is cut by the right edge. */
const long = chain("long", "Long flow", [start, ...["a", "b", "c", "d", "e", "f", "g", "h"].map((id, i) => wait(id, 340 + i * 260))]);
const slow = chain("slow", "Slow steps", [start, ...["a", "b", "c", "d"].map((id, i) => wait(id, 340 + i * 260, 400))]);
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
  await root.page().waitForTimeout(450);
  return view(root);
};
const openStep = async (root: Locator, id: string) => {
  await node(root, id).click({ position: { x: 8, y: 8 } });
  await expect(settings(root)).toBeVisible();
  await root.page().waitForTimeout(400);
};
/** Drags the empty canvas, as a person does to look at another part of the flow. */
const pan = async (root: Locator, dx: number, dy = 0, steps = 6) => {
  const b = (await root.locator(".react-flow__pane").boundingBox())!;
  const [x, y] = [b.x + b.width * 0.75, b.y + b.height - 60];
  await root.page().mouse.move(x, y);
  await root.page().mouse.down();
  await root.page().mouse.move(x + dx, y + dy, { steps });
  await root.page().mouse.up();
};
/** How many pixels of a step are cut off by an edge of the canvas. */
const cut = (root: Locator, id: string) =>
  root.locator(".flow-canvas").evaluate((canvas, step) => {
    const c = canvas.getBoundingClientRect();
    const b = canvas.querySelector(`.react-flow__node[data-id="${step}"]`)!.getBoundingClientRect();
    return Math.round(Math.max(0, c.left - b.left, b.right - c.right, c.top - b.top, b.bottom - c.bottom));
  }, id);
/** The step cut by the right edge, with some of it showing. */
async function cutStep(root: Locator, flow: Flow): Promise<string> {
  const canvas = (await root.locator(".flow-canvas").boundingBox())!;
  const edge = canvas.x + canvas.width;
  for (const n of flow.nodes) {
    const b = (await node(root, n.id).boundingBox())!;
    if (b.x < edge - 12 && b.x + b.width > edge + 2) return n.id;
  }
  throw new Error("No step is cut by the right edge");
}
const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(".react-flow__node")?.dataset.id);

for (const how of ["fitted", "panned"]) {
  test(`no section switch moves the canvas, slow or quick, with a step open and the view ${how}`, async ({ app }) => {
    await size(app.page, 1280, 800);
    await app.open(seed(three));
    // The second tab brings the strip of tabs, which takes some height: here before the view is chosen.
    await app.section("Requests");
    await app.section("Flows");
    await settled(app.root);
    await openStep(app.root, "b");
    if (how === "panned") await pan(app.root, -300, -40);
    const chosen = await settled(app.root);
    for (const pause of [0, 300]) {
      for (const section of ["Requests", "Testing", "Tools"] as const) {
        await app.section(section);
        await app.page.waitForTimeout(pause);
        await app.section("Flows");
        expect.soft(await settled(app.root), `${section} for ${pause} ms`).toBe(chosen);
      }
    }
    await settings(app.root).getByRole("button", { name: "Open the request" }).click();
    await expect(app.root.locator(".url-input").first()).toBeVisible();
    await app.section("Flows");
    expect.soft(await settled(app.root), "Open the request").toBe(chosen);
    await expect(settings(app.root), "the step is still open").toBeVisible();
  });
}

test("leaving while a clicked step is still coming into view ends with it in view", async ({ app }) => {
  await size(app.page, 900, 600);
  await app.open(seed(long));
  await settled(app.root);
  const id = await cutStep(app.root, long);
  await node(app.root, id).click({ position: { x: 6, y: 10 } });
  await app.section("Requests");
  await app.page.waitForTimeout(60);
  await app.section("Flows");
  await settled(app.root);
  await app.shot("left-during-reveal");
  expect(await cut(app.root, id)).toBe(0);
});

test("Undo and Redo of an edit, a move, a new step and a removed step keep the view", async ({ app }) => {
  await size(app.page, 1600, 900);
  await app.open(seed(long));
  await settled(app.root);
  const count = () => app.root.locator(".react-flow__node").count();
  // An edit, a move of the open step, and a removed neighbour.
  await openStep(app.root, "a");
  await settings(app.root).locator("input").first().fill("Renamed");
  const box = (await node(app.root, "b").boundingBox())!;
  await app.page.mouse.move(box.x + 20, box.y + 10);
  await app.page.mouse.down();
  await app.page.mouse.move(box.x + 60, box.y + 90, { steps: 8 });
  await app.page.mouse.up();
  await app.page.keyboard.press("Delete");
  await expect.poll(count).toBe(long.nodes.length - 1);
  await openStep(app.root, "a");
  await app.root.locator(".flow-canvas").evaluate(() => (document.activeElement as HTMLElement).blur());
  await pan(app.root, -500, -60);
  const chosen = await settled(app.root);
  await expect(node(app.root, "b"), "b is the removed step").toHaveCount(0);
  for (const key of ["Control+z", "Control+z", "Control+z", "Control+Shift+z", "Control+Shift+z", "Control+y"]) {
    await app.page.keyboard.press(key);
    expect.soft(await settled(app.root), key).toBe(chosen);
    if (key === "Control+z") await expect(node(app.root, "b"), "b is back").toHaveCount(1);
  }
  await expect(node(app.root, "b"), "everything is redone").toHaveCount(0);
  await app.shot("undone-and-redone");
});

test("a run from start to end, and a stopped one, keep the view with a step open", async ({ app }) => {
  await size(app.page, 1280, 800);
  await app.open(seed(slow));
  await settled(app.root);
  await openStep(app.root, "a");
  await pan(app.root, -420, 30);
  const chosen = await settled(app.root);
  const run = app.root.getByRole("button", { name: "Run", exact: true });
  const stop = app.root.getByRole("button", { name: "Stop" });
  const seen = new Set<string>();
  await run.click();
  await expect(stop).toBeVisible();
  while (await stop.isVisible()) {
    seen.add(await view(app.root));
    await app.page.waitForTimeout(50);
  }
  seen.add(await settled(app.root));
  expect.soft([...seen], "the whole run").toEqual([chosen]);
  await run.click();
  await expect(stop).toBeVisible();
  await app.page.waitForTimeout(500);
  await stop.click();
  await expect(run).toBeVisible();
  expect.soft(await settled(app.root), "after Stop").toBe(chosen);
  await app.shot("after-runs");
});

for (const key of ["Enter", "Space"]) {
  test(`${key} opens a cut-off step and brings it in, once`, async ({ app }) => {
    await size(app.page, 900, 600);
    await app.open(seed(long));
    const first = await settled(app.root);
    // A step already in view opens without a move.
    await node(app.root, "start").focus();
    await app.page.keyboard.press(key);
    await expect(settings(app.root)).toBeVisible();
    expect.soft(await settled(app.root), "a step already in view").toBe(first);

    const id = await cutStep(app.root, long);
    for (let i = 0; i < 30 && !(await node(app.root, id).evaluate((e) => e === document.activeElement)); i++) await app.page.keyboard.press("Tab");
    expect(await focused(app.page)).toBe(id);
    expect.soft(await cut(app.root, id), "focus alone does not bring it in").toBeGreaterThan(0);
    await app.page.keyboard.press(key);
    await settled(app.root);
    await app.shot(`opened-with-${key}`);
    expect.soft(await cut(app.root, id), "it is in view").toBe(0);

    await pan(app.root, -400);
    const chosen = await settled(app.root);
    await settings(app.root).locator("input").first().click();
    await app.page.keyboard.type("x y");
    await app.page.keyboard.press("Enter");
    expect.soft(await settled(app.root), `${key} in its settings`).toBe(chosen);
  });

  test(`${key} on the + inside a cut-off step opens the list of steps and leaves the view`, async ({ app }) => {
    await size(app.page, 1000, 700);
    // Two loose steps, so their + buttons show; "far" is cut by the left edge once the person has panned.
    const loose: Flow = { ...three, id: "loose", nodes: [start, wait("near", 340), wait("far", 600)], edges: [] };
    await app.open(seed(loose));
    await settled(app.root);
    await openStep(app.root, "start");
    const b = (await node(app.root, "near").boundingBox())!;
    const canvas = (await app.root.locator(".flow-canvas").boundingBox())!;
    await pan(app.root, canvas.x - b.x - b.width / 2, 0, 12);
    const chosen = await settled(app.root);
    expect(await cut(app.root, "near"), "the step is cut").toBeGreaterThan(10);
    const plus = node(app.root, "near").getByRole("button", { name: /^Add a step after/ });
    await plus.focus();
    await app.page.keyboard.press(key);
    const picker = app.page.getByRole("dialog", { name: "Add a step" });
    await expect(picker).toBeVisible();
    expect.soft(await settled(app.root), "the list is open").toBe(chosen);
    await app.shot(`plus-with-${key}`);
    await app.page.keyboard.press("Escape");
    await expect(picker).toBeHidden();
    expect.soft(await settled(app.root), "the list is closed again").toBe(chosen);
    // Picking a step is asking for it: the new one comes in.
    await plus.focus();
    await app.page.keyboard.press(key);
    await app.page.keyboard.type("Wait");
    await app.page.keyboard.press("Enter");
    await expect(app.root.locator(".react-flow__node")).toHaveCount(4);
    await settled(app.root);
    const added = await app.root.locator(".react-flow__node").evaluateAll((all) => all.map((n) => (n as HTMLElement).dataset.id!).find((id) => !["start", "near", "far"].includes(id))!);
    expect.soft(await cut(app.root, added), "the new step is in view").toBe(0);
  });
}

test("Enter and Space in a note type into it and leave the view", async ({ app }) => {
  await size(app.page, 900, 600);
  const noted: Flow = { ...long, id: "noted", nodes: [...long.nodes, { id: "note", type: "note", position: { x: 80, y: 330 }, text: "First", width: 200, height: 120 }] };
  await app.open(seed(noted));
  await settled(app.root);
  await node(app.root, "note").locator("textarea").click();
  await app.page.keyboard.press("End");
  const b = (await node(app.root, "note").boundingBox())!;
  const canvas = (await app.root.locator(".flow-canvas").boundingBox())!;
  await pan(app.root, canvas.x - b.x - b.width / 2, 0, 12);
  const chosen = await settled(app.root);
  await node(app.root, "note").locator("textarea").evaluate((e) => (e as HTMLElement).focus({ preventScroll: true }));
  await app.page.keyboard.press("Enter");
  await app.page.waitForTimeout(100);
  await app.page.keyboard.press("Space");
  await app.page.waitForTimeout(100);
  await app.page.keyboard.type("Second", { delay: 40 });
  expect(await settled(app.root)).toBe(chosen);
  const text = (await app.stored<Flow[]>("flows"))[0].nodes.find((n) => n.id === "note") as { text: string };
  expect(text.text).toBe("First\n Second");
});

test("a problem picked from the list comes to the middle each time, and only then", async ({ app }) => {
  await size(app.page, 1280, 800);
  const broken = chain("broken", "Broken", [...long.nodes.slice(0, 5), get("far", 2400, "gone")]);
  await app.open(seed(broken, three));
  await settled(app.root);
  const problem = app.root.locator(".flow-run-panel, aside").getByRole("button", { name: /request/i }).first();
  const off = async () => {
    const canvas = (await app.root.locator(".flow-canvas").boundingBox())!;
    const far = (await node(app.root, "far").boundingBox())!;
    return Math.round(Math.abs(far.x + far.width / 2 - (canvas.x + canvas.width / 2)));
  };
  await problem.click();
  await settled(app.root);
  expect.soft(await off(), "the first time").toBeLessThan(60);
  await pan(app.root, 350, -50);
  const chosen = await settled(app.root);
  await app.section("Testing");
  await app.section("Flows");
  expect.soft(await settled(app.root), "after another section").toBe(chosen);
  await settings(app.root).locator("input").first().fill("Named");
  expect.soft(await settled(app.root), "after an edit").toBe(chosen);
  await settings(app.root).getByRole("button", { name: /^Close/ }).first().click();
  expect.soft(await settled(app.root), "after closing its settings").toBe(chosen);
  await problem.click();
  await settled(app.root);
  expect.soft(await off(), "the same problem again").toBeLessThan(60);
});

test("wires, removed steps and new steps move nothing but the new step into view", async ({ app }) => {
  await size(app.page, 1280, 800);
  await app.open(seed(long));
  await settled(app.root);
  await openStep(app.root, "start");
  await pan(app.root, -420);
  let chosen = await settled(app.root);
  // The wire between b and c is in view.
  const wire = (await app.root.locator('.react-flow__edge[data-id="long-2"] path').first().boundingBox())!;
  await app.page.mouse.click(wire.x + wire.width / 2, wire.y + wire.height / 2);
  await expect(settings(app.root)).toBeHidden();
  expect.soft(await settled(app.root), "a wire is selected").toBe(chosen);
  await app.page.keyboard.press("Delete");
  await expect(app.root.locator('.react-flow__edge[data-id="long-2"]')).toHaveCount(0);
  expect.soft(await settled(app.root), "a wire is removed").toBe(chosen);

  await app.root.getByRole("toolbar", { name: "Add a step" }).getByRole("button", { name: "Wait", exact: true }).focus();
  await app.page.keyboard.press("Enter");
  await expect(app.root.locator(".react-flow__node")).toHaveCount(long.nodes.length + 1);
  await settled(app.root);
  const added = await app.root.locator(".react-flow__node").evaluateAll((all, known) => all.map((n) => (n as HTMLElement).dataset.id!).find((id) => !known.includes(id))!, long.nodes.map((n) => n.id));
  expect.soft(await cut(app.root, added), "the new step is in view").toBe(0);
  await pan(app.root, -300, -30);
  chosen = await settled(app.root);
  await app.page.keyboard.press("Control+z");
  await expect(node(app.root, added)).toHaveCount(0);
  expect.soft(await settled(app.root), "the new step is undone").toBe(chosen);
  await app.page.keyboard.press("Control+Shift+z");
  await expect(node(app.root, added)).toHaveCount(1);
  expect.soft(await settled(app.root), "and redone").toBe(chosen);
});

for (const how of ["its Close button", "a click on empty canvas"]) {
  test(`closing a step's settings by ${how} after panning away leaves the view`, async ({ app }) => {
    await size(app.page, 1280, 800);
    await app.open(seed(long));
    await settled(app.root);
    await openStep(app.root, "start");
    await pan(app.root, -300);
    await pan(app.root, -300);
    const chosen = await settled(app.root);
    if (how === "its Close button") await settings(app.root).getByRole("button", { name: /^Close/ }).first().click();
    else {
      const b = (await app.root.locator(".react-flow__pane").boundingBox())!;
      await app.page.mouse.click(b.x + b.width / 2, b.y + b.height - 60);
    }
    await expect(settings(app.root)).toBeHidden();
    expect(await settled(app.root)).toBe(chosen);
  });
}

test("dragging a cut-off step leaves the canvas still, and a click on it afterwards brings it in", async ({ app }) => {
  await size(app.page, 900, 600);
  await app.open(seed(long));
  const before = await settled(app.root);
  const id = await cutStep(app.root, long);
  const b = (await node(app.root, id).boundingBox())!;
  const [x, y] = [b.x + 8, b.y + 12];
  const views = new Set<string>();
  await app.page.mouse.move(x, y);
  await app.page.mouse.down();
  for (let i = 1; i <= 25; i++) {
    await app.page.mouse.move(x - i / 5, y + i * 4);
    await app.page.waitForTimeout(20);
    views.add(await view(app.root));
  }
  await app.page.mouse.up();
  views.add(await settled(app.root));
  expect.soft([...views], "during and after the drag").toEqual([before]);
  await expect(settings(app.root), "the dragged step is open").toBeVisible();
  await node(app.root, id).click({ position: { x: 6, y: 10 } });
  await settled(app.root);
  expect(await cut(app.root, id), "after a click").toBe(0);
});

test("a slow pan and a double-click zoom both count as moving the view", async ({ app }) => {
  await size(app.page, 1600, 900);
  await app.open(seed(three));
  await settled(app.root);
  for (const how of ["slow pan", "double click"]) {
    await app.root.getByRole("button", { name: "Fit View" }).click();
    const fitted = await settled(app.root);
    const b = (await app.root.locator(".react-flow__pane").boundingBox())!;
    if (how === "slow pan") await pan(app.root, 12, 0, 12);
    else await app.page.mouse.dblclick(b.x + b.width / 2, b.y + 60);
    const chosen = await settled(app.root);
    expect.soft(chosen, `${how} moves the view`).not.toBe(fitted);
    await size(app.page, 1500, 860);
    expect.soft(await settled(app.root), `${how} is kept on resize`).toBe(chosen);
    await size(app.page, 1600, 900);
    await settled(app.root);
  }
});

test("a saved run on the canvas stays still when its steps are clicked or opened by keyboard", async ({ app }) => {
  await size(app.page, 1000, 700);
  await app.open(seed(long));
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await app.root.getByRole("button", { name: "Open report" }).click();
  await app.root.getByRole("button", { name: "Show in the flow" }).first().click();
  await expect(app.root.getByText(/^Viewing the run of/)).toBeVisible();
  const before = await settled(app.root);
  const id = await cutStep(app.root, long);
  await node(app.root, id).click({ position: { x: 6, y: 10 } });
  expect.soft(await settled(app.root), "after a click").toBe(before);
  await app.page.keyboard.press("Enter");
  expect.soft(await settled(app.root), "after Enter").toBe(before);
  await app.shot("saved-run");
});
