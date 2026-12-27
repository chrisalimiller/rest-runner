import { expect, test, type App } from "../check";
import { csvRuns } from "../runs";

const runs = (app: App) => csvRuns(app.page);
const columns = async (app: App) => (await runs(app)).map((r) => r.capture?.columns.map((c) => c.label) ?? []);

async function start(app: App, count: number, concurrency = 5) {
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ more: { "batch-options": { concurrency } } });
  await app.page.getByText("Get person", { exact: true }).click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n" + Array.from({ length: count }, (_, i) => i + 1).join("\n")) });
  await app.root.getByRole("button", { name: `Run ${count} requests` }).click();
}
async function pickCity(app: App) {
  if (!(await app.root.locator(".call-detail").count())) {
    await app.root.locator(".batch-results tbody tr").first().click();
    await app.root.locator(".call-detail .tabs").getByRole("button", { name: "Response" }).click();
  }
  await app.root.getByRole("listbox", { name: "Answer" }).getByRole("option", { name: "city" }).click();
  return app.root.getByRole("button", { name: "Make a column" });
}
const finished = (app: App) => expect(app.root.getByRole("button", { name: /run explorer/ })).toBeVisible();
const shown = (app: App) => app.root.locator(".batch-results th.capture-col");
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
  await app.root.getByRole("button", { name: /run explorer/ }).click();
  await app.root.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(async () => (await runs(app)).length, { timeout: 20_000 }).toBe(0);
  await (await pickCity(app)).click();
  await expect(shown(app)).toHaveText(["City"]);
  await app.page.waitForTimeout(500);
  expect(await runs(app)).toEqual([]);
  // The tab that showed it keeps it. One opened again starts without the deleted run.
  await app.page.keyboard.press("Control+w");
  await app.openItem("Get person");
  await app.command("Run with CSV");
  await expect(app.root.locator(".batch")).toBeVisible();
  await expect(app.root.locator(".batch-results tbody tr")).toHaveCount(0);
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
  await app.root.getByRole("button", { name: "Edit setup" }).click();
  await app.root.getByRole("button", { name: "Remove column City" }).click();
  await (await pickCity(app)).click();
  await expect(app.root.getByLabel("Column name")).toHaveValue("City");
  await same([["City"]]);

  // Typed after the run: for the next run, not for this one or its re-run.
  await app.root.getByRole("button", { name: "Add column" }).click();
  await app.root.getByLabel("Column name").last().fill("Typed");
  await app.root.getByLabel("Response path").last().fill("$.name");
  await same([["City"]]);
  await app.root.getByRole("button", { name: /^Re-run 1 failed/ }).click();
  await same([["City"], ["City"]]);
  await app.root.getByRole("button", { name: "Run 2 requests" }).click();
  await same([["City"], ["City"], ["City", "Typed"]]);
  await app.shot("typed-next-run");
});

test("a column typed after the run is added to it by picking its value, once", async ({ app, api }) => {
  for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: person(id) });
  await start(app, 2);
  await finished(app);
  await (await pickCity(app)).click();
  await app.root.getByRole("button", { name: "Edit setup" }).click();
  await app.root.getByRole("button", { name: "Add column" }).click();
  await app.root.getByLabel("Column name").last().fill("Typed");
  await app.root.getByLabel("Response path").last().fill("$.name");

  const box = app.root.getByRole("listbox", { name: "Answer" });
  await box.getByRole("option", { name: "name" }).click();
  await app.root.getByRole("button", { name: "Make a column" }).click();
  await expect(shown(app)).toHaveText(["City", "Typed"]);
  await expect(app.root.getByLabel("Column name")).toHaveCount(2);
  await box.getByRole("option", { name: "name" }).click();
  await expect(app.root.locator(".vp-said")).toContainText("This is already a column.");

  // The editor's rule now reads something else than the column the run made from it.
  await app.root.getByLabel("Response path").first().fill("$.other");
  await app.root.getByLabel("Response path").last().fill("$.city");
  await app.root.getByLabel("Response path").first().fill("$.id");
  await app.root.getByLabel("Column name").first().fill("Number");
  await box.getByRole("option", { name: "city" }).click();
  await expect(app.root.locator(".vp-said")).toContainText("This is already a column.");
  await expect.poll(() => columns(app)).toEqual([["City", "Typed"]]);
});

test("a rule the run already has under another path can be picked into it", async ({ app, api }) => {
  for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: person(id) });
  await start(app, 2);
  await finished(app);
  await (await pickCity(app)).click();
  await app.root.getByRole("button", { name: "Edit setup" }).click();
  await app.root.getByLabel("Response path").fill("$.name");
  await app.root.getByRole("listbox", { name: "Answer" }).getByRole("option", { name: "name" }).click();
  await app.root.getByRole("button", { name: "Make a column" }).click();
  await expect(shown(app)).toHaveText(["City", "City (2)"]);
  await expect(app.root.getByLabel("Column name")).toHaveCount(1);
  await expect.poll(() => columns(app)).toEqual([["City", "City"]]);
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
  // One rule makes way in the editor for a path the full run does not have.
  await app.root.getByRole("button", { name: "Edit setup" }).click();
  await app.root.getByLabel("Response path").last().fill("$.f20");
  await box.getByRole("option", { name: /^f20:/ }).click();
  await expect(app.root.locator(".vp-said")).toContainText("There are 20 columns, which is the most.");
  await expect(app.root.getByRole("button", { name: "Make a column" })).toHaveCount(0);
});
