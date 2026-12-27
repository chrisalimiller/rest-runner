// The app-wide polish of the 0.3.10 UI review in places the other checks do not reach: other clocks, midnight,
// the flow canvas from the keyboard, a sticky note's Undo, and a drop in the middle of a suite description.
import fs from "node:fs";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { assertion, expect, request, suite, test, testCase, type App, type Seed } from "../check";

const start: FlowNode = { id: "start", type: "start", position: { x: 80, y: 160 } };
const openFlow = (nodes: FlowNode[], edges: Flow["edges"] = []): Seed => ({ section: "flows", flows: [{ id: "one", name: "One", description: "", nodes, edges } satisfies Flow], more: { "flow-open": "one" } });

// ---- U28: clocks ----

const daily = (id: string, y: number, time: string): FlowNode => ({ id, type: "schedule", position: { x: 80, y }, schedule: { kind: "daily", time }, enabled: true });
const TIMES = ["00:00", "12:00", "21:30", "9:05"];

for (const { locale, timezoneId, steps, next, full } of [
  { locale: "en-US", timezoneId: "America/New_York", steps: ["12:00 AM", "12:00 PM", "09:30 PM", "09:05 AM"], next: "tomorrow 12:00 AM", full: "Dec 24, 2026, 10:59 AM" },
  { locale: "en-IN", timezoneId: "Asia/Kolkata", steps: ["12:00 am", "12:00 pm", "09:30 pm", "09:05 am"], next: "tomorrow 12:00 am", full: "24 Dec 2026, 09:29 pm" },
  { locale: "de-DE", timezoneId: "Europe/Berlin", steps: ["00:00", "12:00", "21:30", "09:05"], next: "tomorrow 00:00", full: "24. Dez. 2026, 16:59" },
])
  test.describe(`${locale} in ${timezoneId}`, () => {
    test.use({ locale, timezoneId });
    test("times follow the system clock and saved schedules stay as they were", async ({ app }) => {
      await app.page.clock.install({ time: new Date("2026-12-25T16:59:40Z") });
      const history = [{ id: "h", method: "GET", url: "http://api.example.test/local/people", def: request("r", "{{baseUrl}}/people"), status: 200, durationMs: 5, sentAt: "2026-12-24T15:59:40Z" }];
      const seed = openFlow(TIMES.map((time, i) => daily(`s${i}`, 100 + i * 160, time)));
      await app.open({ ...seed, section: "requests", more: { ...seed.more, history } });
      await expect((await app.history()).locator(".quick-open-detail")).toContainText("Yesterday");
      await app.page.keyboard.press("Escape");
      await app.goTo("Runs");
      await expect(app.root.locator(".runs-day-heading")).toHaveText("Yesterday");
      await expect(app.root.locator(".runs-when-cell")).toHaveAttribute("title", full);

      await app.section("Flows");
      await expect(app.root.locator(".flow-node-label")).toHaveText(steps.map((time) => `Daily at ${time}`));
      await expect(app.root.locator(".schedule-chip")).toContainText(next);
      const saved = await app.stored<{ nodes: { schedule: { time: string } }[] }[]>("flows");
      expect(saved[0].nodes.map((n) => n.schedule.time)).toEqual(TIMES);
    });
  });

// ---- the flow canvas from the keyboard ----

const row: FlowNode[] = [start, ...Array.from({ length: 8 }, (_, i): FlowNode => ({ id: `w${i}`, type: "wait", position: { x: 340 + i * 260, y: 160 }, ms: 1 }))];
const wired = openFlow(row, row.slice(1).map((n, i) => ({ id: `e${i}`, source: row[i].id, sourceHandle: "next", target: n.id })));
const step = (app: App, id: string) => app.root.locator(`.react-flow__node[data-id="${id}"]`);
const settings = (app: App) => app.root.getByRole("complementary", { name: "Step settings" });
/** Where the canvas is, once it has stopped moving. */
const view = async (app: App) => {
  await app.page.waitForTimeout(400);
  return app.root.locator(".react-flow__viewport").evaluate((e) => (e as HTMLElement).style.transform);
};
const panAway = async (app: App) => {
  const pane = (await app.root.locator(".react-flow__pane").boundingBox())!;
  const [x, y] = [pane.x + pane.width / 2, pane.y + pane.height - 60];
  for (let i = 0; i < 2; i++) {
    await app.page.mouse.move(x, y);
    await app.page.mouse.down();
    await app.page.mouse.move(x - 300, y, { steps: 6 });
    await app.page.mouse.up();
  }
};

