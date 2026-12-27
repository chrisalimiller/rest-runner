import { expect, request, test, type App } from "../check";

const history = Array.from({ length: 5 }, (_, i) => ({
  id: "h" + i,
  method: "GET",
  url: "http://api.example.test/local/people",
  status: 200,
  sentAt: new Date(Date.now() - 1000 * (i + 1)).toISOString(),
  def: request("list-people", "{{baseUrl}}/people", { name: "List people" }),
}));

async function ids(app: App) {
  return app.page.evaluate(async () => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const db = await result(indexedDB.open("rest-runner-runs"));
    try {
      return await result(db.transaction("runs").objectStore("runs").getAllKeys());
    } finally {
      db.close();
    }
  });
}

async function refuseThird(app: App) {
  await app.page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...rest) {
      if (this.name === "runs" && value.id === "h2" && !sessionStorage.refused) {
        sessionStorage.refused = "yes";
        throw new DOMException("refused", "UnknownError");
      }
      return put.call(this, value, ...rest);
    };
  });
  await app.open({ more: { history } });
  await expect.poll(() => app.page.evaluate(() => sessionStorage.refused)).toBe("yes");
  await expect(await app.history()).toHaveCount(5);
  await app.page.keyboard.press("Escape");
  expect(await ids(app)).toEqual(["h0", "h1"]);
}

test("a refused move is visible and the next start completes it", async ({ app }) => {
  await refuseThird(app);
  await app.page.waitForTimeout(400);
  await app.shot("history-move");
  await expect(app.page.getByText(/Could not move history/)).toBeVisible();
  expect(await app.stored("history")).toHaveLength(5);
  await app.start();
  await expect.poll(() => app.stored("history")).toBeNull();
  expect(await ids(app)).toEqual(history.map((h) => h.id));
});

test("Clear and Undo after a refused move restore the whole history", async ({ app }) => {
  await refuseThird(app);
  await app.page.keyboard.press("Control+k");
  await app.page.getByRole("button", { name: "Clear history" }).click();
  await app.page.keyboard.press("Escape");
  const undo = app.page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeVisible();
  await expect(await app.history()).toHaveCount(0);
  await app.page.keyboard.press("Escape");
  await undo.click();
  await expect(await app.history()).toHaveCount(5);
  await app.page.keyboard.press("Escape");
  await expect.poll(() => ids(app)).toEqual(history.map((h) => h.id));
  await app.start();
  expect(await ids(app)).toEqual(history.map((h) => h.id));
});
