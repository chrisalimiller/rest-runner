// A test case follows its saved request. The files in ../fixtures/0310 were written by 0.3.10's own export code (tag v0.3.10), and
// sends.json by its runners: what each suite, flow and tool sent there.
import { readFileSync } from "node:fs";
import { API, expect, test, type Api, type App } from "../check";

const read = (name: string) => readFileSync(new URL(`../fixtures/0310/${name}.json`, import.meta.url), "utf8");
interface Sent {
  method: string;
  url: string;
  body?: string;
}
const sends = JSON.parse(read("sends")) as Record<"suites" | "flows" | "tools", Record<string, Sent[]>>;
const calls = (list: Sent[]) => list.map((r) => [r.method + " " + r.url.replace(API, ""), r.body ?? null]);
const happened = (api: Api, from = 0) => api.calls.slice(from).map((c, i) => [c, api.bodies[from + i]]);

const empty = { collections: [], environments: [], environment: null, suites: [], flows: [], tools: [] };

function answers(api: Api, more: string[] = []) {
  const all = Object.values(sends).flatMap((x) => Object.values(x).flat()).map((r) => `${r.method} ${new URL(r.url).pathname}`);
  for (const call of new Set([...all, ...more])) api.on(call, { json: { token: "t-1", id: 3 } });
}
async function bringIn(app: App, text: string, answer?: string) {
  await app.command("Import…");
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  await dialog.locator('input[type="file"]').setInputFiles({ name: "rest-runner-export.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await dialog.getByRole("button", { name: "Review" }).click();
  if (answer) {
    await dialog.getByRole("button", { name: "Apply one answer to all" }).click();
    await dialog.locator(".imp-apply-all").getByText(answer, { exact: true }).click();
  }
  await dialog.getByRole("button", { name: /^Import \d/ }).click();
  await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
  return dialog;
}
/** Runs the open suite and gives back what it sent. */
async function run(app: App, api: Api, count: number) {
  const from = api.calls.length;
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect.poll(() => api.calls.length - from).toBe(count);
  await expect(app.root.getByRole("button", { name: "Run suite" })).toBeEnabled();
  return happened(api, from);
}
const openSuite = async (app: App, name: string) => {
  await app.section("Testing");
  await app.root.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
  await expect(app.root.getByRole("textbox", { name: "Suite name" })).toHaveValue(name);
};

test("a 0.3.10 workspace sends the same, also after a restart", async ({ app, api }) => {
  answers(api);
  await app.open(empty);
  await (await bringIn(app, read("workspace"))).getByRole("button", { name: "Done" }).click();
  await app.command("Environment: Test");
  for (let start = 0; start < 2; start++) {
    for (const [name, sent] of Object.entries(sends.suites)) {
      await openSuite(app, name);
      expect(await run(app, api, sent.length), name).toEqual(calls(sent));
    }
    await app.section("Flows");
    await app.root.getByText("Order flow", { exact: true }).first().click();
    const from = api.calls.length;
    await app.root.getByRole("button", { name: "Run on Test" }).click();
    await expect.poll(() => happened(api, from)).toEqual(calls(sends.flows["Order flow"]));
    await expect(app.root.getByRole("button", { name: "Run on Test" })).toBeVisible();
    await app.start();
  }
  const [smoke] = await app.stored<{ cases: { id: string; request: { kind: string } }[] }[]>("test-suites");
  expect(smoke.cases.filter((c) => c.request.kind === "own").map((c) => c.id)).toEqual(["k-own", "k-gone"]);
});

test("a case sends its saved request as it is now, and what it sent once that is deleted", async ({ app, api }) => {
  answers(api, ["GET /shop/orders/new"]);
  await app.open(empty);
  await (await bringIn(app, read("workspace"))).getByRole("button", { name: "Done" }).click();
  await app.command("Environment: Test");

  await app.section("Requests");
  await app.root.getByPlaceholder("Filter requests").fill("List orders");
  await app.root.locator(".requests-sidebar").getByText("List orders", { exact: true }).click();
  const url = app.root.getByRole("textbox", { name: "URL" });
  await expect(url).toHaveValue("{{baseUrl}}/orders");
  await url.fill("{{baseUrl}}/orders/new");
  await app.page.keyboard.press("Control+s");
  await expect.poll(async () => JSON.stringify(await app.stored("collections"))).toContain("/orders/new");

  // The two cases that kept its address send the new one. The case with its own address, and the one of an example, do not change.
  const now = calls(sends.suites.Smoke);
  now[1][0] = "GET /shop/orders/new?limit=5";
  now[4][0] = "GET /shop/orders/new?limit=5";
  await openSuite(app, "Smoke");
  expect(await run(app, api, now.length)).toEqual(now);
  await app.shot("followed");

  await app.section("Requests");
  await app.root.locator(".requests-sidebar").getByText("List orders", { exact: true }).hover();
  await app.page.getByRole("button", { name: "Actions for List orders" }).click();
  await app.page.getByRole("menuitem", { name: /^Delete/ }).click();
  const question = app.page.getByRole("dialog").getByRole("button", { name: /^Delete/ });
  const notice = app.page.locator(".toast").filter({ hasText: "Deleted" });
  await expect(question.or(notice).first()).toBeVisible();
  if (await question.isVisible()) await question.click();
  await expect(notice).toBeVisible();
  await openSuite(app, "Smoke");
  expect(await run(app, api, now.length)).toEqual(now);
  await app.start();
  await openSuite(app, "Smoke");
  expect(await run(app, api, now.length)).toEqual(now);
});

for (const theme of ["dark", "light"] as const) {
  test(`the summary says what an import did to cases that were here, ${theme}`, async ({ app }) => {
    await app.open({ ...empty, theme });
    await (await bringIn(app, read("workspace"))).getByRole("button", { name: "Done" }).click();
    // A later export: one request has a new address, one is gone.
    const file = JSON.parse(read("workspace").replace('"url": "{{baseUrl}}/orders"', '"url": "{{baseUrl}}/v2/orders"')) as Record<string, any[]>;
    const orders = file.collections[0].items[1];
    orders.items = orders.items.filter((n: { id: string }) => n.id !== "r-add");
    const dialog = await bringIn(app, JSON.stringify({ ...file, suites: [], flows: [], tools: [] }), "Replace");
    await app.shot(`import-summary-${theme}`);
    await expect(dialog.getByText("2 test cases follow requests that this import changed.")).toBeVisible();
    await expect(dialog.getByText("4 test cases kept their own copy of a request that this import removed.")).toBeVisible();
    await expect(dialog.getByText('"Live" keeps its production mark from the file.')).toBeVisible();
  });
}
