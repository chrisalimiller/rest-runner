// The case editor says where the request of a case comes from and what the case changes, and gives a change back.
import type { Collection } from "../../src/lib/collections";
import type { Flow } from "../../src/lib/flows/types";
import type { SavedCase, SavedSuite } from "../../src/lib/testing/types";
import type { RequestDef } from "../../src/lib/types";
import { expect, request, saved, suite, test, testCase, type App } from "../check";

const LONG = "Search people by team, region and start date, sorted by last name";
const header = (value: string) => [{ id: "h1", key: "X-Team", value, enabled: true }];
const echo = request("echo", "{{baseUrl}}/people", { name: "Echo a GET", headers: header("red") });
const search = request("search", "{{baseUrl}}/people/search", { name: LONG, method: "POST", headers: header("red"), bodyMode: "json", body: '{"team":"red"}' });
const notFound = request("echo-404", "{{baseUrl}}/people/404", { name: "Not found" });
const withExample = { ...saved(echo), examples: [{ id: "ex-404", name: "Not found", request: notFound, response: { status: 404, statusText: "", headers: [], body: "", truncated: false, savedAt: "" } }] };
const collections = [{ id: "people", name: "People", items: [withExample, { kind: "folder", id: "deep", name: "Reports for the regional offices", items: [saved(search)] }] }] as unknown as Collection[];

const linked = (id: string, name: string, requestId: string, overrides: object = {}) =>
  ({ ...testCase(id, name, "", []), request: { kind: "linked", requestId, overrides } }) as unknown as SavedCase;
const own = (id: string, name: string, def: RequestDef) => ({ ...testCase(id, name, "", []), request: { kind: "own", request: def } }) as unknown as SavedCase;
const cases = {
  two: linked("two", "Finds the blue team in every region that has an office", "search", { headers: header("blue"), body: { bodyMode: "json", body: '{"team":"blue"}' } }),
  same: linked("same", "Reads the people", "echo"),
  own: own("own", "Health", request("own-r", "{{baseUrl}}/health", { name: "Health" })),
  gone: linked("gone", "Lists the offices", "deleted-long-ago"),
};
const seed = (list: SavedCase[] = Object.values(cases)) => ({
  section: "testing" as const,
  collections,
  suites: [suite("smoke", "Smoke", list as never)],
  more: { "test-open-suite": "smoke", expanded: ["people", "deep"] },
});
async function start(app: App, open: string, list?: SavedCase[]) {
  await app.open(seed(list));
  const card = app.root.locator(".case-card.open");
  // The first case opens by itself.
  if ((await card.getByRole("textbox", { name: "Test case name" }).inputValue()) !== open) await app.root.getByRole("button", { name: new RegExp(`^${open}`) }).click();
  await expect(card.getByRole("textbox", { name: "Test case name" })).toHaveValue(open);
  return card;
}
const stored = async (app: App, id: string) => (await app.stored<SavedSuite[]>("test-suites")).flatMap((s) => s.cases).find((c) => c.id === id)?.request;
const toast = (app: App, text: string | RegExp) => app.page.locator(".toast").filter({ hasText: text });
const undo = (app: App, text: string | RegExp) => toast(app, text).getByRole("button", { name: "Undo" });
const line = (app: App) => app.root.locator(".case-card.open .case-source");
const text = async (app: App) => (await line(app).innerText()).replace(/\s+/g, " ").replace(" Reset all", "").trim();

