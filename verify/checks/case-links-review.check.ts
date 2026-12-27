// What linked test cases must not make worse: work that is here, edits that are taken back, Undo, a first start in full storage, secrets.
import fs from "node:fs";
import type { Collection } from "../../src/lib/collections";
import type { Environment } from "../../src/lib/environments";
import type { Flow } from "../../src/lib/flows/types";
import type { SavedSuite, TestSuite } from "../../src/lib/testing/types";
import type { RequestDef } from "../../src/lib/types";
import { environments, expect, request, saved, suite, test, testCase, type App } from "../check";

/** Without an empty last row, as an import from Postman leaves it. */
const list = request("list-people", "{{baseUrl}}/people", { name: "List people", headers: [{ id: "h1", key: "X-Team", value: "red", enabled: true }] });
const add = request("add-person", "{{baseUrl}}/people", { name: "Add person", method: "POST", bodyMode: "json", body: '{"name":"Ada"}' });
const people = (...requests: RequestDef[]): Collection[] => [{ id: "people", name: "People", items: requests.map(saved) }];
/** A suite as 0.3 stored it: each case holds a copy and the id of its request. */
const copies = (...from: RequestDef[]): TestSuite => suite("smoke", "Smoke", from.map((r) => ({ ...testCase(`k-${r.id}`, r.name, "", []), request: { ...structuredClone(r), id: `copy-${r.id}` }, sourceRequestId: r.id })));
const flowOf = (requestId: string): Flow => ({
  id: "nightly",
  name: "Nightly",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "step", type: "run-request", requestId, position: { x: 340, y: 160 }, httpErrorsFail: true, retry: { times: 0, delayMs: 0 } } as Flow["nodes"][number],
  ],
  edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "step" }],
});

const links = async (app: App) => (await app.stored<SavedSuite[]>("test-suites")).flatMap((s) => s.cases.map((c) => c.request));
const urls = async (app: App) => (await app.stored<Collection[]>("collections")).flatMap((c) => c.items.flatMap((i) => (i.kind === "request" ? [i.request.url] : [])));
const undo = (app: App, text: string) => app.page.locator(".toast").filter({ hasText: text }).getByRole("button", { name: "Undo" }).click();

async function deleteRequest(app: App, name: string) {
  await app.section("Requests");
  await app.root.getByRole("treeitem", { name: new RegExp(name) }).hover();
  await app.page.getByRole("button", { name: `Actions for ${name}` }).click();
  await app.page.getByRole("menuitem", { name: "Delete" }).click();
}
async function deleteSuite(app: App) {
  await app.section("Testing");
  await app.root.getByRole("button", { name: "Suite actions" }).click();
  await app.page.getByRole("menuitem", { name: "Delete suite" }).click();
}

const edited = { collections: people({ ...list, url: "{{baseUrl}}/people/v2" }), flows: [flowOf("list-people")], suites: [copies({ ...list, url: "{{baseUrl}}/people/v2" })] };
const withList = [{ collectionName: "People", folderPath: [], node: saved(list) }];
const choose = (app: App, name: string, file: object) => app.page.getByRole("dialog", { name: "Import" }).locator("input[type=file]").setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });

/** The dialog slides its steps in, which a picture would catch halfway. */
async function shotOfDialog(app: App, name: string) {
  const inside = app.page.getByRole("dialog", { name: "Import" }).locator(".dlg-section").last();
  let last = "";
  await expect.poll(async () => {
    const [was, box] = [last, JSON.stringify(await inside.boundingBox())];
    last = box;
    return was === box;
  }, { intervals: [150] }).toBe(true);
  await app.shot(name);
}

/** Imports a flow that is here, with the older version of its request. */
async function keepBoth(app: App, picture?: string) {
  await app.command("Import…");
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  await choose(app, "nightly.flow.json", { app: "rest-runner", kind: "flows", version: 1, exportedAt: "", flows: [flowOf("list-people")], suites: [], requests: withList });
  await dialog.getByRole("button", { name: "Review" }).click();
  await dialog.getByText("Keep both", { exact: true }).click();
  if (picture) await shotOfDialog(app, `keep-both-review-${picture}`);
  await dialog.getByRole("button", { name: /^Import \d/ }).click();
  await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
  if (picture) await shotOfDialog(app, `keep-both-summary-${picture}`);
  return dialog;
}

