import type { Locator } from "@playwright/test";
import { expect, test, type App } from "../check";
import { csvRuns } from "../runs";
import { addRows, count, ended, openAnswer, openReport, panel, pickCells, picks, sendRows } from "../sheet";

const runs = (app: App) => csvRuns(app.page);
const columns = async (app: App) => (await runs(app)).map((r) => r.capture?.columns.map((c) => c.label) ?? []);

async function start(app: App, count: number, concurrency = 5) {
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ more: { "batch-options": { concurrency } } });
  await app.page.getByText("Get person", { exact: true }).click();
  await addRows(app, { name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n" + Array.from({ length: count }, (_, i) => i + 1).join("\n")) });
  await sendRows(app).click();
}
async function pickCity(app: App) {
  await openAnswer(app, 1);
  await panel(app, 1).getByRole("listbox", { name: "Answer" }).getByRole("option", { name: "city" }).click();
  return app.root.getByRole("button", { name: "Make a column" });
}
const finished = ended;
const shown = picks;
const options = (app: App) => app.page.getByRole("dialog", { name: "How rows are sent" });
/** Changes the columns by their paths, as a person who knows them does. */
async function changeColumns(app: App, change: (dialog: Locator) => Promise<void>) {
  await app.page.getByRole("button", { name: "Change how rows are sent" }).click();
  await change(options(app));
  await options(app).getByRole("button", { name: "Done" }).click();
  await expect(options(app)).toHaveCount(0);
}
async function typeColumn(dialog: Locator, name: string, path: string) {
  await dialog.getByRole("button", { name: "Add column" }).click();
  await dialog.getByLabel("Column name").last().fill(name);
  await dialog.getByLabel("Response path").last().fill(path);
}
const person = (id: number) => ({ city: `City ${id}`, name: `Name ${id}` });

test("a pick while rows still arrive is saved for every row", async ({ app, api }) => {
  for (let id = 1; id <= 12; id++) api.on(`GET /local/people/${id}`, { json: person(id), delayMs: id === 1 ? 0 : 250 });
  await start(app, 12, 2);
  await (await pickCity(app)).click();
  await expect(app.root.getByRole("button", { name: "Stop" })).toBeVisible();
  await finished(app);
  const [run] = await runs(app);
  expect(run.entries.map((e) => e.captures?.[0])).toEqual(Array.from({ length: 12 }, (_, i) => ({ status: "ok", value: `City ${i + 1}` })));
  expect(api.calls).toHaveLength(12);
});

test("a pick while the finished run is being saved is saved for every row", async ({ app }) => {
  // The page answers itself, so the last rows come together, and the mouse is pressed as the last one goes out.
  let press = () => {};
  await app.page.exposeFunction("lastAnswer", () => press());
  await app.page.addInitScript(() => {
    const w = window as unknown as { go: () => void; lastAnswer(): void };
    const held = new Promise<void>((done) => (w.go = done));
    let left = 400;
    window.fetch = async (input) => {
      const id = Number(new URL((input as Request).url).pathname.split("/").pop());
      if (id !== 1) await held;
      if (--left === 0) w.lastAnswer();
      return new Response(JSON.stringify({ city: `City ${id}`, pad: Array.from({ length: 2500 }, (_, i) => `padding ${i}`) }), { headers: { "content-type": "application/json" } });
    };
  });
  await start(app, 400, 50);
  const box = (await (await pickCity(app)).boundingBox())!;
  let pressed: Promise<void> = Promise.resolve();
  press = () => void (pressed = app.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2));
  await app.page.evaluate(() => (window as unknown as { go(): void }).go());
  await finished(app);
  await pressed;
  await expect(shown(app)).toHaveText(["City"]);
  await expect.poll(() => columns(app)).toEqual([["City"]]);
  const [run] = await runs(app);
  expect(run.entries.filter((e) => e.captures?.[0].status !== "ok").map((e) => e.index)).toEqual([]);
});

test("a pick does not bring a deleted run back", async ({ app, api }) => {
  for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: person(id) });
  await start(app, 2);
  await finished(app);
  await openReport(app);
  await app.root.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(async () => (await runs(app)).length, { timeout: 20_000 }).toBe(0);
  // The status and the values stay on screen until the app closes. The answer went with the run, and says so.
  await expect(count(app)).toHaveText("2 of 2 passed");
  await expect(await openAnswer(app, 1)).toContainText("This answer was deleted with its run. Send the row again to get a new one.");
  await changeColumns(app, (dialog) => typeColumn(dialog, "City", "$.city"));
  await expect(shown(app)).toHaveText(["City"]);
  await app.page.waitForTimeout(500);
  expect(await runs(app)).toEqual([]);
  await app.start();
  await expect(count(app)).toHaveText("2 rows");
});

