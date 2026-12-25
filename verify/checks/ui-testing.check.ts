// Testing section findings from the 0.3.10 UI review. Each test takes its picture before it asserts, so that
// `--base` gives a before and an after of the same screen.
import fs from "node:fs";
import type { Locator, Page } from "@playwright/test";
import type { Flow } from "../../src/lib/flows/types";
import { assertion, expect, suite, test, testCase, type Seed } from "../check";

const description = "Runs once for each row of the CSV, so {{name}} and {{city}} are filled from that row.";
const echo = {
  ...suite("echo", "Echo checks", [
    testCase("get", "Echo a GET", "{{baseUrl}}/get", [assertion("a1", "status", "", "eq", "200"), assertion("a2", "json", "$.args.name", "eq", "{{name}}")]),
    testCase("list", "List people", "{{baseUrl}}/people", [assertion("a3", "status", "", "eq", "200")]),
  ]),
  description,
  data: { name: "people.csv", text: "name,city\nAda,London\nAlan,Wilmslow\nGrace,Arlington\n" },
};
const seed: Seed = { section: "testing", suites: [echo], more: { "test-open-suite": "echo" } };

type Api = { on(call: string, reply: { json: unknown; delayMs?: number }): void };
const answers = (api: Api, delayMs = 0) => {
  api.on("GET /local/get", { json: { args: { name: "Ada" } } });
  api.on("GET /local/people", { json: [], delayMs });
};
const run = async (root: Locator) => {
  await root.getByRole("button", { name: "Run suite" }).click();
  await expect(root.getByRole("complementary", { name: "Last run" }).getByRole("button", { name: /Open report/ })).toBeVisible();
};

/** Which of the four points 11.5px out from the centre do not land on the control: a 24x24 target lands on all. */
const misses = (target: Locator) =>
  target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    return [[-11.5, -11.5], [11.5, -11.5], [-11.5, 11.5], [11.5, 11.5]].filter(([dx, dy]) => !el.contains(document.elementFromPoint(x + dx, y + dy))).length;
  });

/** True when all of the control's text shows. */
const whole = (field: Locator) => field.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight);

test("U14: the counts under a running suite's progress bar are spaced apart", async ({ app, api }) => {
  answers(api, 4000);
  await app.open(seed);
  await app.root.getByRole("button", { name: "Run suite" }).click();
  const stats = app.root.locator(".last-run .progress-stats > span");
  await expect(stats.first()).toContainText("failed");
  await app.shot("U14");
  const [first, second] = [await stats.nth(0).boundingBox(), await stats.nth(1).boundingBox()];
  expect(second!.x - (first!.x + first!.width)).toBeGreaterThanOrEqual(8);
  await app.root.getByRole("button", { name: "Stop" }).click();
});

test("U15: counts of cases times rows say case runs, on screen and in the exported report", async ({ app, api }, info) => {
  answers(api);
  await app.open(seed);
  await run(app.root);
  await app.shot("U15");
  const lastRun = app.root.getByRole("complementary", { name: "Last run" });
  await expect(lastRun).toContainText("of 6 case runs passed");
  const download = app.page.waitForEvent("download");
  await lastRun.getByRole("button", { name: "Export HTML" }).click();
  const file = info.outputPath("report.html");
  await (await download).saveAs(file);
  const html = fs.readFileSync(file, "utf8");
  for (const label of ["case runs ran", "case runs passed", "case runs failed", "6 of 6 case runs ran"]) expect(html).toContain(label);

  await app.root.getByRole("button", { name: /Run settings/ }).click();
  const sheet = app.page.getByRole("dialog");
  await expect(sheet).toContainText("6 case runs planned");
  await expect(sheet).toContainText("= 6 case runs");
  await sheet.getByRole("button", { name: "Close" }).click();

  await lastRun.getByRole("button", { name: "Open report" }).click();
  await expect(app.root.locator(".stat-cards")).toContainText("case runs ran");
});

test("R04-U19: the property path and the suite description show in full at 1280", async ({ app, api }) => {
  answers(api);
  await app.open(seed);
  await run(app.root);
  await app.shot("R04-U19");
  const property = app.root.getByRole("textbox", { name: "Property" });
  await expect(property).toHaveValue("$.args.name");
  expect(await whole(property)).toBe(true);
  await expect(property).toHaveAttribute("title", "$.args.name");
  const field = app.root.getByRole("textbox", { name: "Suite description" });
  await expect(field).toHaveValue(description);
  expect(await whole(field)).toBe(true);
  // It stays one line of stored text.
  await field.press("Control+End");
  await field.press("Enter");
  await field.pressSequentially("!");
  await expect.poll(async () => (await app.stored<{ description: string }[]>("test-suites"))[0].description).toBe(`${description}!`);
});

