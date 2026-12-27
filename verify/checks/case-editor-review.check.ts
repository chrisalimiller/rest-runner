// What must hold around the line that says where a case's request comes from: work done between a reset or a delete and its Undo,
// requests that are missing, copies, and the keyboard.
import type { Collection } from "../../src/lib/collections";
import type { Flow } from "../../src/lib/flows/types";
import type { SavedCase, SavedSuite } from "../../src/lib/testing/types";
import { expect, request, saved, suite, test, testCase, type App } from "../check";

const header = (value: string) => [{ id: "h1", key: "X-Team", value, enabled: true }];
const list = request("list", "{{baseUrl}}/people", { name: "List people", headers: header("red") });
const add = request("add", "{{baseUrl}}/add", { name: "Add person", method: "POST", headers: header("red"), bodyMode: "json", body: '{"team":"red"}' });
const empty = { id: "none-found", name: "None found", request: request("none-found", "{{baseUrl}}/none", { name: "None found" }), response: { status: 200, statusText: "", headers: [], body: "", truncated: false, savedAt: "" } };
const collections = [
  { id: "people", name: "People", items: [{ ...saved(list), examples: [empty] }, { kind: "folder", id: "writes", name: "Writes", items: [saved(add)] }] },
] as unknown as Collection[];
const linked = (id: string, requestId: string, overrides: object = {}, more: object = {}) =>
  ({ ...testCase(id, `Case ${id}`, "", []), request: { kind: "linked", requestId, overrides }, ...more }) as unknown as SavedCase;
const changed = () => linked("a", "add", { url: "{{baseUrl}}/mine", headers: header("blue"), body: { bodyMode: "json", body: '{"team":"blue"}' } });

const open = (app: App, cases: SavedCase[], more: { suites?: unknown[]; flows?: Flow[]; section?: "testing" | "flows"; collections?: Collection[] } = {}) =>
  app.open({ section: more.section ?? "testing", collections: more.collections ?? collections, suites: [suite("s", "Smoke", cases as never), ...((more.suites ?? []) as never[])], flows: more.flows, more: { "test-open-suite": "s", "flow-open": more.flows?.[0].id, expanded: ["people", "writes", "list"] } });