for (const [how, close] of [
  ["Escape", (app: App) => app.page.keyboard.press("Escape")],
  ["Enter on Close", (app: App) => settings(app).getByRole("button", { name: "Close settings" }).press("Enter")],
] as const)
  test(`closing the settings with ${how} leaves the canvas where it was, also after a Tab in them`, async ({ app }) => {
    await app.open(wired);
    await view(app);
    await step(app, "start").click({ position: { x: 8, y: 8 } });
    await settings(app).getByRole("textbox").first().click();
    await app.page.keyboard.press("Tab");
    await panAway(app);
    const chosen = await view(app);
    await close(app);
    await expect(settings(app)).toBeHidden();
    expect(await view(app)).toBe(chosen);
    await expect(step(app, "start")).toBeFocused();
  });

test("Shift+Tab to a step out of view brings it in, and Enter opens it", async ({ app }) => {
  await app.open(wired);
  await view(app);
  await panAway(app);
  await step(app, "w1").evaluate((e) => (e as HTMLElement).focus({ preventScroll: true }));
  await expect(step(app, "start")).not.toBeInViewport();
  for (let i = 0; i < 6 && !(await step(app, "start").evaluate((e) => e === document.activeElement)); i++) await app.page.keyboard.press("Shift+Tab");
  await expect(step(app, "start")).toBeInViewport({ ratio: 0.5 });
  await app.page.keyboard.press("Enter");
  await expect(settings(app)).toBeVisible();
});

// ---- text fields keep their own Undo ----

test("Undo in a sticky note takes back typing in the middle, and Redo brings it back", async ({ app }) => {
  await app.open(openFlow([start, { id: "note", type: "note", position: { x: 340, y: 160 }, text: "First last", width: 200, height: 120 }]));
  const note = app.root.getByRole("textbox", { name: "Sticky note" });
  await note.click();
  await note.evaluate((e) => (e as HTMLTextAreaElement).setSelectionRange(5, 5));
  await app.page.keyboard.type("abc", { delay: 40 });
  await expect(note).toHaveValue("Firstabc last");
  await app.page.keyboard.press("Control+z");
  await expect(note).not.toHaveValue("Firstabc last");
  await app.page.keyboard.press("Control+y");
  await expect(note).toHaveValue("Firstabc last");
});

