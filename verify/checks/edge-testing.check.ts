// The Testing section in cases the UI review did not name: other sizes, long and very full data, and changes mid-run.
import type { Locator, Page } from "@playwright/test";
import { assertion, expect, suite, test, testCase, type Seed } from "../check";

const LONG = "A very long name that a person really could give to something they run every night on every environment";
const csv = (rows: number) => ({ name: "people.csv", text: `name,city\n${Array.from({ length: rows }, (_, i) => `Person ${i},City ${i}`).join("\n")}\n` });
const cases = (n: number, name = (i: number) => `Case ${i}`) =>
  Array.from({ length: n }, (_, i) => testCase(`c${i}`, name(i), "{{baseUrl}}/people", [assertion(`s${i}`, "status", "", "eq", "200"), assertion(`j${i}`, "json", "$.args.name", "eq", "{{name}}")]));
const echo = { ...suite("echo", "Echo checks", cases(2)), description: "Runs once for each row of the CSV, so {{name}} and {{city}} are filled from that row.", data: csv(3) };
const seed: Seed = { section: "testing", suites: [echo], more: { "test-open-suite": "echo" } };
const size = (page: Page, width: number, height: number) => page.setViewportSize({ width, height });
const lastRun = (root: Locator) => root.locator("aside.last-run");
const run = async (root: Locator) => {
  await root.getByRole("button", { name: "Run suite" }).click();
  await expect(root.getByRole("complementary", { name: "Last run" }).getByRole("button", { name: /Open report/ })).toBeVisible();
};

test("after a run, every window size can show a whole assertion row and open the report", async ({ app, api }) => {
  api.on("GET /local/people", { json: { args: { name: "Person 0" } } });
  await app.open(seed);
  await run(app.root);
  for (const [w, h] of [[900, 600], [1000, 700], [1100, 650], [1280, 700], [1280, 850], [1920, 1080]]) {
    await size(app.page, w, h);
    await app.page.waitForTimeout(200);
    await app.shot(`after-run-${w}x${h}`);
    const row = app.root.locator(".assertion-table tbody tr").first();
    await row.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await expect.soft(row, `a row at ${w}x${h}`).toBeInViewport({ ratio: 1 });
    await expect.soft(lastRun(app.root).getByRole("button", { name: "Open report" }), `Open report at ${w}x${h}`).toBeInViewport({ ratio: 1 });
    const name = app.root.getByRole("textbox", { name: "Suite name" });
    await name.evaluate((e) => e.scrollIntoView({ block: "end" }));
    await expect.soft(app.root.getByRole("button", { name: "Run suite" }), `Run suite at ${w}x${h}`).toBeInViewport({ ratio: 1 });
  }
});

test("a window made small in the middle of a run still shows the run and can stop it", async ({ app, api }) => {
  api.on("GET /local/people", { json: { args: { name: "Person 0" } }, delayMs: 700 });
  await size(app.page, 1280, 850);
  await app.open({ ...seed, suites: [{ ...echo, data: csv(12) }] });
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(app.root.getByRole("button", { name: "Stop" })).toBeVisible();
  await expect(lastRun(app.root)).toContainText(/of [1-9]\d* case runs? done/);
  await size(app.page, 900, 600);
  await app.page.waitForTimeout(300);
  await app.shot("running-900");
  expect.soft((await lastRun(app.root).boundingBox())!.height, "one line").toBeLessThanOrEqual(48);
  await expect.soft(lastRun(app.root)).toContainText("24 planned");
  await expect.soft(app.root.getByRole("button", { name: "Stop" })).toBeInViewport({ ratio: 1 });
  await app.page.locator('footer .sb-tab[aria-label^="Flows"]').click();
  await size(app.page, 1000, 700);
  await app.page.locator('footer .sb-tab[aria-label^="Testing"]').click();
  await app.root.getByRole("button", { name: "Stop" }).click();
  await expect(lastRun(app.root)).toContainText("Stopped before the end.");
  await app.shot("stopped-1000");
  await expect.soft(lastRun(app.root).getByRole("button", { name: "Open report" })).toBeInViewport({ ratio: 1 });
});