const stored = async (app: App, id = "a") => (await app.stored<SavedSuite[]>("test-suites")).flatMap((s) => s.cases).find((c) => c.id === id)?.request;
const line = (app: App) => app.root.locator(".case-card.open .case-source");
const toast = (app: App, text: string | RegExp) => app.page.locator(".toast").filter({ hasText: text });
const undo = (app: App, text: string | RegExp) => toast(app, text).getByRole("button", { name: "Undo" });
const inLine = (app: App, name: string) => line(app).getByRole("button", { name, exact: true });
async function remove(app: App, name: string) {
  await app.section("Requests");
  await app.root.locator(".tree-row").filter({ hasText: name }).first().hover();
  await app.page.getByRole("button", { name: `Actions for ${name}`, exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Delete" }).click();
  const sure = app.page.getByRole("dialog").getByRole("button", { name: /^Delete/ });
  await expect(sure.or(toast(app, "Deleted")).first()).toBeVisible();
  if (await sure.isVisible()) await sure.click();
}
const caseMenu = async (app: App, item: string) => {
  await app.root.getByRole("button", { name: "Case actions" }).click();
  await app.page.getByRole("menuitem", { name: item }).click();
};

test("Undo of a reset keeps the work done since: another part, the name, the order", async ({ app }) => {
  await open(app, [changed(), linked("b", "list")]);
  // The first case is open only as long as it is the first, unless it was opened by hand.
  await app.root.getByRole("button", { name: "Case b GET" }).click();
  await app.root.getByRole("button", { name: "Case a POST" }).click();
  await inLine(app, "Reset headers").click();
  await app.root.getByRole("textbox", { name: "Test case name" }).fill("Renamed");
  await caseMenu(app, "Move down");
  await app.root.getByRole("button", { name: "Edit request" }).click();
  const dialog = app.page.getByRole("dialog", { name: /^Edit request/ });
  await dialog.getByRole("textbox", { name: "URL" }).fill("{{baseUrl}}/newer");
  await undo(app, "Reset headers").click();
  await expect.poll(() => stored(app)).toMatchObject({ overrides: { url: "{{baseUrl}}/newer", headers: [{ value: "blue" }], body: { body: '{"team":"blue"}' } } });
  expect((await app.stored<SavedSuite[]>("test-suites"))[0].cases.map((c) => c.name)).toEqual(["Case b", "Renamed"]);
});

test("Undo of a reset still works after the saved request was deleted, in both orders", async ({ app }) => {
  for (const first of ["Reset", "Deleted"]) {
    await open(app, [changed()]);
    const before = await stored(app);
    await inLine(app, "Reset all").click();
    await remove(app, "Add person");
    await undo(app, first).click();
    await undo(app, first === "Reset" ? "Deleted" : "Reset").click();
    await expect.poll(() => stored(app)).toEqual(before);
  }
});

test("Undo of a reset keeps what was typed after the saved request was deleted", async ({ app }) => {
  await open(app, [changed()]);
  await inLine(app, "Reset all").click();
  await remove(app, "Add person");
  await app.section("Testing");
  await app.root.getByRole("button", { name: "Edit request" }).click();
  await app.page.getByRole("dialog").getByRole("textbox", { name: "URL" }).fill("{{baseUrl}}/newest");
  await undo(app, "Reset 3 changes").click();
  await expect.poll(() => stored(app)).toMatchObject({ kind: "own", request: { url: "{{baseUrl}}/newest", headers: [{ value: "blue" }], body: '{"team":"blue"}' } });
});

test("Undo of a reset after its case was deleted says so, and works once the case is back", async ({ app }) => {
  await open(app, [changed()]);
  const before = await stored(app);
  await inLine(app, "Reset all").click();
  await caseMenu(app, "Delete case");
  await undo(app, "Reset 3 changes").click();
  await expect(toast(app, "is not there any more")).toBeVisible();
  await undo(app, 'Deleted "Case a"').click();
  await undo(app, "Reset 3 changes").click();
  await expect.poll(() => stored(app)).toEqual(before);
});

test("an edit of the saved request reaches a case that comes back after both were deleted", async ({ app, api }) => {
  api.on("POST /local/v2", { json: {} });
  await open(app, [linked("a", "add")]);
  await caseMenu(app, "Delete case");
  await remove(app, "Add person");
  await undo(app, "the request").click();
  await app.root.locator(".tree-row").filter({ hasText: "Add person" }).first().click();
  await app.root.getByRole("textbox", { name: "URL" }).fill("{{baseUrl}}/v2");
  await app.page.keyboard.press("Control+s");
  await expect.poll(async () => JSON.stringify(await app.stored("collections"))).toContain("/v2");
  await undo(app, 'Deleted "Case a"').click();
  await expect.poll(() => stored(app)).toEqual({ kind: "linked", requestId: "add", overrides: {} });
  await app.section("Testing");
  await app.root.getByRole("button", { name: /^Run suite/ }).click();
  await expect.poll(() => api.calls).toEqual(["POST /local/v2"]);
});

test("reset inside the dialog while a field is in use, then typing on", async ({ app }) => {
  await open(app, [changed()]);
  await app.root.getByRole("button", { name: "Edit request" }).click();
  const dialog = app.page.getByRole("dialog", { name: /^Edit request/ });
  await dialog.getByRole("tab", { name: /^Headers/ }).click();
  const value = dialog.locator("[data-row-value=h1]");
  await value.click();
  await app.page.keyboard.press("End");
  await app.page.keyboard.type("ish");
  await dialog.getByRole("button", { name: "Reset headers" }).click();
  await expect(value).toHaveValue("red");
  await undo(app, "Reset headers").click();
  await expect(value).toHaveValue("blueish");
  await dialog.getByRole("button", { name: "Reset headers" }).click();
  await value.click();
  await app.page.keyboard.press("End");
  await app.page.keyboard.type("der");
  await expect.poll(() => stored(app)).toMatchObject({ overrides: { headers: [{ value: "redder" }, { key: "" }] } });
  // What was typed after the reset is newer than what Undo has.
  await undo(app, "Reset headers").last().click();
  await expect(value).toHaveValue("redder");

  await dialog.getByRole("tab", { name: /^Body/ }).click();
  const body = dialog.locator(".cm-content, textarea").last();
  await body.click();
  await app.page.keyboard.press("Control+End");
  await app.page.keyboard.type(" ");
  await dialog.getByRole("button", { name: "Reset body" }).click();
  await expect(body).toContainText("red");
  await expect.poll(async () => Object.keys(((await stored(app)) as { overrides: object }).overrides).sort()).toEqual(["headers", "url"]);
});

test("a held Enter or a double click resets one part, and opening the dialog changes nothing", async ({ app }) => {
  await open(app, [changed()]);
  const before = await stored(app);
  await app.root.getByRole("button", { name: "Edit request" }).click();
  await expect(app.page.getByRole("dialog", { name: /^Edit request/ })).toBeVisible();
  for (const tab of ["Params", "Auth", "Headers", "Body", "Scripts"]) await app.page.getByRole("dialog").getByRole("tab", { name: new RegExp(`^${tab}`) }).click();
  expect(await stored(app)).toEqual(before);
  const parts = async () => Object.keys(((await stored(app)) as { overrides: object }).overrides);
  for (const where of ["dialog", "card"]) {
    if (where === "card") await app.page.keyboard.press("Escape");
    const first = where === "dialog" ? app.page.getByRole("dialog").getByRole("button", { name: "Reset URL" }) : inLine(app, "Reset headers");
    await first.focus();
    await app.page.keyboard.down("Enter");
    for (let i = 0; i < 4; i++) await app.page.keyboard.down("Enter");
    await app.page.keyboard.up("Enter");
    await expect.poll(parts).toEqual(where === "dialog" ? ["headers", "body"] : ["body"]);
  }
  await open(app, [changed()]);
  await inLine(app, "Reset URL").dblclick();
  await expect.poll(parts).toEqual(["headers", "body"]);
});

test("by keyboard alone: reset, reach Undo, and go on from the line", async ({ app }) => {
  await open(app, [changed()]);
  await inLine(app, "Reset URL").focus();
  await app.page.keyboard.press("Enter");
  await expect(inLine(app, "Reset headers")).toBeFocused();
  expect(await inLine(app, "Reset headers").evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
  const region = app.page.locator("#notices");
  await expect(region).toHaveAttribute("aria-live", "polite");
  await expect(region.getByRole("status")).toContainText('Reset URL of "Case a" to the saved request');
  for (let i = 0; i < 80 && !(await undo(app, "Reset URL").evaluate((el) => el === document.activeElement)); i++) await app.page.keyboard.press("Tab");
  await expect(undo(app, "Reset URL")).toBeFocused();
  await app.page.keyboard.press("Enter");
  await expect(inLine(app, "Reset URL")).toBeVisible();
  expect(await app.page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
});

const step = (id: string, type: string, more: object, x: number) => ({ id, type, position: { x, y: 160 }, retry: { times: 0, delayMs: 0 }, ...more });
const flow = (type: "run-suite" | "run-case") =>
  ({ id: type, name: type, description: "", nodes: [{ id: "start", type: "start", position: { x: 80, y: 160 } }, step("step", type, { suiteId: "s", ...(type === "run-case" ? { caseId: "a" } : {}) }, 340)], edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "step" }] }) as unknown as Flow;

test("a missing request sends nothing from the case, the suite or a flow", async ({ app, api }) => {
  const gone = linked("a", "gone", { url: "{{baseUrl}}/mine" });
  await open(app, [gone]);
  await expect(app.root.getByRole("button", { name: "Try case", exact: true })).toBeDisabled();
  await app.root.getByRole("button", { name: /^Run suite/ }).click();
  await expect(app.root.getByText(/Its request is missing/).first()).toBeVisible();
  await open(app, [gone], { section: "flows", flows: [flow("run-suite")] });
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.getByText(/request is missing/i).first()).toBeAttached();
  await open(app, [gone], { section: "flows", flows: [flow("run-case")] });
  await expect(app.root.getByRole("button", { name: "Run", exact: true })).toBeDisabled();
  await expect(app.root.getByText('The request of the case "Case a" is missing. Pick another case.').first()).toBeVisible();
  await app.shot("flow-missing-request");
  expect(api.calls).toEqual([]);
});

test("a case whose request was missing sends the chosen one with its own parts, or its own with every part it had", async ({ app, api }) => {
  api.on("GET /local/mine", { json: [] });
  api.on("POST /local/mine", { json: [] });
  const gone = linked("a", "gone", { url: "{{baseUrl}}/mine", headers: header("blue") });
  await open(app, [gone]);
  await inLine(app, "Choose request…").click();
  const picker = app.page.getByRole("dialog", { name: "Choose a saved request" });
  await picker.locator("li").filter({ hasText: "Add person" }).getByRole("radio").check();
  await picker.getByRole("button", { name: "Use this request" }).click();
  await expect.poll(() => stored(app)).toEqual({ ...gone.request, requestId: "add" });
  const sent = app.page.waitForRequest(/\/local\/mine/);
  await app.root.getByRole("button", { name: "Try case", exact: true }).click();
  expect((await sent).headers()["x-team"]).toBe("blue");
  expect(api.calls).toEqual(["POST /local/mine"]);
  expect(api.bodies).toEqual(['{"team":"red"}']);

  await open(app, [gone]);
  await app.root.getByRole("textbox", { name: "Test case name" }).fill("Still missing");
  expect(((await stored(app)) as { kind: string }).kind).toBe("linked");
  await app.root.getByRole("button", { name: "Edit request" }).click();
  const dialog = app.page.getByRole("dialog", { name: /^Edit request/ });
  await dialog.getByRole("combobox", { name: "Method" }).click();
  await app.page.getByRole("option", { name: "PUT" }).click();
  await expect.poll(() => stored(app)).toMatchObject({ kind: "own", request: { method: "PUT", url: "{{baseUrl}}/mine", headers: [{ value: "blue" }] } });
});

test("the delete notice counts cases in every suite, also those that are off, for a folder, a collection and an example", async ({ app }) => {
  const suites = [suite("t", "Other", [linked("c", "add", {}, { enabled: false }), linked("d", "none-found"), linked("e", "list")] as never)];
  for (const [name, says] of [["Writes", "2 test cases keep their own copy"], ["People", "4 test cases keep their own copy"], ["None found", "1 test case keeps its own copy"]] as const) {
    await open(app, [changed()], { suites });
    const before = await app.stored("test-suites");
    await remove(app, name);
    await expect(toast(app, says)).toBeVisible();
    await expect.poll(async () => (await stored(app, name === "None found" ? "d" : "c"))?.kind).toBe("own");
    await undo(app, says).click();
    await expect.poll(() => app.stored("test-suites")).toEqual(before);
  }
});

test("an example is named, and its name opens it", async ({ app }) => {
  await open(app, [linked("a", "none-found")]);
  await expect(line(app)).toContainText("List people › None found");
  await inLine(app, "List people › None found").click();
  await expect(app.root.getByRole("textbox", { name: "URL" })).toHaveValue("{{baseUrl}}/none");
});

test("a request and an example with the same id: the case names the one it sends", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  const twin = { id: "other", name: "Other", items: [{ ...saved(add), examples: [{ ...empty, id: "list" }] }] } as unknown as Collection;
  for (const both of [[...collections, twin], [twin, ...collections]]) {
    api.calls.length = 0;
    await open(app, [linked("a", "list")], { collections: both });
    const named = await line(app).getByRole("button").first().innerText();
    await app.root.getByRole("button", { name: "Try case", exact: true }).click();
    await expect.poll(() => api.calls).toEqual([named.includes("None found") ? "GET /local/none" : "GET /local/people"]);
  }
});

