// Your own row: what was typed in it goes with the saved send, so running that again sends the same. And what a column that is not saved leaves in storage.
import type { Page } from "@playwright/test";
import { collections, environments, expect, request, saved, test, type App } from "../check";
import { csvRuns } from "../runs";
import { addRows, count, csvFile, ended, grid, openAnswer, picks, pickCells, sendRows } from "../sheet";

const env = environments[0];
const own = (app: App, column = 0) => grid(app).locator(`.rs-own [data-col="${column}"]`);
const again = (app: App) => app.root.locator(".runs-panel .runs-rerun-btn");
/** Every run, as it is stored. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))));
    const db = await result(indexedDB.open("rest-runner-runs"));
    const tx = db.transaction(["runs", "pieces", "listings"]);
    const pieces = (await result(tx.objectStore("pieces").getAll())) as { json: Uint8Array }[];
    const rest = [await result(tx.objectStore("runs").getAll()), await result(tx.objectStore("listings").getAll())];
    db.close();
    return pieces.map((p) => new TextDecoder().decode(p.json)).join("\n") + JSON.stringify(rest);
  });

async function open(app: App, csv: string, environment = env) {
  await app.open({
    collections: [{ ...collections[0], items: [saved(request("get-thing", "{{baseUrl}}/things?value={{item}}&note={{note}}", { name: "Get thing" }))] }],
    environments: environments.map((e) => (e.id === environment.id ? { ...e, vars: [...e.vars, { id: "item", key: "item", value: "default", enabled: true }, { id: "note", key: "note", value: "env", enabled: true }] } : e)),
    environment: environment.id === env.id ? "local" : "production",
  });
  await app.openItem("Get thing");
  await addRows(app, csvFile(csv));
}
async function typeOwn(app: App, column: number, text: string) {
  await own(app, column).click();
  await app.page.keyboard.type(text);
  await app.page.keyboard.press("Enter");
  await grid(app).focus();
}
async function lastRun(app: App) {
  await app.goTo("Runs");
  await app.root.locator(".runs-row").first().click();
}

test("sending your own row again sends what was typed in it, also after a restart", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  await open(app, "item,note\nbatch,b");
  await typeOwn(app, 0, "typed");
  await app.page.keyboard.press("Control+Enter");
  await expect.poll(() => api.calls).toEqual(["GET /local/things?value=typed&note=env"]);
  await expect(grid(app).locator(".rs-own .rs-status")).toHaveText("200");
  await lastRun(app);
  await again(app).click();
  await expect.poll(() => api.calls.length).toBe(2);
  await app.start();
  await lastRun(app);
  await again(app).click();
  await expect.poll(() => api.calls.length).toBe(3);
  expect(new Set(api.calls)).toEqual(new Set(["GET /local/things?value=typed&note=env"]));
});

test("a send from before this change is sent again as before", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  await open(app, "item,note\nbatch,b");
  await typeOwn(app, 0, "typed");
  await app.page.keyboard.press("Control+Enter");
  await expect(grid(app).locator(".rs-own .rs-status")).toHaveText("200");
  await expect.poll(async () => (await stored(app.page)).includes('"inputs"')).toBe(true);
  await app.page.evaluate(async () => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))));
    const db = await result(indexedDB.open("rest-runner-runs"));
    const store = db.transaction("pieces", "readwrite").objectStore("pieces");
    for (const p of (await result(store.getAll())) as { json: Uint8Array }[]) {
      const head = JSON.parse(new TextDecoder().decode(p.json)) as { entry: { inputs?: unknown } };
      delete head.entry.inputs;
      await result(store.put({ ...p, json: new TextEncoder().encode(JSON.stringify(head)) }));
    }
    db.close();
  });
  await app.start();
  await lastRun(app);
  await again(app).click();
  await expect.poll(() => api.calls.length).toBe(2);
  expect(api.calls[1]).toBe("GET /local/things?value=default&note=env");
});

test("a value of a column that is not saved is not stored, and the send says so instead of sending another", async ({ app, api }) => {
  api.on("GET /local/things", { json: { echo: "q7" } });
  await open(app, "item,note\nbatch,b");
  await app.page.getByRole("button", { name: "Column note", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Do not save its values" }).click();
  await typeOwn(app, 1, "q7");
  await app.page.keyboard.press("Control+Enter");
  await expect.poll(() => api.calls).toEqual(["GET /local/things?value=default&note=q7"]);
  await lastRun(app);
  await expect(again(app)).toHaveAttribute("aria-disabled", "true");
  await expect(app.root.locator("#runs-rerun-reason")).toContainText("The value of note in your own row was not kept");
  await again(app).click({ force: true });
  await app.page.waitForTimeout(300);
  expect(api.calls).toHaveLength(1);
  const text = await stored(app.page);
  expect(text).toContain('"withheld":["note"]');
  expect(text).not.toContain("q7");
});

test("the question for production shows where your own row goes again", async ({ app, api }) => {
  api.on("GET /production/things", { json: {} });
  const production = environments.find((e) => e.isProduction)!;
  await open(app, "item,note\nbatch,b", production);
  await typeOwn(app, 0, "typed");
  await app.page.keyboard.press("Control+Enter");
  const dialog = app.page.getByRole("dialog", { name: /^Send / });
  await dialog.getByRole("button", { name: /^Send to/ }).click();
  await expect.poll(() => api.calls.length).toBe(1);
  await lastRun(app);
  await again(app).click();
  await expect(dialog.locator("code")).toContainText("/production/things?value=typed&note=env");
  expect(api.calls).toHaveLength(1);
  await dialog.getByRole("button", { name: /^Send to/ }).click();
  await expect.poll(() => api.calls).toEqual(Array(2).fill("GET /production/things?value=typed&note=env"));
});

for (const value of ["☃☂☀", "7", "a b"])
  test(`"${value}" of a column that is not saved is nowhere in the saved run, nor in a picked column`, async ({ app, api }) => {
    const number = Number(value);
    api.on("GET /local/things", { json: { marker: Number.isNaN(number) ? value : number, url: `http://x.test/a?note=${encodeURIComponent(value)}`, public: `answer ${value} complete` }, headers: { "content-type": "application/json", "x-note": encodeURIComponent(value) } });
    await open(app, `item,note\nperson,${value}`);
    await sendRows(app).click();
    await ended(app);
    await (await openAnswer(app, 1)).getByRole("option", { name: /^marker/ }).click();
    await app.page.getByRole("button", { name: "Make a column" }).click();
    await expect(picks(app)).toHaveText(["Marker"]);
    await expect(pickCells(app, 1)).toHaveText(value);
    await app.page.getByRole("button", { name: "Column note", exact: true }).click();
    await app.page.getByRole("menuitem", { name: "Do not save its values" }).click();
    await sendRows(app).click();
    await expect(pickCells(app, 1)).toHaveText("••••••");
    await expect(await openAnswer(app, 1)).toContainText("••••••");
    await expect.poll(async () => (await csvRuns(app.page))[1]?.entries[0]?.captures?.length).toBe(1);
    const [, { entries: [entry] }] = await csvRuns(app.page);
    expect(entry.withheld).toEqual(["note"]);
    const { outcome } = entry;
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.request.url).toMatch(/note=••••••$/);
    // Inside a longer text a short value stays: masking each "7" would spoil ordinary answers.
    expect(JSON.parse(outcome.response.body)).toEqual({ marker: "••••••", url: "http://x.test/a?note=••••••", public: `answer ${value} complete` });
    expect(outcome.response.headers.find(([name]) => name === "x-note")?.[1]).toBe("••••••");
    expect(entry.captures).toEqual([expect.objectContaining({ value: "••••••" })]);
    await expect(count(app)).toHaveText("1 of 1 passed");
  });
