import { expect, test } from "../check";
import { count, csvFile, openReport, sendCsv, sendRows } from "../sheet";

test("Compare explains row-number matching across sheet instances", async ({ app, api }) => {
  let status = 200;
  api.on("GET /local/people/1", () => ({ status, json: {} }));
  await app.open();
  await app.openItem("Get person");
  await sendCsv(app, csvFile("id\n1\n"));
  await expect(count(app)).toHaveText("1 of 1 passed");
  await app.page.waitForTimeout(800);
  await app.page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("rest-runner-sheets");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("heads", "readwrite");
      const store = tx.objectStore("heads");
      const all = store.getAll();
      all.onsuccess = () => { for (const head of all.result) store.put({ ...head, sheetId: "recreated-sheet" }); };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await app.start();
  await app.openItem("Get person");
  status = 500;
  await sendRows(app).click();
  await expect(count(app)).toHaveText("0 of 1 passed");
  await openReport(app);
  await app.root.getByRole("button", { name: /Compare with/ }).click();
  await expect(app.root).toContainText("Their row identities are not shared, so rows are matched by row number even though the CSV data matches.");
  await expect(app.root.locator(".compare-table .pill", { hasText: "Regression" })).toHaveCount(1);
  await app.shot("cross-sheet-warning");
});