const all = { method: "PUT", url: "{{baseUrl}}/a/long/path/that/goes/on/{{region}}/offices", params: [{ id: "p", key: "q", value: "1", enabled: true }], headers: header("blue"), body: { bodyMode: "json", body: "{}" }, auth: { type: "bearer", token: "made-up" }, scripts: { pre: "", post: "// x" }, noCertificate: true };
for (const theme of ["dark", "light"] as const)
  test(`every part changed fits at 900x600, ${theme}`, async ({ app }) => {
    await app.page.setViewportSize({ width: 900, height: 600 });
    await app.open({ section: "testing", theme, collections, suites: [suite("s", "Smoke", [linked("a", "add", all)] as never)], more: { "test-open-suite": "s" } });
    await expect(line(app).locator("[data-reset]")).toHaveCount(8);
    await app.shot(`all-parts-${theme}`);
    await app.root.getByRole("button", { name: "Edit request" }).click();
    const dialog = app.page.getByRole("dialog", { name: /^Edit request/ });
    await app.page.waitForTimeout(500);
    await app.shot(`all-parts-dialog-${theme}`);
    const url = (await dialog.getByRole("textbox", { name: "URL" }).boundingBox())!;
    expect(url.width).toBeGreaterThan(200);
    for (const b of await dialog.locator("[data-reset]").all()) await expect(b).toBeInViewport({ ratio: 1 });
  });