async function removeInTree(app: App, name: string) {
  await app.section("Requests");
  // A narrow window keeps the collections behind a button.
  const row = app.root.locator(".tree-row").filter({ hasText: name }).first();
  if (!(await row.isVisible())) await app.page.locator(".sb-sidebar").click();
  await row.hover();
  await app.page.getByRole("button", { name: `Actions for ${name}`, exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Delete" }).click();
}

for (const theme of ["dark", "light"] as const)
  for (const [width, height] of [[1280, 800], [900, 600]] as const)
    test(`what it looks like, ${theme}, ${width}`, async ({ app }) => {
      const at = `${theme}-${width}`;
      await app.page.setViewportSize({ width, height });
      const open = async (c: SavedCase) => {
        await app.open({ ...seed([c, ...Object.values(cases).filter((x) => x !== c)]), theme });
        await expect(app.root.locator(".case-card.open")).toBeVisible();
      };
      for (const [name, c] of [["two-changes", cases.two], ["no-changes", cases.same], ["own-request", cases.own], ["missing-request", cases.gone]] as const) {
        await open(c);
        await app.shot(`${name}-${at}`);
      }
      await open(cases.two);
      await app.root.getByRole("button", { name: "Edit request" }).click();
      await expect(app.page.getByRole("dialog", { name: /^Edit request/ })).toBeVisible();
      await app.page.waitForTimeout(400);
      await app.shot(`edit-request-${at}`);
      await app.page.keyboard.press("Escape");
      await removeInTree(app, "Echo a GET");
      await expect(toast(app, "Deleted")).toBeVisible();
      await app.page.waitForTimeout(400);
      await app.shot(`delete-notice-${at}`);

      // Nothing in the line may be cut off or make the card scroll sideways, but a long name ends in an ellipsis.
      for (const c of [cases.two, cases.gone]) {
        await open(c);
        await expect(line(app)).toBeVisible();
        expect(await line(app).evaluate((el) => el.scrollWidth <= el.clientWidth && el.closest(".case-card")!.scrollWidth <= el.closest(".case-card")!.clientWidth)).toBe(true);
      }
    });

test("the line names the request and what the case changes, and the name opens it", async ({ app }) => {
  await start(app, cases.two.name);
  expect(await text(app)).toBe(`From ${LONG} Overrides: headers body`);
  await expect(app.page.getByText(/copied/i)).toHaveCount(0);
  await line(app).getByRole("button", { name: LONG }).click();
  await expect(app.root.getByRole("textbox", { name: "URL" })).toHaveValue("{{baseUrl}}/people/search");
  await expect(app.page.locator("footer").getByRole("button", { name: /^Requests/ })).toHaveAttribute("aria-current", /.+/);

  await start(app, cases.same.name);
  expect(await text(app)).toBe("From Echo a GET Same as the saved request");
  await start(app, cases.own.name);
  expect(await text(app)).toBe("This case has its own request. It does not follow a saved request.");
});

test("a change is marked where it is edited, in words too, and the mark goes with the change", async ({ app }) => {
  await start(app, cases.two.name);
  await app.root.getByRole("button", { name: "Edit request" }).click();
  const dialog = app.page.getByRole("dialog", { name: /^Edit request/ });
  await expect(dialog.getByRole("tab", { name: /changed in this case/ })).toHaveCount(2);
  await expect(dialog.getByRole("tab", { name: /^Headers.*changed in this case$/ })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: /^Body.*changed in this case$/ })).toBeVisible();
  const url = dialog.getByRole("textbox", { name: "URL" });
  await expect(dialog.getByText("URL changed")).toHaveCount(0);
  await url.fill("{{baseUrl}}/other");
  await expect(dialog.getByText("URL changed", { exact: true })).toBeVisible();
  await expect(url).toHaveAccessibleDescription(/URL changed/);
  await dialog.getByRole("combobox", { name: "Method" }).click();
  await app.page.getByRole("option", { name: "PUT" }).click();
  await expect(dialog.getByText("Method and URL changed", { exact: true })).toBeVisible();

  await dialog.getByRole("button", { name: "Reset URL" }).click();
  await expect(url).toHaveValue("{{baseUrl}}/people/search");
  await expect(dialog.getByText("Method changed", { exact: true })).toBeVisible();
  await dialog.getByRole("tab", { name: /^Headers/ }).click();
  await expect(dialog.locator("[data-row-value=h1]")).toHaveValue("blue");
  await dialog.getByRole("button", { name: "Reset headers" }).click();
  await expect(dialog.locator("[data-row-value=h1]")).toHaveValue("red");
  await expect(dialog.getByRole("tab", { name: /^Headers.*changed/ })).toHaveCount(0);
});

test("reset by keyboard goes from part to part, and Undo gives each one back", async ({ app }) => {
  const { page } = app;
  await start(app, cases.two.name);
  const whole = await stored(app, "two");
  const [headers, body] = ["Reset headers", "Reset body"].map((name) => line(app).getByRole("button", { name }));
  await line(app).getByRole("button", { name: LONG }).focus();
  await page.keyboard.press("Tab");
  await expect(headers).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(body).toBeFocused();
  expect(await text(app)).toBe(`From ${LONG} Overrides: body`);
  await expect(line(app).getByRole("button", { name: "Reset all" })).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(line(app).getByRole("button", { name: LONG })).toBeFocused();
  await expect.poll(() => stored(app, "two")).toEqual({ kind: "linked", requestId: "search", overrides: {} });
  await undo(app, "Reset headers").press("Enter");
  expect(await text(app)).toBe(`From ${LONG} Overrides: headers`);
  await undo(app, "Reset body").press("Enter");
  await expect.poll(() => stored(app, "two")).toEqual(whole);
});