test("a run deleted between the read and the write of a pick stays deleted", async ({ app, api }) => {
  for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: person(id) });
  await start(app, 2);
  await finished(app);
  const make = await pickCity(app);
  // The pick's first read of the run starts the delete, on a connection of its own.
  await app.page.evaluate(() => {
    const w = window as unknown as { deleted: Promise<void> };
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      if (this.name === "runs")
        request.addEventListener("success", () => {
          IDBObjectStore.prototype.get = get;
          w.deleted = new Promise((done) => {
            const open = indexedDB.open("rest-runner-runs");
            open.onsuccess = () => {
              const tx = open.result.transaction(["runs", "pieces", "listings"], "readwrite");
              for (const store of tx.objectStoreNames) tx.objectStore(store).clear();
              tx.oncomplete = () => (open.result.close(), done());
            };
          });
        });
      return request;
    };
  });
  await make.click();
  await expect(shown(app)).toHaveText(["City"]);
  await app.page.waitForFunction(() => "deleted" in window);
  await app.page.evaluate(() => (window as unknown as { deleted: Promise<void> }).deleted);
  await app.page.waitForTimeout(500);
  expect(await runs(app)).toEqual([]);
});

test("the results, the saved run and a re-run have the same columns", async ({ app, api }) => {
  api.on("GET /local/people/1", { json: person(1) });
  api.on("GET /local/people/2", { status: 500, json: person(2) });
  const same = async (want: string[][]) => {
    await expect(shown(app)).toHaveText(want[want.length - 1]);
    await expect.poll(async () => (await columns(app)).sort((a, b) => a.length - b.length)).toEqual([...want].sort((a, b) => a.length - b.length));
  };
  await start(app, 2);
  await finished(app);
  await (await pickCity(app)).click();
  await same([["City"]]);

  // Taken out of the editor and picked again: once in the run, as before.
  await app.root.getByRole("button", { name: "Column City" }).click();
  await app.page.getByRole("menuitem", { name: "Remove column" }).click();
  await expect(shown(app)).toHaveCount(0);
  await (await pickCity(app)).click();
  await same([["City"]]);

  // Typed after the run: read from the answers that are there, and part of every next run.
  await changeColumns(app, (dialog) => typeColumn(dialog, "Typed", "$.name"));
  await same([["City", "Typed"]]);
  await expect(pickCells(app, 1)).toHaveText(["City 1", "Name 1"]);
  await app.root.getByRole("button", { name: "Send 1 failed row again" }).click();
  await same([["City", "Typed"], ["City", "Typed"]]);
  await sendRows(app).click();
  await same([["City", "Typed"], ["City", "Typed"], ["City", "Typed"]]);
  await app.shot("typed-next-run");
});

test("a column typed after the run is not made twice by picking its value", async ({ app, api }) => {
  for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: person(id) });
  await start(app, 2);
  await finished(app);
  await (await pickCity(app)).click();
  await changeColumns(app, (dialog) => typeColumn(dialog, "Typed", "$.name"));
  await expect(shown(app)).toHaveText(["City", "Typed"]);

  const box = panel(app, 1).getByRole("listbox", { name: "Answer" });
  await box.getByRole("option", { name: "name" }).click();
  await expect(app.root.locator(".vp-said")).toContainText("This is already a column.");

  await expect.poll(() => columns(app)).toEqual([["City", "Typed"]]);
});

test("a column that gets another path reads that one, and the first path can be picked again", async ({ app, api }) => {
  for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: person(id) });
  await start(app, 2);
  await finished(app);
  await (await pickCity(app)).click();
  await changeColumns(app, (dialog) => dialog.getByLabel("Response path").fill("$.name"));
  await expect(shown(app)).toHaveText(["City"]);
  await expect(pickCells(app, 1)).toHaveText(["Name 1"]);
  await (await pickCity(app)).click();
  await expect(shown(app)).toHaveText(["City", "City (2)"]);
  await expect(pickCells(app, 1)).toHaveText(["Name 1", "City 1"]);
});

test("the limit of columns holds for a typed path that the run does not have", async ({ app, api }) => {
  const many = Object.fromEntries(Array.from({ length: 22 }, (_, i) => [`f${i}`, i]));
  for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: { ...many, city: "Leeds" } });
  await start(app, 2);
  await finished(app);
  await (await pickCity(app)).click();
  const box = app.root.getByRole("listbox", { name: "Answer" });
  for (let i = 0; i < 19; i++) {
    await box.getByRole("option", { name: new RegExp(`^f${i}:`) }).click();
    await app.root.getByRole("button", { name: "Make a column" }).click();
  }
  await expect(shown(app)).toHaveCount(20);
  // One column makes way for a path that was typed.
  await changeColumns(app, (dialog) => dialog.getByLabel("Response path").last().fill("$.f20"));
  await box.getByRole("option", { name: /^f20:/ }).click();
  await expect(app.root.locator(".vp-said")).toContainText("This is already a column.");
  await box.getByRole("option", { name: /^f21:/ }).click();
  await expect(app.root.locator(".vp-said")).toContainText("There are 20 columns, which is the most.");
  await expect(app.root.getByRole("button", { name: "Make a column" })).toHaveCount(0);
});