/** Drags `text` from another place on the page into the suite description, `across` (0 to 1) of its width. */
async function dropText(app: App, text: string, across: number) {
  const { page, root } = app;
  const field = root.getByRole("textbox", { name: "Suite description" });
  await page.evaluate((content) => {
    const from = document.body.appendChild(Object.assign(document.createElement("pre"), { id: "drag-from", textContent: content }));
    from.style.cssText = "position:fixed;left:8px;bottom:60px;margin:0;z-index:99999;background:#fff;color:#000;font:16px monospace;user-select:text";
    getSelection()!.selectAllChildren(from);
  }, text);
  const from = (await page.locator("#drag-from").boundingBox())!;
  const to = (await field.boundingBox())!;
  await page.mouse.move(from.x + 4, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y - 20, { steps: 4 });
  await page.mouse.move(to.x + to.width * across, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.evaluate(() => document.getElementById("drag-from")!.remove());
  return field;
}

test("lines dropped in the middle of a suite description go in there, and Undo takes them out", async ({ app }) => {
  await app.open({ section: "testing", suites: [{ ...suite("first", "First suite", []), description: "Runs once for each row." }], more: { "test-open-suite": "first" } });
  const field = await dropText(app, "X\r\nY", 0.1);
  await expect(field).toHaveValue(/^Runs.*X Y.*row\.$/);
  await app.page.keyboard.press("Control+z");
  await expect(field).toHaveValue("Runs once for each row.");
});

// ---- found in the review of the shell and dialogs pull request ----

test("dropping lines into a suite description works where document.caretPositionFromPoint is missing", async ({ app }) => {
  // Safari, and so the macOS app's web view, has it only from 26.2.
  await app.page.addInitScript(() => {
    delete (Document.prototype as { caretPositionFromPoint?: unknown }).caretPositionFromPoint;
  });
  await app.open({ section: "testing", suites: [{ ...suite("first", "First suite", []), description: "Runs once for each row." }], more: { "test-open-suite": "first" } });
  const field = await dropText(app, " Twice\nor more.", 0.98);
  await app.shot("drop-older-webkit");
  await expect(field).toHaveValue("Runs once for each row. Twice or more.");
});

const nightly: Flow = {
  id: "nightly",
  name: "Nightly",
  description: "",
  nodes: [
    { id: "daily", type: "schedule", position: { x: 80, y: 160 }, schedule: { kind: "daily", time: "21:30" }, enabled: true, environmentId: "local" },
    { id: "suite", type: "run-suite", position: { x: 340, y: 160 }, suiteId: "smoke", retry: { times: 0, delayMs: 0 } },
  ],
  edges: [{ id: "e", source: "daily", sourceHandle: "next", target: "suite" }],
};

test("the reports of a scheduled flow keep the schedule's time as it was saved", async ({ app, api }, info) => {
  api.on("GET /local/people", { json: [{ name: "Ada" }] });
  await app.page.clock.install({ time: new Date("2026-12-25T21:29:50Z") });
  await app.open({ section: "flows", flows: [nightly], suites: [suite("smoke", "Smoke checks", [testCase("one", "List people", "{{baseUrl}}/people", [assertion("a", "status", "", "eq", "200")])])], more: { "flow-open": "nightly" } });
  await expect(app.root.locator(".schedule-chip")).toContainText("Daily at");
  const report = app.root.getByRole("button", { name: /Open report/ }).first();
  await expect(async () => {
    await app.page.clock.runFor(5_000);
    await expect(report).toBeVisible({ timeout: 500 });
  }).toPass();
  await report.click();
  await app.shot("scheduled-report");
  for (const kind of ["CSV", "HTML"]) {
    const download = app.page.waitForEvent("download");
    await app.root.getByRole("button", { name: `Export ${kind} report` }).click();
    const file = info.outputPath(`report.${kind.toLowerCase()}`);
    await (await download).saveAs(file);
    const text = fs.readFileSync(file, "utf8");
    expect.soft(new Set(text.match(/Daily at \d\d:\d\d(?: [AP]M)?/g)), kind).toEqual(new Set(["Daily at 21:30"]));
  }
});

for (const [who, label, shown] of [
  ["a schedule without a name", undefined, "Daily at 09:30 PM"],
  ["a name the user typed, though it looks like a schedule", "Daily at 21:30", "Daily at 21:30"],
] as const)
  test(`the run panel and report show ${who} as "${shown}"`, async ({ app }) => {
    await app.page.clock.install({ time: new Date("2026-12-25T21:29:50Z") });
    const [schedule] = nightly.nodes;
    await app.open(openFlow([{ ...schedule, label }]));
    const panel = app.root.getByRole("complementary", { name: "Flow run" });
    const report = panel.getByRole("button", { name: "Open report" });
    await expect(async () => {
      await app.page.clock.runFor(5_000);
      await expect(report).toBeVisible({ timeout: 500 });
    }).toPass();
    const inPanel = panel.locator(".flow-step-name");
    await expect(inPanel).toHaveText(shown);
    await inPanel.click();
    await expect(panel.locator(".flow-step-body p")).toHaveText("Started by its schedule: Daily at 09:30 PM.");
    await report.click();
    await expect(app.root.locator(".flow-report-detail h3")).toHaveText(shown);
    await expect(app.root.locator(".flow-report-steps td.col-step")).toContainText(shown);
    await expect(app.root.locator(".flow-report-notes li")).toHaveText("Started by its schedule: Daily at 09:30 PM.");
  });

test("a zoomed out schedule step shows AM or PM at 900x600", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  // Wide enough that the whole flow is shown zoomed out, with the steps compact.
  const wait = (id: string, x: number): FlowNode => ({ id, type: "wait", position: { x, y: 160 }, ms: 1 });
  await app.open(openFlow([start, wait("a", 340), wait("b", 600), daily("daily", 340, "21:30")]));
  const name = app.root.locator(".flow-node.compact.type-schedule .flow-node-compact-label > span");
  await expect(name).toBeVisible();
  await view(app);
  await app.shot("compact-schedule-900");
  await expect(name).toHaveText("Daily at 09:30 PM");
  expect(await name.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});

test("the clock on a flow's schedule chip is as wide as it is high", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open({ section: "flows", flows: [nightly], more: { "flow-open": "nightly" } });
  await expect(app.root.locator(".schedule-chip")).toContainText("Daily at");
  await app.shot("schedule-chip-900");
  const icon = app.root.locator(".schedule-chip svg").first();
  await expect(icon).toBeVisible();
  const { width, height } = (await icon.boundingBox())!;
  expect(width).toBeCloseTo(height, 0);
});

test("typing in the middle of a sticky note stays there however fast the keys come", async ({ app }) => {
  // Two keys within about 12 ms are enough, or 60 ms apart in a flow of 80 steps on a slow computer.
  const note: Flow["nodes"][number] = { id: "note", type: "note", position: { x: 340, y: 160 }, text: "First last", width: 200, height: 120 };
  await app.open({ section: "flows", flows: [{ ...nightly, nodes: [note], edges: [] }], more: { "flow-open": "nightly" } });
  const box = app.root.getByRole("textbox", { name: "Sticky note" });
  await box.click();
  await box.evaluate((e) => (e as HTMLTextAreaElement).setSelectionRange(5, 5));
  await app.page.keyboard.type(" the quick brown fox");
  await expect(box).toHaveValue("First the quick brown fox last");
  // Undo and Redo of the flow change the note from outside, to texts it has held before.
  await box.evaluate((e) => (e as HTMLTextAreaElement).blur());
  await app.page.keyboard.press("Control+z");
  await expect(box).toHaveValue("First last");
  await app.page.keyboard.press("Control+y");
  await expect(box).toHaveValue("First the quick brown fox last");
});