for (const section of ["testing", "flows"] as const)
  test(`a saved request that changes during a run in ${section} reaches the next run, not this one`, async ({ app, api }) => {
    api.on("GET /local/people", { json: [], delayMs: 2500 });
    api.on("POST /local/add", { json: {} });
    api.on("POST /local/v2", { json: {} });
    await open(app, [linked("a", "list"), linked("b", "add")], { section, flows: [flow("run-suite")] });
    const run = () => app.root.getByRole("button", { name: section === "testing" ? /^Run suite/ : /^Run$/ }).first().click();
    await run();
    await expect.poll(() => api.calls).toEqual(["GET /local/people"]);
    await app.section("Requests");
    await app.root.locator(".tree-row").filter({ hasText: "Add person" }).first().click();
    await app.root.getByRole("textbox", { name: "URL" }).fill("{{baseUrl}}/v2");
    await app.page.keyboard.press("Control+s");
    await expect.poll(async () => JSON.stringify(await app.stored("collections"))).toContain("/v2");
    expect(api.calls).toEqual(["GET /local/people"]);
    await expect.poll(() => api.calls).toEqual(["GET /local/people", "POST /local/add"]);
    await app.page.locator("footer").getByRole("button", { name: section === "testing" ? /^Testing/ : /^Flows/ }).first().click();
    await run();
    await expect.poll(() => api.calls.slice(2)).toEqual(["GET /local/people", "POST /local/v2"]);
  });