test("a long description grows, shows where the person types, and stays one line of text", async ({ app }) => {
  const words = Array.from({ length: 160 }, (_, i) => `word${i}`).join(" ");
  await size(app.page, 900, 600);
  await app.open({ ...seed, suites: [{ ...echo, name: LONG, description: words }] });
  const field = app.root.getByRole("textbox", { name: "Suite description" });
  await field.focus();
  await field.press("Control+End");
  await field.pressSequentially(" the end");
  await app.page.waitForTimeout(200);
  await app.shot("long-description");
  const caret = await field.evaluate((el) => {
    const t = el as HTMLTextAreaElement;
    const box = t.parentElement!.getBoundingClientRect();
    const own = t.getBoundingClientRect();
    return { atEnd: t.selectionStart === t.value.length, lastLine: own.bottom - 4, top: box.top, bottom: box.bottom };
  });
  expect.soft(caret.atEnd).toBe(true);
  expect.soft(caret.lastLine, "the last line is inside the box").toBeLessThanOrEqual(caret.bottom + 1);
  await app.page.keyboard.insertText("one\ntwo");
  await expect.poll(async () => (await app.stored<{ description: string }[]>("test-suites"))[0].description).toContain("the endone two");
  await field.fill("");
  await expect(field).toHaveAttribute("placeholder", "Add a description");
  await app.shot("no-description");
  expect.soft((await field.boundingBox())!.height, "an empty description is one line").toBeLessThanOrEqual(30);
  await field.press("Tab");
  await expect.poll(async () => (await app.stored<{ description: string }[]>("test-suites"))[0].description).toBe("");
});

test("very full data: 40 suites, 30 cases, 40 rows and long names", async ({ app, api }) => {
  api.on("GET /local/people", { json: { args: { name: "Person 0" } } });
  const plain = suite("echo", LONG, cases(30, (i) => `${i} ${LONG}`));
  const big = { ...plain, description: LONG, data: csv(40), options: { ...plain.options, mode: "parallel-iterations" as const, concurrency: 10 } };
  await size(app.page, 900, 600);
  await app.open({ ...seed, suites: [big, ...Array.from({ length: 40 }, (_, i) => suite(`s${i}`, `Suite ${i}`, []))] });
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(app.root.getByRole("complementary", { name: "Last run" }).getByRole("button", { name: "Open report" })).toBeVisible({ timeout: 20_000 });
  await app.shot("full-900");
  const row = app.root.locator(".run-row").first();
  await row.scrollIntoViewIfNeeded();
  await app.shot("full-900-run-list");
  expect.soft(await row.evaluate((e) => e.scrollWidth <= e.clientWidth), "the run row's counts fit").toBe(true);
  await expect(row).toContainText("30 passed");
  await expect(row).toContainText("1170 failed");
  for (const [w, h] of [[1000, 700], [1280, 850], [1920, 1080]]) {
    await size(app.page, w, h);
    await app.page.waitForTimeout(200);
    await app.shot(`full-${w}`);
    expect.soft(await app.root.evaluate((e) => e.scrollWidth <= e.clientWidth), `no sideways overflow at ${w}`).toBe(true);
    expect.soft(await lastRun(app.root).evaluate((e) => e.scrollWidth <= e.clientWidth), `Last run fits at ${w}`).toBe(true);
  }
});