for (const theme of ["dark", "light"] as const)
  for (const [width, height] of [[1280, 800], [900, 600]] as const)
    test(`the summary of Keep both, ${theme}, ${width}`, async ({ app }) => {
      await app.page.setViewportSize({ width, height });
      await app.open({ ...edited, theme });
      const dialog = await keepBoth(app, `${theme}-${width}`);
      await expect(dialog.getByText('Added 1 request that came with "nightly.flow.json".')).toBeVisible();
    });

/** A suites file whose case links to the request as it was, while the one here was edited. */
const suitesFile = (id: string) => ({
  app: "rest-runner", kind: "test-suites", version: 3, exportedAt: "",
  suites: [suite(id, "From a colleague", [{ ...testCase("k", "Reads people", "", []), request: { kind: "linked", requestId: "list-people", overrides: {} } } as never])],
  requests: withList,
});

test("an import of suites says which requests stay as they are, and which were added", async ({ app }) => {
  await app.open(edited);
  await app.command("Import…");
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  await choose(app, "colleague.json", suitesFile("theirs"));
  await dialog.getByRole("button", { name: "Review" }).click();
  await dialog.getByRole("button", { name: /^Import \d/ }).click();
  await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
  await shotOfDialog(app, "kept-summary");
  await expect(dialog.getByText('Left 1 request here as it is. The test cases from "colleague.json" keep what is different.')).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  expect(await urls(app)).toEqual(["{{baseUrl}}/people/v2"]);
});