test("reset all by mouse gives every part back at once, with one Undo", async ({ app }) => {
  await start(app, cases.two.name);
  const whole = await stored(app, "two");
  await line(app).getByRole("button", { name: "Reset all" }).click();
  expect(await text(app)).toBe(`From ${LONG} Same as the saved request`);
  await expect.poll(() => stored(app, "two")).toEqual({ kind: "linked", requestId: "search", overrides: {} });
  await undo(app, "Reset 2 changes").click();
  await expect.poll(() => stored(app, "two")).toEqual(whole);
});

test("a case whose request is missing says why, sends nothing, and follows the request that is chosen", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await start(app, cases.two.name);
  await expect(app.root.getByRole("button", { name: /^Lists the offices.*Request missing/ })).toBeVisible();
  const card = await start(app, cases.gone.name);
  await expect(line(app)).toContainText("The saved request of this case is missing, so the case fails without sending anything.");
  await expect(card.getByRole("button", { name: "Try case" })).toBeDisabled();
  await line(app).getByRole("button", { name: "Choose request…" }).press("Enter");
  const picker = app.page.getByRole("dialog", { name: "Choose a saved request" });
  await app.page.keyboard.type("echo a get");
  await picker.getByRole("radio").first().press("Space");
  await picker.getByRole("button", { name: "Use this request" }).press("Enter");
  expect(await text(app)).toBe("From Echo a GET Same as the saved request");
  await expect.poll(() => stored(app, "gone")).toEqual({ kind: "linked", requestId: "echo", overrides: {} });
  expect(api.calls).toEqual([]);
  await card.getByRole("button", { name: "Try case" }).click();
  await expect.poll(() => api.calls).toEqual(["GET /local/people"]);
});

test("Undo of a chosen request makes the case follow the missing one again, with what was changed since", async ({ app }) => {
  const card = await start(app, cases.gone.name);
  await line(app).getByRole("button", { name: "Choose request…" }).click();
  const picker = app.page.getByRole("dialog", { name: "Choose a saved request" });
  await picker.getByRole("radio").first().check();
  await picker.getByRole("button", { name: "Use this request" }).click();
  await expect(toast(app, '"Lists the offices" follows "Echo a GET" now')).toBeVisible();
  await card.getByRole("button", { name: "Edit request" }).click();
  await app.page.getByRole("dialog", { name: /^Edit request/ }).getByRole("textbox", { name: "URL" }).fill("{{baseUrl}}/offices");
  await undo(app, 'follows "Echo a GET"').click();
  await expect.poll(() => stored(app, "gone")).toEqual({ kind: "linked", requestId: "deleted-long-ago", overrides: { url: "{{baseUrl}}/offices" } });
});

for (const how of ["the menu", "the keyboard", "the mouse"])
  test(`the first case stays the open one when it moves with ${how}, and an edit goes to it`, async ({ app }) => {
    await app.open(seed([cases.same, cases.own]));
    const handle = app.root.getByRole("button", { name: /^Reorder case 1/ });
    if (how === "the menu") {
      await app.root.getByRole("button", { name: "Case actions" }).click();
      await app.page.getByRole("menuitem", { name: "Move down" }).click();
    } else if (how === "the keyboard") {
      await handle.focus();
      for (const key of ["Space", "ArrowDown", "Space"]) await app.page.keyboard.press(key);
    } else {
      const [from, to] = [(await handle.boundingBox())!, (await app.root.locator("[data-case-id=own]").boundingBox())!];
      await app.page.mouse.move(from.x + 5, from.y + 5);
      await app.page.mouse.down();
      await app.page.mouse.move(from.x + 5, to.y + to.height + 40, { steps: 8 });
      await app.page.mouse.up();
    }
    const names = async () => (await app.stored<SavedSuite[]>("test-suites"))[0].cases.map((c) => c.name);
    await expect.poll(names).toEqual(["Health", "Reads the people"]);
    await app.root.getByRole("textbox", { name: "Test case name" }).fill("Edited");
    await expect.poll(names).toEqual(["Health", "Edited"]);
  });

test("a copy of a case whose request is missing keeps what the case changes", async ({ app }) => {
  const changed = linked("gone", "Lists the offices", "deleted-long-ago", { url: "{{baseUrl}}/offices" });
  const card = await start(app, changed.name, [changed]);
  await expect(line(app)).toContainText("The case keeps its own URL.");
  await card.getByRole("button", { name: "Case actions" }).click();
  await app.page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect.poll(async () => (await app.stored<SavedSuite[]>("test-suites"))[0].cases.map((c) => c.request)).toEqual([changed.request, changed.request]);
});

