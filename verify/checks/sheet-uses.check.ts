// A request that has rows and is used by a suite, a flow and a tool: the list of uses, the save bar and deleting it, beside its rows.
import type { SavedSuite } from "../../src/lib/testing/types";
import type { Flow } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { collections, expect, request, saved, suite, test, type Api, type App, type Seed } from "../check";
import { asCsvRuns } from "../runs";
import { addRows, at, count, csvFile, ended, grid, rows, sendRows } from "../sheet";

const CITIES = ["Leeds", "York", "Bath", "Hull", "Derby", "Truro", "Wells", "Ely", "Ripon", "Durham", "Exeter", "Lincoln"];
const people = csvFile(["name,city", ...CITIES.map((city, i) => `person${i + 1},${city}`)].join("\n"));
const id = "get-person";
const suites = [{ ...suite("checks", "People checks", []), cases: [{ id: "case", name: "Known person", enabled: true, request: { kind: "linked", requestId: id, overrides: {} }, preScript: "", postScript: "", assertions: [] }] }] as unknown as SavedSuite[];
const flow: Flow = {
  id: "flow", name: "Welcome people", description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "step", type: "run-request", position: { x: 340, y: 160 }, requestId: id, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
  ],
  edges: [{ id: "e", source: "start", sourceHandle: "next", target: "step" }],
};
const tool: Tool = {
  id: "tool", name: "Person lookup", description: "", inputs: [],
  calls: [{ id: "call", name: "Person", requestId: id, mappings: {}, write: false }],
  blocks: [], settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};
const items = [saved(request(id, "{{baseUrl}}/people/{{name}}?city={{city}}", { name: "Get person" })), saved(request("list-people", "{{baseUrl}}/people", { name: "List people" }))];
const seed: Seed = { collections: [{ ...collections[0], items }], suites: suites as unknown as Seed["suites"], flows: [flow], tools: [tool] };

const answers = (api: Api) => CITIES.forEach((city, i) => api.on(`GET /local/people/person${i + 1}`, { json: { id: i, city } }));
const uses = (app: App) => app.root.getByRole("region", { name: "Where this request is used" });
const toggle = (app: App) => uses(app).getByRole("button", { name: /^Where this request is used/ });
const usedBy = (app: App) => app.root.getByRole("button", { name: "Used by 1 suite, 1 flow, 1 tool" });
const toast = (app: App) => app.page.locator(".toast");
const url = (app: App) => app.root.getByRole("textbox", { name: "URL" });
const names = async (app: App) => (await rows(app).locator('[data-col="0"]').allInnerTexts()).map((t) => t.trim());

async function withRows(app: App) {
  await app.open(seed);
  await app.openItem("Get person");
  await addRows(app, people);
}
/** How many numbered rows are wholly between the header and the end of the grid. */
const rowsInView = (app: App) =>
  grid(app).evaluate((el) => {
    const box = el.getBoundingClientRect();
    const top = el.querySelector(".rs-head")!.getBoundingClientRect().bottom;
    const end = box.top + el.clientTop + el.clientHeight;
    return [...el.querySelectorAll(".rs-body .rs-row")].map((r) => r.getBoundingClientRect()).filter((r) => r.top >= top - 1 && r.bottom <= end + 1).length;
  });
/** The part of the pane that the list of uses takes. */
const share = (app: App) => uses(app).evaluate((el) => el.getBoundingClientRect().height / el.parentElement!.getBoundingClientRect().height);