test("the import in Testing says the same, in full", async ({ app }) => {
  await app.open({ ...edited, section: "testing" });
  await app.root.locator("input[type=file]").first().setInputFiles({ name: "again.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(suitesFile("again"))) });
  await app.page.setViewportSize({ width: 900, height: 600 });
  await expect(app.page.getByText(/^Imported again\.json/).first()).toBeVisible();
  await app.shot("kept-notice-900");
  const text = app.page.locator(".toast-text").filter({ hasText: "Imported again.json: 1 added, 0 updated. Left 1 request here as it is. The test cases keep what is different." });
  await expect(text).toBeVisible();
  expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight), "nothing is cut off").toBe(true);
  await app.open({ collections: [], section: "testing" });
  await app.root.locator("input[type=file]").first().setInputFiles({ name: "new.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(suitesFile("new"))) });
  await expect(app.page.locator(".toast").getByText("Imported new.json: 1 added, 0 updated. Added 1 request that came with it.")).toBeVisible();
});

test("a case that a start cannot read comes back from the old text, and a notice says so once", async ({ app }) => {
  const broken = { ...copies(list), cases: [{ ...copies(list).cases[0], request: { kind: "unknown" } }] };
  await app.open({ collections: people(list), suites: [broken as never], more: { "test-suites.before-links": [copies(list)] } });
  const notice = app.page.locator(".toast").filter({ hasText: 'The test case "List people" could not be read. It is back as it was before the last update, without later changes. Check it before you run it.' });
  await app.page.setViewportSize({ width: 900, height: 600 });
  // The start has stored what it read.
  await expect.poll(async () => JSON.stringify(await app.stored("test-suites"))).not.toContain("unknown");
  await app.shot("restored-case-900");
  await expect(notice).toBeVisible();
  await expect.poll(() => links(app)).toEqual([{ kind: "linked", requestId: "list-people", overrides: {} }]);
  await app.start();
  // This start read all, so it gave the old text up.
  await expect.poll(() => app.stored("test-suites.before-links")).toBeNull();
  await expect(notice).toHaveCount(0);
});

test("Keep both leaves a request alone that was edited here", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  api.on("GET /local/people/v2", { json: [] });
  await app.open(edited);
  await (await keepBoth(app)).getByRole("button", { name: "Done" }).click();
  expect(await urls(app)).toEqual(["{{baseUrl}}/people/v2", "{{baseUrl}}/people"]);

  // Each flow sends its own version.
  await app.section("Flows");
  for (const [name, call] of [["Nightly", "GET /local/people/v2"], ["Nightly (2)", "GET /local/people"]] as const) {
    const from = api.calls.length;
    await app.root.getByText(name, { exact: true }).first().click();
    await app.root.locator("button.send").click();
    await expect.poll(() => api.calls.slice(from)).toEqual([call]);
    await expect(app.root.locator("button.send")).toBeEnabled();
  }
});

test("a header that is changed and changed back follows the saved request again", async ({ app }) => {
  await app.open({ section: "testing", collections: people(list), suites: [copies(list)], more: { "test-open-suite": "smoke" } });
  expect(await links(app)).toEqual([{ kind: "linked", requestId: "list-people", overrides: {} }]);
  await app.root.getByRole("button", { name: "Edit request" }).click();
  const dialog = app.page.getByRole("dialog", { name: /^Edit request/ });
  await dialog.getByRole("tab", { name: /^Headers/ }).click();
  const value = dialog.locator("[data-row-value=h1]");
  await value.fill("blue");
  await expect.poll(async () => JSON.stringify(await links(app))).toContain("blue");
  await value.fill("red");
  await expect.poll(async () => JSON.stringify(await links(app))).not.toContain("blue");
  expect(await links(app)).toEqual([{ kind: "linked", requestId: "list-people", overrides: {} }]);
});

/** Stores suites as 0.3 did and leaves `room` characters. The app must not be open. */
const fillStorage = (app: App, suites: TestSuite[], room: number) =>
  app.page.evaluate(([text, left]) => {
    localStorage.setItem("rest-runner.test-suites", text);
    localStorage.setItem("rest-runner.test-open-suite", '"smoke"');
    let fill = "";
    for (let size = 4 * 1024 * 1024; size >= 1; size = Math.floor(size / 2)) {
      try {
        localStorage.setItem("fill", fill + "x".repeat(size));
        fill += "x".repeat(size);
      } catch {
        // Too large: try half.
      }
    }
    localStorage.setItem("fill", fill.slice(left));
  }, [JSON.stringify(suites), room] as const);

test("an edited request is refused, and says so, when the links of the cases do not fit", async ({ app }) => {
  await app.open({ collections: people(list, add), suites: [], more: { expanded: ["people"] } });
  await app.page.goto(`${new URL(app.page.url()).origin}/__rr/blank`);
  // Cases with their own request are longer in the new form.
  const own = suite("own", "Own", Array.from({ length: 200 }, (_, i) => ({ ...testCase(`o${i}`, `Own ${i}`, "", []), request: { ...structuredClone(add), id: `x${i}` } })));
  await fillStorage(app, [copies(list), own], 300);
  await app.start();
  await app.root.getByRole("treeitem", { name: /List people/ }).click();
  await app.root.getByRole("textbox", { name: "URL" }).fill("{{baseUrl}}/new");
  await app.page.keyboard.press("Control+s");
  await expect(app.page.getByRole("alert").filter({ hasText: "Could not save: collections. Your changes are still here but not stored." })).toBeVisible();
  await app.shot("refused-links");
  expect(await urls(app)).toEqual(["{{baseUrl}}/people", "{{baseUrl}}/people"]);
  // With room again, the retry stores the edit, and the case follows it after a restart.
  await app.page.evaluate(() => localStorage.removeItem("fill"));
  await app.page.getByRole("button", { name: "Retry" }).click();
  await expect.poll(() => urls(app)).toContain("{{baseUrl}}/new");
  await app.start();
  expect((await links(app))[0]).toEqual({ kind: "linked", requestId: "list-people", overrides: {} });
});

test("a first start without room for two texts: an edited request reaches its case, also after a restart", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  api.on("GET /local/new", { json: [] });
  await app.open({ collections: people(list, add), suites: [], more: { expanded: ["people"] } });
  // 0.3 stored whole requests. The rest of the storage is in use.
  await app.page.goto(`${new URL(app.page.url()).origin}/__rr/blank`);
  await fillStorage(app, [copies(list)], 300);
  await app.start();
  await app.root.getByRole("treeitem", { name: /List people/ }).click();
  await app.root.getByRole("textbox", { name: "URL" }).fill("{{baseUrl}}/new");
  await app.page.keyboard.press("Control+s");
  await expect.poll(() => urls(app)).toContain("{{baseUrl}}/new");
  const run = async () => {
    const from = api.calls.length;
    await app.section("Testing");
    await app.root.getByRole("button", { name: "Run suite" }).click();
    await expect.poll(() => api.calls.length).toBeGreaterThan(from);
    await expect(app.root.getByRole("button", { name: "Run suite" })).toBeEnabled();
    return api.calls.slice(from);
  };
  expect(await run()).toEqual(["GET /local/new"]);
  await app.start();
  expect(await run(), "after a restart").toEqual(["GET /local/new"]);
});

