// Problems found in the third review of the Testing and Flows fixes for the 0.3.10 UI review. Each test fails until its problem is fixed.
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { expect, suite, test, type Seed } from "../check";

const TEXT = "Runs once for each row of the CSV.";

test("Undo takes back a drop of several lines, and Redo brings it back once", async ({ app }) => {
  await app.open({ section: "testing", suites: [{ ...suite("first", "First suite", []), description: TEXT }], more: { "test-open-suite": "first" } });
  const field = app.root.getByRole("textbox", { name: "Suite description" });
  await app.page.evaluate(() => {
    const from = document.body.appendChild(Object.assign(document.createElement("pre"), { id: "drag-from", textContent: " Twice\nor more." }));
    from.style.cssText = "position:fixed;left:8px;bottom:60px;margin:0;z-index:99999;background:#fff;color:#000;font:16px monospace;user-select:text";
    getSelection()!.selectAllChildren(from);
  });
  const from = (await app.page.locator("#drag-from").boundingBox())!;
  const to = (await field.boundingBox())!;
  await app.page.mouse.move(from.x + 8, from.y + 8);
  await app.page.mouse.down();
  await app.page.mouse.move(from.x + 40, from.y - 20, { steps: 4 });
  await app.page.mouse.move(to.x + to.width - 6, to.y + to.height / 2, { steps: 8 });
  await app.page.mouse.up();
  await app.page.evaluate(() => document.getElementById("drag-from")!.remove());
  await expect(field).toHaveValue(`${TEXT} Twice or more.`);
  await app.page.keyboard.press("Control+z");
  await app.page.waitForTimeout(200);
  expect.soft(await field.inputValue(), "after Undo").toBe(TEXT);
  await app.page.keyboard.press("Control+y");
  await app.page.waitForTimeout(200);
  await app.shot("drop-undo-redo");
  expect.soft(await field.inputValue(), "after Redo").toBe(`${TEXT} Twice or more.`);
  expect((await app.stored<{ description: string }[]>("test-suites"))[0].description, "saved").toBe(`${TEXT} Twice or more.`);
});

const flow = (nodes: FlowNode[]): Seed => {
  const edges = nodes.slice(1).filter((n) => n.type !== "note").map((n, i) => ({ id: `wire-${i}`, source: nodes[i].id, sourceHandle: "next" as const, target: n.id }));
  return { section: "flows", flows: [{ id: "one", name: "One", description: "", nodes, edges } satisfies Flow], more: { "flow-open": "one" } };
};
const start: FlowNode = { id: "start", type: "start", position: { x: 80, y: 160 } };

const long: FlowNode[] = [start, ...["a", "b", "c", "d", "e", "f", "g", "h"].map((id, i): FlowNode => ({ id, type: "wait", position: { x: 340 + i * 260, y: 160 }, ms: 1 }))];

// Also at da99151: React Flow takes a click that slips for a drag, and one of a single pixel for nothing at all.
for (const slip of [1, 2]) {
  test(`a click on a cut-off step that slips by ${slip} px still opens it and brings it in`, async ({ app }) => {
    await app.page.setViewportSize({ width: 900, height: 600 });
    await app.open(flow(long));
    await app.page.waitForTimeout(450);
    const step = app.root.locator('.react-flow__node[data-id="a"]');
    const edge = await app.root.locator(".flow-canvas").evaluate((e) => e.getBoundingClientRect().right);
    const b = (await step.boundingBox())!;
    expect(b.x + b.width, "the step is cut by the right edge").toBeGreaterThan(edge);
    await app.page.mouse.move(b.x + 8, b.y + 12);
    await app.page.mouse.down();
    await app.page.mouse.move(b.x + 8 + slip, b.y + 12);
    await app.page.mouse.up();
    await app.page.waitForTimeout(450);
    await app.shot(`slip-${slip}px`);
    await expect.soft(app.root.getByRole("complementary", { name: "Step settings" })).toBeVisible({ timeout: 1000 });
    const after = (await step.boundingBox())!;
    expect(after.x + after.width).toBeLessThanOrEqual(edge);
  });
}