for (const [width, height] of [[900, 600], [1280, 820]] as const)
  test(`under rows the list of uses is one line, and a third at most when it is opened, at ${width}x${height}`, async ({ app, api }) => {
    answers(api);
    await app.page.setViewportSize({ width, height });
    await withRows(app);
    await sendRows(app).click();
    await ended(app);
    await expect(toggle(app)).toHaveAttribute("aria-expanded", "false");
    await expect(uses(app)).toContainText("Used by 1 suite, 1 flow, 1 tool");
    expect(await rowsInView(app)).toBeGreaterThanOrEqual(5);
    // Also with something to save.
    await app.root.getByRole("button", { name: "Edit request" }).click();
    await url(app).fill("{{baseUrl}}/people/{{name}}?town={{city}}");
    await app.command("Add rows or a CSV");
    await expect(usedBy(app)).toBeVisible();
    await expect(toggle(app)).toHaveAttribute("aria-expanded", "false");
    expect(await rowsInView(app)).toBeGreaterThanOrEqual(5);

    await toggle(app).press("Enter");
    await expect(uses(app).getByRole("listitem")).toHaveCount(3);
    expect(await share(app)).toBeLessThanOrEqual(1 / 3 + 0.005);
    expect(await rowsInView(app)).toBeGreaterThanOrEqual(2);
    await expect(sendRows(app)).toBeInViewport({ ratio: 1 });
    expect(await app.page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight])).toEqual([0, 0]);
    // Another window size keeps the limit.
    await app.page.setViewportSize({ width, height: height + 120 });
    await expect.poll(() => share(app)).toBeLessThanOrEqual(1 / 3 + 0.005);
    await uses(app).getByRole("button", { name: /^Open Welcome people/ }).click();
    await expect(app.root.getByRole("tab", { name: /Welcome people/ })).toHaveAttribute("aria-selected", "true");
  });

test("a request with rows is put to use from the sheet", async ({ app }) => {
  await withRows(app);
  await app.root.getByRole("button", { name: /Use this request in/ }).click();
  await app.page.getByRole("dialog").getByRole("button", { name: /new suite/i }).click();
  await expect.poll(async () => (await app.stored<SavedSuite[]>("test-suites")).length).toBe(2);
  await toast(app).getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await app.stored<SavedSuite[]>("test-suites")).length).toBe(1);
});

test("a save over the sheet changes every use, and its Undo leaves the rows as they are", async ({ app, api }) => {
  await withRows(app);
  await app.root.getByRole("button", { name: "Edit request" }).click();
  await url(app).fill("{{baseUrl}}/persons/{{name}}");
  await app.command("Add rows or a CSV");
  await usedBy(app).press("Enter");
  await expect(app.page.getByRole("dialog", { name: /^Used by/ }).getByRole("button")).toHaveCount(3);
  await app.page.keyboard.press("Escape");
  await app.root.getByRole("button", { name: "Save", exact: false }).filter({ hasText: /^Save/ }).click();
  await expect(toast(app)).toContainText('Saved "Get person". Used by 1 suite, 1 flow, 1 tool.');
  const stored = async () => JSON.stringify(await app.stored("collections"));
  expect(await stored()).toContain("/persons/");

  // A cell is changed after the save. Undo of the save is not Undo of the cell.
  await (await at(app, 2, "name")).click();
  await app.page.keyboard.type("grace");
  await app.page.keyboard.press("Enter");
  await toast(app).getByRole("button", { name: "Undo" }).click();
  await expect.poll(stored).not.toContain("/persons/");
  await expect(app.page.locator(".rs-url")).toContainText("/people/");
  await expect(usedBy(app)).toHaveCount(0);
  expect((await names(app)).slice(0, 3)).toEqual(["person1", "grace", "person3"]);
  api.on("GET /local/people/grace", { json: {} });
  answers(api);
  await sendRows(app).click();
  await expect(count(app)).toHaveText("12 of 12 passed");
  expect(api.calls.filter((c) => c.includes("/persons/"))).toEqual([]);
  expect(api.calls.some((c) => c.includes("/people/grace"))).toBe(true);
  // The sheet's own Undo still knows only the cell.
  await app.page.locator(".rs-tools").getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await names(app))[1]).toBe("person2");
});