test("Undo of a delete gives a case back what it had, also a part that is now as saved", async ({ app }) => {
  await app.open({ collections: people(list, add), suites: [copies({ ...list, url: "{{baseUrl}}/mine" })], more: { expanded: ["people"] } });
  const before = await links(app);
  expect(before).toEqual([{ kind: "linked", requestId: "list-people", overrides: { url: "{{baseUrl}}/mine" } }]);
  await app.root.getByRole("treeitem", { name: /List people/ }).click();
  await app.root.getByRole("textbox", { name: "URL" }).fill("{{baseUrl}}/mine");
  await app.page.keyboard.press("Control+s");
  await expect.poll(() => urls(app)).toContain("{{baseUrl}}/mine");
  expect(await links(app)).toEqual(before);
  await deleteRequest(app, "List people");
  await expect.poll(async () => (await links(app))[0].kind).toBe("own");
  await undo(app, "List people");
  await expect.poll(async () => (await links(app))[0].kind).toBe("linked");
  expect(await links(app)).toEqual(before);
});

const orders = [
  ["suite", "request", "suite", "request"],
  ["suite", "request", "request", "suite"],
  ["request", "suite", "suite", "request"],
  ["request", "suite", "request", "suite"],
] as const;
for (const [first, second, third, fourth] of orders)
  test(`delete ${first}, then ${second}; Undo ${third}, then ${fourth}: the case follows its request again`, async ({ app }) => {
    await app.open({ collections: people(list, add), suites: [copies(list)], more: { expanded: ["people"], "test-open-suite": "smoke" } });
    const before = await links(app);
    for (const what of [first, second]) await (what === "suite" ? deleteSuite(app) : deleteRequest(app, "List people"));
    for (const what of [third, fourth]) await undo(app, what === "suite" ? "Deleted the suite" : "List people");
    await expect.poll(async () => (await links(app)).length).toBe(1);
    await expect.poll(() => urls(app)).toHaveLength(2);
    expect(await links(app)).toEqual(before);
  });

const OLD = "made-up-old-token-7f3a";
test("a token that was replaced since stays out of a suites file", async ({ app, api }, info) => {
  api.on("GET /local/people", { json: { token: OLD, people: [] } });
  const withToken: Environment[] = environments.map((e) => ({ ...e, vars: [...e.vars, { id: `${e.id}-token`, key: "token", value: e.id === "local" ? OLD : "", enabled: true, secret: true }] }));
  await app.open({ environments: withToken, collections: people(list), suites: [copies(list)], more: { expanded: ["people"] } });
  await app.root.getByRole("treeitem", { name: /List people/ }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.getByText("200").first()).toBeVisible();
  await app.root.getByRole("treeitem", { name: /List people/ }).hover();
  await app.root.getByRole("button", { name: "Actions for List people" }).click();
  await app.page.getByRole("menuitem", { name: "Add example" }).click();
  await app.page.getByRole("button", { name: "Save example" }).click();
  await expect.poll(async () => JSON.stringify(await app.stored("collections"))).toContain("••••••");
  await app.page.getByRole("button", { name: "Edit environments" }).click();
  const dialog = app.page.getByRole("dialog", { name: "Environments" });
  await dialog.getByLabel("token value (secret)").click();
  await dialog.getByLabel("token value (secret)").fill("made-up-new-token-91bc");
  await dialog.getByRole("button", { name: "Done" }).click();
  await app.section("Testing");
  const download = app.page.waitForEvent("download");
  await app.root.getByRole("button", { name: "Export", exact: true }).click();
  const to = info.outputPath("suites.json");
  await (await download).saveAs(to);
  const text = fs.readFileSync(to, "utf8");
  expect(text).toContain("Example 1");
  expect(text).not.toContain(OLD);
});