test("R21: a run in the list says what its counts are", async ({ app, api }) => {
  answers(api);
  await app.open(seed);
  await run(app.root);
  const row = app.root.getByRole("navigation", { name: "Suites and test runs" }).locator(".run-row");
  await app.shot("R21");
  await expect(row).toContainText("4 passed");
  await expect(row).toContainText("2 failed");
  await expect(row.locator("svg")).toHaveCount(2);
});

for (const theme of ["dark", "light"] as const) {
  test(`R26-R24-U37: with a suite there, the empty screen says to select one (${theme})`, async ({ app }) => {
    await app.open({ section: "testing", suites: [echo], theme });
    await app.shot(`R26-R24-U37-${theme}`);
    const heading = app.root.getByRole("heading", { name: "Select a suite" });
    await expect(heading).toBeVisible();
    await expect(app.root.locator("main").getByRole("button", { name: "New suite" })).toHaveClass("secondary");
    const box = (await heading.boundingBox())!;
    // Centred between the list's right edge and the window's.
    const nav = (await app.root.getByRole("navigation", { name: "Suites and test runs" }).boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - (nav.x + nav.width + 1280) / 2)).toBeLessThan(2);
  });

  test(`R25-U21: Create a test suite is not the colour of sending (${theme})`, async ({ app }) => {
    await app.open({ section: "testing", theme });
    await app.shot(`R25-U21-${theme}`);
    const create = app.root.getByRole("button", { name: "Create a test suite" });
    await expect(create).toHaveClass("secondary");
    await create.click();
    await expect(app.root.getByRole("textbox", { name: "Suite name" })).toBeVisible();
  });
}

test("R01-U03: at 900x600 an assertion row shows after a run", async ({ app, api }) => {
  answers(api);
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open({ ...seed, theme: "light" });
  await run(app.root);
  // The same scroll on both versions: here it takes the suite header with it.
  await app.root.getByRole("main", { name: "Suite" }).hover();
  await app.page.mouse.wheel(0, 260);
  await expect(app.root.getByRole("textbox", { name: "Suite name" })).not.toBeInViewport({ timeout: 2000 }).catch(() => {});
  await app.shot("R01-U03");
  const lastRun = app.root.getByRole("complementary", { name: "Last run" });
  expect((await lastRun.boundingBox())!.height).toBeLessThanOrEqual(48);
  await expect(lastRun).toContainText("4of 6 case runs passed");
  await expect(lastRun.getByRole("button", { name: "Open report" })).toBeInViewport({ ratio: 1 });
  await expect(app.root.getByRole("textbox", { name: "Suite name" })).not.toBeInViewport();
  for (const row of await app.root.locator(".assertion-table tbody tr").all()) await expect(row).toBeInViewport({ ratio: 1 });
});

const flow: Flow = {
  id: "echo-flow",
  name: "Echo flow",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "get", type: "run-request", position: { x: 340, y: 160 }, requestId: "get-person", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true, assertions: [assertion("f1", "status", "", "eq", "200")] },
  ],
  edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "get" }],
};

test("R23-U20: a flow step's checks speak of the step, a case's of the case", async ({ app }) => {
  await app.open({ ...seed, section: "flows", flows: [flow], more: { ...seed.more, "flow-open": "echo-flow" } });
  await app.root.locator(".react-flow__node").filter({ hasText: "Get person" }).click();
  const note = app.root.getByText(/Each enabled row must pass/);
  await note.scrollIntoViewIfNeeded();
  await app.shot("R23-U20");
  await expect(note).toContainText("for the step to pass");
  await app.section("Testing");
  await expect(app.root.getByText(/Each enabled row must pass/)).toContainText("for the case to pass");
});

const reaches = async (page: Page, targets: Locator[]) => {
  for (const target of targets) {
    await expect(target).toBeVisible();
    expect(await misses(target), `${await target.getAttribute("aria-label")} ${await target.textContent()} at ${page.viewportSize()!.width}px`).toBe(0);
  }
};

test("R08-U33: the list's actions and Remove assertion are 24px targets that do not overlap", async ({ app }) => {
  await app.open(seed);
  const nav = app.root.getByRole("navigation", { name: "Suites and test runs" });
  await reaches(app.page, [
    nav.getByRole("button", { name: "New", exact: true }),
    nav.getByRole("button", { name: "Import" }),
    nav.getByRole("button", { name: "Export" }),
    nav.getByRole("button", { name: "Hide the list" }),
    ...(await app.root.getByRole("button", { name: "Remove assertion" }).all()),
  ]);
  await app.page.setViewportSize({ width: 800, height: 700 });
  const compact = app.root.locator(".runbook-nav-compact");
  await reaches(app.page, [compact.getByRole("button", { name: "New" }), compact.getByRole("button", { name: "Import" })]);
});