test("a copy sends what its case sends, and a change in the copy leaves the case alone", async ({ app, api }) => {
  const own = { ...testCase("a", "Case a", "", []), request: { kind: "own", request: request("mine", "{{baseUrl}}/own", { headers: header("blue") }) } } as unknown as SavedCase;
  for (const c of [linked("a", "add"), changed(), own]) {
    await open(app, [c]);
    const before = await stored(app);
    api.calls.length = api.bodies.length = 0;
    const tryIt = () => app.root.locator(".case-card.open").getByRole("button", { name: "Try case", exact: true }).click();
    await tryIt();
    await expect.poll(() => api.calls.length).toBe(1);
    await caseMenu(app, "Duplicate");
    await expect(app.root.getByRole("textbox", { name: "Test case name" })).toHaveValue("Case a copy");
    await tryIt();
    await expect.poll(() => api.calls.length).toBe(2);
    expect([api.calls[1], api.bodies[1]]).toEqual([api.calls[0], api.bodies[0]]);
    await app.root.getByRole("button", { name: "Edit request" }).click();
    await app.page.getByRole("dialog").getByRole("textbox", { name: "URL" }).fill("{{baseUrl}}/copy");
    await expect.poll(async () => JSON.stringify((await app.stored<SavedSuite[]>("test-suites"))[0].cases[1].request)).toContain("/copy");
    expect(await stored(app)).toEqual(before);
  }
});

test("a notice that is pushed out or dismissed no longer listens to the library", async ({ app }) => {
  // Every set of functions the app makes, such as the listeners of the library.
  await app.page.addInitScript(() => {
    const sets = new Set<Set<unknown>>();
    const add = Set.prototype.add;
    Set.prototype.add = function (value) {
      if (typeof value === "function" && this !== sets) add.call(sets, this);
      return add.call(this, value);
    };
    Object.assign(window, { sizes: () => [...sets].map((s) => s.size) });
  });
  const sizes = () => app.page.evaluate(() => (window as unknown as { sizes: () => number[] }).sizes());
  await open(app, Array.from({ length: 7 }, (_, i) => linked(`k${i}`, "add")));
  await expect(line(app)).toBeVisible();
  const before = await sizes();
  const grown = async () => {
    const now = await sizes();
    return Math.max(...before.map((n, i) => now[i] - n));
  };
  for (let i = 0; i < 6; i++) {
    // A delete leaves no case open.
    if (i > 0) await app.root.getByRole("button", { name: `Case k${i} POST` }).click();
    await caseMenu(app, "Delete case");
    await expect(toast(app, `Deleted "Case k${i}"`)).toBeVisible();
  }
  await expect(app.page.locator(".toast:not([inert])")).toHaveCount(4);
  await expect.poll(grown).toBe(4);
  while ((await app.page.locator(".toast:not([inert])").count()) > 0) await app.page.locator(".toast:not([inert]) .toast-close").first().click();
  await expect.poll(grown).toBeLessThanOrEqual(0);
});