test("the empty screens are centred at every size", async ({ app }) => {
  for (const suites of [[], [echo]]) {
    await app.open({ section: "testing", suites });
    for (const [w, h] of [[800, 600], [900, 600], [1000, 700], [1280, 850], [1920, 1080]]) {
      await size(app.page, w, h);
      await app.page.waitForTimeout(150);
      await app.shot(`empty-${suites.length}-${w}`);
      const main = (await app.root.locator("main").boundingBox())!;
      const text = (await app.root.locator("main > div").boundingBox())!;
      expect.soft(Math.abs(main.x + main.width - w), `the main area reaches the right edge at ${w}`).toBeLessThan(2);
      expect.soft(Math.abs(text.x + text.width / 2 - (main.x + main.width / 2)), `centred at ${w}`).toBeLessThan(2);
    }
  }
});

test("a deleted open suite, and one opened again, keep the layout", async ({ app, api }) => {
  api.on("GET /local/people", { json: { args: { name: "Person 0" } } });
  await app.open({ ...seed, suites: [echo, { ...suite("second", "Second suite", cases(1)) }] });
  await run(app.root);
  await app.root.getByRole("button", { name: "Suite actions" }).click();
  await app.page.getByRole("menuitem", { name: /Delete suite/ }).click();
  await expect(app.root.getByRole("heading", { name: "Select a suite" })).toBeVisible();
  await app.root.getByRole("navigation", { name: "Suites and test runs" }).getByRole("button", { name: /Second suite/ }).click();
  await expect(lastRun(app.root)).toBeVisible();
  const [aside, main] = [(await lastRun(app.root).boundingBox())!, (await app.root.locator("main").boundingBox())!];
  expect(aside.x, "Last run is back in its own column").toBeGreaterThanOrEqual(main.x + main.width - 1);
});

test("keyboard: the short window's header and rows can all be reached with Tab", async ({ app, api }) => {
  api.on("GET /local/people", { json: { args: { name: "Person 0" } } });
  await size(app.page, 900, 600);
  await app.open(seed);
  await run(app.root);
  await app.root.getByRole("textbox", { name: "Suite name" }).focus();
  const seen: string[] = [];
  for (let i = 0; i < 40; i++) {
    await app.page.keyboard.press("Tab");
    const at = await app.page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const b = el.getBoundingClientRect();
      const hit = document.elementFromPoint(b.left + Math.min(b.width / 2, 40), b.top + b.height / 2);
      const label = el.getAttribute("aria-label") ?? el.textContent!.trim().slice(0, 40);
      return { label, seen: !!hit && (el.contains(hit) || hit.contains(el)) };
    });
    seen.push(at.label);
    expect.soft(at.seen, `${at.label} is on screen when focused`).toBe(true);
    if (at.label === "Open report") break;
  }
  expect(seen).toContain("Open report");
});

test("hit areas in Testing do not take clicks from their neighbours", async ({ app }) => {
  await app.open(seed);
  for (const [w, h] of [[1280, 800], [900, 600], [800, 700]]) {
    await size(app.page, w, h);
    await app.page.waitForTimeout(150);
    const stolen = await app.root.evaluate((root) => {
      const controls = [...root.querySelectorAll<HTMLElement>("nav button, nav label.link-btn, .runbook-nav-compact *, .assertion-table input, .assertion-table select, .assertion-table button")].filter((e) => e.offsetParent !== null);
      return controls.flatMap((el) => {
        const b = el.getBoundingClientRect();
        const points = [[b.left + 1, b.top + b.height / 2], [b.right - 1, b.top + b.height / 2], [b.left + b.width / 2, b.top + 1], [b.left + b.width / 2, b.bottom - 1]];
        return points.flatMap(([x, y]) => {
          const hit = document.elementFromPoint(x, y)?.closest("button, input, select, label");
          return hit && root.contains(hit) && hit !== el && !el.contains(hit) && !hit.contains(el) ? [`${el.getAttribute("aria-label") ?? el.textContent} is under ${hit.getAttribute("aria-label") ?? hit.textContent}`] : [];
        });
      });
    });
    expect.soft(stolen, `at ${w}`).toEqual([]);
  }
});
