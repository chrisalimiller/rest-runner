import { expect, test } from "../check";

test("Undo of Clear history with 2,000 sends is immediate and survives reload", async ({ app, api }) => {
  test.setTimeout(90000);
  api.on("GET /local/people", { body: "x".repeat(32768) });
  await app.open();
  await app.root.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  const total = () => app.page.evaluate(async () => {
    const res = <T>(req: IDBRequest<T>) => new Promise<T>((resolve) => (req.onsuccess = () => resolve(req.result)));
    const db = await res(indexedDB.open("rest-runner-runs"));
    try { return await res(db.transaction("runs").objectStore("runs").count()); } finally { db.close(); }
  });
  await expect.poll(total).toBe(1);
  await app.page.evaluate(async () => {
    const res = <T>(req: IDBRequest<T>) => new Promise<T>((resolve) => (req.onsuccess = () => resolve(req.result)));
    const db = await res(indexedDB.open("rest-runner-runs"));
    const stores = ["runs", "listings", "pieces"];
    const read = db.transaction(stores);
    const [[run], [listing], [piece]] = await Promise.all(stores.map((s) => res(read.objectStore(s).getAll())));
    const head = JSON.parse(new TextDecoder().decode(piece.json));
    for (let i = 1; i < 2000; i += 100) {
      const tx = db.transaction(stores, "readwrite");
      const done = new Promise<void>((r, j) => { tx.oncomplete = () => r(); tx.onabort = () => j(tx.error); });
      for (let n = i; n < Math.min(2000, i + 100); n++) {
        const startedAt = new Date(Date.now() - n * 60000).toISOString();
        const id = "old" + n;
        tx.objectStore("runs").put({ ...run, id, startedAt, keptFrom: startedAt, trimAt: startedAt, summary: { ...run.summary, id, startedAt } });
        tx.objectStore("listings").put({ ...listing, runId: id, row: { ...listing.row, id, sentAt: startedAt }, lists: listing.lists.map(([list]: string[]) => [list, startedAt, id, -1]) });
        head.entry.id = id;
        head.entry.sentAt = startedAt;
        head.entry.response.body = String(n).padEnd(32768, "x");
        tx.objectStore("pieces").put({ ...piece, runId: id, json: new TextEncoder().encode(JSON.stringify(head)) });
      }
      await done;
    }
    db.close();
  });
  await app.start();
  await expect(await app.history()).toHaveCount(6);
  await app.page.getByRole("button", { name: "Clear history" }).click();
  await app.page.keyboard.press("Escape");
  const undo = app.page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeVisible();
  await app.goTo("Runs");
  await expect(app.root.getByRole("heading", { name: "No runs yet" })).toBeVisible();
  await expect(await app.history()).toHaveCount(0);
  await app.page.keyboard.press("Escape");
  await undo.click();
  await expect(app.root.locator(".runs-row").nth(10)).toBeVisible();
  await expect(await app.history()).toHaveCount(6);
  // Reload immediately after Undo: nothing was deleted or left half-written.
  await app.start();
  expect(await total()).toBe(2000);
});
