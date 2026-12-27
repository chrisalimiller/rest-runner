// Clear history and Undo when some sends could not be saved: each is counted once, comes back once, and none is lost.
import { expect, request, test, type App } from "../check";

const old = Array.from({ length: 3 }, (_, i) => ({
  id: "h" + i,
  method: "GET",
  url: "http://api.example.test/local/people",
  status: 200,
  sentAt: new Date(Date.now() - 60_000 * (i + 1)).toISOString(),
  def: request("list-people", "{{baseUrl}}/people", { name: "List people" }),
}));

type Hooks = { refuse: boolean; release: () => void };
/** How many sends Quick open lists. */
const listed = (app: App, count: number) =>
  expect(async () => {
    await expect(await app.history()).toHaveCount(count, { timeout: 500 });
    await app.page.keyboard.press("Escape");
  }).toPass({ timeout: 10_000 });

/** Starts with a run store that takes nothing while `refuse` is on. */
async function start(app: App, refuse: boolean, history: typeof old = []) {
  await app.page.addInitScript((on) => {
    const w = window as unknown as Hooks;
    w.refuse = on;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...rest) {
      if (w.refuse && this.name === "runs") throw new DOMException("refused", "UnknownError");
      return put.call(this, value, ...rest);
    };
  }, refuse);
  await app.open({ more: history.length ? { history } : {} });
  await app.root.getByText("List people", { exact: true }).first().click();
}
const refuse = (app: App, on: boolean) => app.page.evaluate((v) => void ((window as unknown as Hooks).refuse = v), on);
const send = (app: App) => app.root.getByRole("button", { name: /^Send/ }).click();
const clear = (app: App) => app.command("Clear history");
const notice = (app: App) => app.page.locator(".save-failure");
const cleared = (app: App, text: string) => expect(app.page.getByText(text, { exact: true })).toBeVisible();
const undo = (app: App) => app.page.getByRole("button", { name: "Undo", exact: true }).click();

test("Undo lists a send again even when it still can not be saved", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await start(app, true);
  await send(app);
  await expect(notice(app)).toBeVisible();
  await clear(app);
  await cleared(app, "Cleared 1 send from history");
  await listed(app, 0);
  await expect(notice(app)).toHaveCount(0);
  await undo(app);
  await listed(app, 1);
  await expect(notice(app)).toBeVisible();
});

test("sends that failed before and are saved by Clear count once, and come back once", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await start(app, true, old);
  await send(app);
  await notice(app).getByRole("button", { name: "Retry" }).click();
  await app.page.waitForTimeout(300);
  await refuse(app, false);
  await clear(app);
  await cleared(app, "Cleared 4 sends from history");
  await undo(app);
  await listed(app, 4);
  await expect(notice(app)).toHaveCount(0);
});

test("a send whose save fails while Clear waits for it comes back with Undo", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await start(app, false);
  // Another writer keeps the store busy, so that the save waits.
  await app.page.evaluate(async () => {
    const w = window as unknown as Hooks;
    const db = await new Promise<IDBDatabase>((r) => {
      const open = indexedDB.open("rest-runner-runs");
      open.onsuccess = () => r(open.result);
    });
    let held = true;
    w.release = () => (held = false);
    const store = db.transaction(["runs", "pieces", "listings", "meta"], "readwrite").objectStore("runs");
    const spin = () => void (store.count().onsuccess = () => (held ? spin() : db.close()));
    spin();
  });
  await send(app);
  await listed(app, 1);
  await clear(app);
  await listed(app, 0);
  await refuse(app, true);
  await app.page.evaluate(() => (window as unknown as Hooks).release());
  await cleared(app, "Cleared 1 send from history");
  await refuse(app, false);
  await undo(app);
  await listed(app, 1);
});