test("sending its own rows is no use of a request, and CSV runs of older versions stay listed", async ({ app, api }) => {
  answers(api);
  await withRows(app);
  await sendRows(app).click();
  await ended(app);
  await toggle(app).click();
  await expect(uses(app).getByRole("listitem")).toHaveCount(3);
  await asCsvRuns(app.page);
  await app.start();
  await toggle(app).click();
  await expect(uses(app).getByRole("listitem")).toHaveCount(4);
  const run = uses(app).getByRole("listitem").filter({ hasText: "people.csv" });
  await expect(run).toContainText("Run over 12 rows on Local. Passed today");
  await run.getByRole("button", { name: "Open run people.csv" }).click();
  await expect(app.page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /^Runs/ })).toHaveAttribute("aria-current", "page");
});

for (const open of [false, true])
  test(`deleting a request with rows and uses, ${open ? "open in a tab" : "closed"}: the question, Undo, and a restart`, async ({ app }) => {
    await withRows(app);
    await app.page.waitForTimeout(500);
    if (!open) {
      await app.openItem("List people");
      await app.root.getByRole("tablist", { name: "Open tabs" }).getByRole("tab", { name: /Get person/ }).click({ button: "middle" });
    }
    await app.showSidebar();
    await app.sidebar.getByRole("treeitem", { name: /Get person/ }).focus();
    await app.page.keyboard.press("Shift+F10");
    await app.page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    const question = app.page.getByRole("dialog", { name: "Delete used request" });
    await expect(question).toContainText("Used by 1 suite, 1 flow, 1 tool.");
    if (open) await expect(question).not.toContainText("12 rows");
    else await expect(question).toContainText("12 rows go with it.");
    await question.getByRole("button", { name: "Delete anyway" }).click();
    await expect(toast(app)).toContainText(open ? "Its open tab stays as unsaved request" : "12 rows go with it");
    if (open) {
      await expect.poll(() => names(app)).toHaveLength(12);
      await expect(uses(app)).toHaveCount(0);
    }
    await toast(app).getByRole("button", { name: "Undo" }).click();
    await app.openItem("Get person");
    await expect(uses(app)).toContainText("Used by 1 suite, 1 flow, 1 tool");
    await expect.poll(() => names(app)).toHaveLength(12);
    await app.page.waitForTimeout(500);
    await app.start();
    await app.openItem("Get person");
    await expect.poll(() => names(app)).toHaveLength(12);
  });

for (const theme of ["light", "dark"] as const)
  for (const [width, height] of [[1280, 820], [900, 600]] as const)
    test(`what it looks like, ${theme}, ${width}`, async ({ app, api }, info) => {
      answers(api);
      await app.page.setViewportSize({ width, height });
      await app.open({ ...seed, theme });
      await app.openItem("Get person");
      if (info.project.name === "before") {
        // Batch run, which hid the list of uses.
        await app.command("Run with CSV");
        await app.root.locator(".batch input[type=file]").setInputFiles(people);
        await app.root.getByRole("button", { name: /^Run \d+ requests?$/ }).click();
        await expect(app.root.locator(".batch-results tbody tr")).toHaveCount(12);
        await app.page.waitForTimeout(400);
        await app.shot(`sheet-uses-folded-${theme}-${width}`);
        await app.shot(`sheet-uses-open-${theme}-${width}`);
        await app.shot(`sheet-uses-save-${theme}-${width}`);
        return;
      }
      await addRows(app, people);
      await sendRows(app).click();
      await ended(app);
      await app.page.waitForTimeout(400);
      await app.shot(`sheet-uses-folded-${theme}-${width}`);
      await toggle(app).click();
      await expect(uses(app).getByRole("listitem")).toHaveCount(3);
      await app.page.waitForTimeout(400);
      await app.shot(`sheet-uses-open-${theme}-${width}`);
      await toggle(app).click();
      await app.root.getByRole("button", { name: "Edit request" }).click();
      await url(app).fill("{{baseUrl}}/people/{{name}}?town={{city}}");
      await app.command("Add rows or a CSV");
      await expect(usedBy(app)).toBeVisible();
      await app.page.waitForTimeout(400);
      await app.shot(`sheet-uses-save-${theme}-${width}`);
    });
