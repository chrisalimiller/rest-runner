import { expect, test, type App } from "../check";

interface Saved {
  capture?: { columns: { label: string }[] };
  entries: { index: number; captures?: { status: string; value?: unknown }[] }[];
}
/** The saved CSV runs, as they are stored. */
const runs = (app: App) =>
  app.page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done) => {
      const open = indexedDB.open("rest-runner");
      open.onsuccess = () => done(open.result);
    });
    const all = await new Promise<unknown>((done) => {
      const get = db.transaction("runs").objectStore("runs").getAll();
      get.onsuccess = () => done(get.result);
    });
    db.close();
    return all;
  }) as Promise<Saved[]>;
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
  expect(run.entries.map((e) => e.captures?.[0].value)).toEqual(Array.from({ length: 12 }, (_, i) => `City ${i + 1}`));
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
});