test("a case from a saved request or an example follows it", async ({ app }) => {
  await start(app, cases.own.name, [cases.own]);
  await app.root.getByRole("button", { name: "+ From saved request" }).click();
  const picker = app.page.getByRole("dialog", { name: "Add saved requests" });
  await expect(picker.getByText(/copy/)).toHaveCount(0);
  await picker.locator("li").filter({ hasText: "Echo a GET" }).first().getByRole("checkbox").check();
  await picker.locator("li").filter({ hasText: "example:" }).getByRole("checkbox").check();
  await picker.getByRole("button", { name: "Add 2 cases" }).click();
  expect(await text(app)).toBe("From Echo a GET Same as the saved request");
  await expect.poll(async () => (await app.stored<SavedSuite[]>("test-suites"))[0].cases.slice(1).map((c) => c.request)).toEqual([
    { kind: "linked", requestId: "echo", overrides: {} },
    { kind: "linked", requestId: "ex-404", overrides: {} },
  ]);
  await app.root.getByRole("button", { name: /^Echo a GET – Not found/ }).click();
  expect(await text(app)).toBe("From Echo a GET › Not found Same as the saved request");
});

test("the notice of a delete counts the cases that keep their own copy, and Undo links them again", async ({ app }) => {
  await start(app, cases.two.name);
  const before = await app.stored<SavedSuite[]>("test-suites");
  await removeInTree(app, "Echo a GET");
  await expect(toast(app, "1 test case keeps its own copy")).toBeVisible();
  await expect.poll(async () => (await stored(app, "same"))?.kind).toBe("own");
  await undo(app, "1 test case keeps").click();
  await expect.poll(() => app.stored("test-suites")).toEqual(before);

  await removeInTree(app, "People");
  const dialog = app.page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Delete/ }).press("Enter");
  await expect(toast(app, "2 test cases keep their own copy")).toBeVisible();
  await undo(app, "2 test cases keep").press("Enter");
  await expect.poll(() => app.stored("test-suites")).toEqual(before);
});

test("a delete that has no room for the copies of the cases says so and changes nothing", async ({ app }) => {
  const big = request("echo", "{{baseUrl}}/people", { name: "Echo a GET", method: "POST", bodyMode: "text", body: "x".repeat(60_000) });
  const many = Array.from({ length: 80 }, (_, i) => linked(`k${i}`, `Case ${i}`, "echo"));
  await app.open({ ...seed(many), collections: [{ id: "people", name: "People", items: [saved(big)] }] });
  const before = await app.stored("test-suites");
  await app.page.evaluate(() => localStorage.setItem("fill", "x".repeat(2_000_000)));
  await removeInTree(app, "Echo a GET");
  await expect(app.page.getByText(/Could not delete .*: 80 test cases would keep their own copy, and local storage has no room for that\./)).toBeVisible();
  await app.shot("delete-refused");
  await expect(app.root.getByRole("treeitem", { name: /Echo a GET$/ })).toBeVisible();
  expect(await app.stored("test-suites")).toEqual(before);
});

test("Undo of a deleted case puts it back in its own suite, also when another suite is open", async ({ app }) => {
  const s = seed();
  await app.open({ ...s, suites: [...s.suites, suite("other", "Other", [])] });
  await app.root.getByRole("button", { name: "Case actions" }).click();
  await app.page.getByRole("menuitem", { name: "Delete case" }).click();
  await app.root.getByRole("button", { name: /^Other/ }).first().click();
  await expect(app.root.getByRole("textbox", { name: "Suite name" })).toHaveValue("Other");
  await undo(app, "Deleted").click();
  await expect.poll(async () => (await app.stored<SavedSuite[]>("test-suites")).map((x) => x.cases.map((c) => c.id))).toEqual([["two", "same", "own", "gone"], []]);
});

test("the import inside Flows says which request stays as it is", async ({ app }) => {
  const flow = {
    id: "nightly", name: "Nightly", description: "",
    nodes: [{ id: "start", type: "start", position: { x: 80, y: 160 } }, { id: "step", type: "run-suite", suiteId: "theirs", position: { x: 340, y: 160 }, retry: { times: 0, delayMs: 0 } }],
    edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "step" }],
  } as unknown as Flow;
  const file = {
    app: "rest-runner", kind: "flows", version: 1, exportedAt: "", flows: [flow], suites: [suite("theirs", "Theirs", [linked("t", "Reads", "echo")] as never)],
    requests: [{ collectionName: "People", folderPath: [], node: saved({ ...echo, url: "{{baseUrl}}/people/old" }) }],
  };
  await app.open({ ...seed(), section: "flows" });
  await app.root.locator("input[type=file]").first().setInputFiles({ name: "nightly.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
  const said = app.page.locator(".toast-text").filter({ hasText: "Left 1 request here as it is. The test cases keep what is different." });
  await expect(said).toBeVisible();
  expect(await said.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
});