// Also at da99151, before these fixes: closing gives the step its focus back, and React Flow centres a step focused out of view.
for (const how of ["Escape", "selecting a wire by keyboard"]) {
  test(`closing a step's settings by ${how} after panning away leaves the view`, async ({ app }) => {
    await app.open(flow(long));
    const settings = app.root.getByRole("complementary", { name: "Step settings" });
    const view = async () => {
      await app.page.waitForTimeout(450);
      return app.root.locator(".react-flow__viewport").evaluate((e) => (e as HTMLElement).style.transform);
    };
    await view();
    await app.root.locator('.react-flow__node[data-id="start"]').click({ position: { x: 8, y: 8 } });
    await expect(settings).toBeVisible();
    const b = (await app.root.locator(".react-flow__pane").boundingBox())!;
    for (let i = 0; i < 2; i++) {
      await app.page.mouse.move(b.x + b.width / 2, b.y + b.height - 60);
      await app.page.mouse.down();
      await app.page.mouse.move(b.x + b.width / 2 - 300, b.y + b.height - 60, { steps: 6 });
      await app.page.mouse.up();
    }
    const chosen = await view();
    if (how === "Escape") await app.page.keyboard.press("Escape");
    else {
      await app.root.locator('.react-flow__edge[data-id="wire-3"]').evaluate((e) => (e as unknown as HTMLElement).focus());
      await app.page.keyboard.press("Enter");
    }
    await expect(settings).toBeHidden();
    const after = await view();
    await app.shot(`closed-by-${how.split(" ")[0]}`);
    expect(after).toBe(chosen);
  });
}

// Also at da99151: the note shows the old text for a moment after each key, which sends the caret to the end.
test("typing in the middle of a note stays in the middle", async ({ app }) => {
  await app.open(flow([start, { id: "note", type: "note", position: { x: 340, y: 160 }, text: "First last", width: 200, height: 120 }]));
  const box = app.root.locator(".flow-note-text");
  await box.click();
  await box.evaluate((e) => (e as HTMLTextAreaElement).setSelectionRange(5, 5));
  await app.page.keyboard.type("abc", { delay: 150 });
  await app.page.waitForTimeout(200);
  await app.shot("note-caret");
  await expect(box).toHaveValue("Firstabc last", { timeout: 1000 });
});

test("tabbing to a step that is out of view still brings it in", async ({ app }) => {
  await app.open(flow(long));
  await app.page.waitForTimeout(450);
  const last = app.root.locator('.react-flow__node[data-id="h"]');
  const inView = () =>
    last.evaluate((e) => {
      const node = e.getBoundingClientRect();
      const pane = e.closest(".flow-canvas")!.getBoundingClientRect();
      return node.right > pane.left && node.left < pane.right;
    });
  expect(await inView(), "out of view at first").toBe(false);
  await app.root.locator('.react-flow__node[data-id="start"]').focus();
  for (let i = 0; i < 30 && !(await last.evaluate((e) => e === document.activeElement)); i++) await app.page.keyboard.press("Tab");
  await app.page.waitForTimeout(450);
  expect(await inView()).toBe(true);
});

test("coming back to a flow after picking a problem does not open the step again", async ({ app }) => {
  const broken: Flow = { id: "one", name: "One", description: "", nodes: [start, { id: "call", type: "run-request", position: { x: 340, y: 160 }, requestId: "gone", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true }], edges: [] };
  const other: Flow = { id: "two", name: "Two", description: "", nodes: [start], edges: [] };
  await app.open({ section: "flows", flows: [broken, other], more: { "flow-open": "one" } });
  const settings = app.root.getByRole("complementary", { name: "Step settings" });
  await app.root.locator(".flow-problem").first().click();
  await expect(settings).toBeVisible();
  const open = async (name: string) => {
    await app.root.getByRole("navigation", { name: "Flows and flow runs" }).getByText(name, { exact: true }).first().click();
    await app.page.waitForTimeout(450);
  };
  await open("Two");
  await open("One");
  await app.shot("back-to-the-flow");
  await expect(settings).toBeHidden();
});
