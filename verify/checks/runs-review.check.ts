// Runs page, found in review: what a running run, a filter, a secret added later and Undo do to the list and the panel.
import { expect, test, type App } from "../check";
import { copyRun } from "../runs";

const openRuns = async (app: App) => {
  await app.page.locator("footer").getByRole("button", { name: /^Runs/ }).click();
  await expect(app.root.getByRole("toolbar", { name: "Filter runs" })).toBeVisible();
};
const filter = (app: App, name: string | RegExp) => app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name, exact: typeof name === "string" });

async function csv(app: App, rows: number) {
  await app.page.getByText("Get person", { exact: true }).first().click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({ name: "p.csv", mimeType: "text/csv", buffer: Buffer.from(["id", ...Array.from({ length: rows }, (_, i) => i + 1)].join("\n")) });
  await app.root.getByRole("button", { name: /^Run \d+ requests?$/ }).click();
}

test("a running CSV run is in the list once, and Re-run under Failed keeps its Stop", async ({ app, api }) => {
  test.setTimeout(90_000);
  let slow = 0;
  api.on("GET /local/people/1", () => ({ status: 500, json: { error: "x" }, delayMs: slow }));
  for (let i = 2; i <= 12; i++) api.on(`GET /local/people/${i}`, () => ({ status: 500, json: { error: "x" }, delayMs: slow }));
  await app.open();
  slow = 4000;
  await csv(app, 12);
  await app.page.waitForTimeout(5000); // past the first save of the running run
  await openRuns(app);
  expect.soft(await app.root.locator(".runs-row").count(), "one row for one run").toBe(1);
  await expect(app.root.locator(".runs-row-stop")).toHaveCount(0, { timeout: 30_000 });
  await app.page.waitForTimeout(1000);
  await filter(app, "Failed").click();
  await app.root.locator(".runs-row").first().click();
  await app.root.locator(".runs-rerun-btn").click();
  await app.page.waitForTimeout(1500);
  await expect.soft(app.root.locator(".runs-panel").getByRole("button", { name: "Stop run" }), "the re-run can be stopped").toBeVisible();
  await app.shot("rerun-under-failed");
  // It passes this time, so Failed does not list it: the panel must not wait for it forever.
  for (let i = 1; i <= 12; i++) api.on(`GET /local/people/${i}`, { status: 200, json: {} });
  await expect(app.root.locator(".runs-row-stop")).toHaveCount(0, { timeout: 30_000 });
  await expect.soft(app.root.locator(".runs-panel"), "not stuck").not.toContainText("Finishing run");
});

test("a value made secret after the run is masked in the list, the panel and search", async ({ app, api }) => {
  api.on("GET /local/people", { status: 404, json: { error: "no hush-value-123456 here" } });
  await app.open({ collections: [{ id: "c", name: "People", items: [{ kind: "request", id: "list-people", request: { id: "list-people", name: "List hush-value-123456", method: "GET", url: "{{baseUrl}}/people", params: [], headers: [], bodyType: "none", body: "", formBody: [], auth: { type: "none" } }, examples: [] }] }] as never });
  await app.page.getByText("List hush-value-123456", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await app.page.waitForTimeout(400);
  await openRuns(app);
  await expect(app.root.locator(".runs-row")).toContainText("hush-value-123456");
  await app.page.locator('footer button[title^="Variables"]').click();
  await app.page.getByRole("button", { name: "+ Add variable" }).click();
  await app.page.getByRole("textbox", { name: "Variable name" }).fill("token");
  await app.page.getByRole("checkbox", { name: "Secret" }).check();
  await app.page.getByLabel("Variable value").fill("hush-value-123456");
  await app.page.getByLabel("Variable value").press("Enter");
  await app.page.waitForTimeout(500);
  await expect.soft(app.root.locator(".runs-list-scroll"), "at once").not.toContainText("hush-value-123456");
  await expect.soft(app.root.locator(".runs-panel"), "at once").not.toContainText("hush-value-123456");
  await app.page.waitForTimeout(12_000); // the stored runs are masked again after 10 s
  await app.root.getByRole("searchbox", { name: "Search runs" }).fill("hush-value");
  await app.page.waitForTimeout(500);
  await expect.soft(app.root.locator(".runs-row"), "after the stored runs were masked").toHaveCount(0);
  await app.root.getByRole("searchbox", { name: "Search runs" }).fill("");
  await app.shot("secret-later");
  await expect.soft(app.root.locator(".runs-list-scroll")).not.toContainText("hush-value-123456");
  await expect.soft(app.root.locator(".runs-panel")).not.toContainText("hush-value-123456");
});

test("Undo keeps the older pages, and Delete and Stop leave the keyboard somewhere", async ({ app, api }) => {
  api.on("GET /local/people", { status: 200, json: [1] });
  await app.open();
  await app.page.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await app.page.waitForTimeout(400);
  await copyRun(app.page, { count: 1200 });
  await app.start();
  await openRuns(app);
  const box = app.root.locator(".runs-list-scroll");
  for (let i = 0; i < 4; i++) {
    await box.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await app.page.waitForTimeout(600);
  }
  const before = await box.evaluate((el) => el.scrollHeight);
  await box.evaluate((el) => (el.scrollTop = 1100 * 40));
  await app.page.waitForTimeout(200);
  const row = app.root.locator(".runs-row").nth(14);
  const id = await row.getAttribute("data-run-id");
  await row.click();
  const del = app.root.locator(".runs-panel").getByRole("button", { name: "Delete" });
  await del.focus();
  await app.page.keyboard.press("Enter");
  await app.page.waitForTimeout(600);
  expect.soft(await app.page.evaluate(() => document.activeElement?.tagName), "focus after Delete").not.toBe("BODY");
  await app.page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await app.page.waitForTimeout(1000);
  expect.soft(await box.evaluate((el) => el.scrollHeight), "rows still loaded after Undo").toBeGreaterThanOrEqual(before - 80);
  await expect.soft(app.root.locator(`[data-run-id="${id}"]`), "the restored run is there").toHaveCount(1);
});

test("more than 500 pinned runs are all reachable, and Stop in the list keeps the focus", async ({ app, api }) => {
  api.on("GET /local/people", { status: 200, json: [1] });
  for (let i = 1; i <= 20; i++) api.on(`GET /local/people/${i}`, { status: 200, json: { i }, delayMs: 900 });
  await app.open();
  await app.page.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await app.page.waitForTimeout(400);
  await copyRun(app.page, { count: 700 });
  await app.page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res) => (indexedDB.open("rest-runner-runs").onsuccess = (e) => res((e.target as IDBOpenDBRequest).result)));
    const tx = db.transaction("runs", "readwrite");
    tx.objectStore("runs").openCursor().onsuccess = (e) => {
      const c = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
      if (!c) return;
      const { trimAt: _, ...run } = c.value;
      c.update({ ...run, pinnedAt: run.startedAt });
      c.continue();
    };
    await new Promise((res) => (tx.oncomplete = res));
    db.close();
  });
  await app.start();
  await openRuns(app);
  await filter(app, /Pinned/).click();
  await app.page.waitForTimeout(800);
  expect.soft(await app.root.locator(".runs-list-scroll").evaluate((el) => el.scrollHeight), "701 rows of 40 px").toBeGreaterThan(701 * 40);
  await app.section("Requests");
  await csv(app, 20);
  await openRuns(app);
  await filter(app, "All").click();
  const stop = app.root.locator(".runs-row-stop");
  await app.page.waitForTimeout(2000); // some rows are done, so the stopped run is saved
  await stop.focus();
  await app.page.keyboard.press("Enter");
  await expect(stop).toHaveCount(0, { timeout: 10_000 });
  await app.page.waitForTimeout(800);
  expect.soft(await app.page.evaluate(() => document.activeElement?.tagName), "focus after Stop").not.toBe("BODY");
});

test("comparing two CSV runs in Requests keeps the place in a long table", async ({ app, api }) => {
  test.setTimeout(90_000);
  let status = 200;
  for (let i = 1; i <= 80; i++) api.on(`GET /local/people/${i}`, () => ({ status, json: { i } }));
  await app.open();
  await csv(app, 80);
  const again = app.root.getByRole("button", { name: /^Run \d+ requests?$/ });
  await expect(again).toBeVisible({ timeout: 20_000 });
  status = 500;
  await app.page.waitForTimeout(500);
  await again.click();
  await expect(again).toBeVisible({ timeout: 20_000 });
  await app.page.waitForTimeout(500);
  await app.page.keyboard.press("Control+k");
  await app.page.getByRole("option", { name: /Get person.*p\.csv/ }).first().click();
  await app.root.getByRole("button", { name: /Compare with/ }).click();
  const table = app.root.locator(".compare-body .results-scroll");
  await expect(table.locator("tbody tr.selected")).toContainText("1");
  await table.evaluate((el) => (el.scrollTop = 1500));
  await app.page.waitForTimeout(300);
  await table.locator("tbody tr:not(.compare-spacer)").nth(18).click();
  await app.page.waitForTimeout(300);
  expect.soft(await table.evaluate((el) => el.scrollTop), "a click leaves the table where it was").toBeGreaterThan(1000);
  await table.focus();
  await app.page.keyboard.press("End");
  await app.page.waitForTimeout(300);
  await expect.soft(table.locator("tbody tr.selected"), "End shows the last row").toBeInViewport();
  // A screen reader hears how long the table is, though only the rows in view are drawn.
  await expect.soft(app.root.locator(".compare-table")).toHaveAttribute("aria-rowcount", "81");
});

test("Send again is off when a variable has no value here, instead of sending its name", async ({ app, api }) => {
  api.on("GET /local/token", { status: 200, json: {} });
  api.on("GET /local/people/from-script", { status: 404, json: {} });
  const item = (id: string, name: string, url: string, postScript?: string) => ({ kind: "request", id, name, request: { id, name, method: "GET", url, params: [], headers: [], bodyType: "none", body: "", formBody: [], auth: { type: "none" }, postScript }, examples: [] });
  await app.open({ collections: [{ id: "c", name: "People", items: [item("a", "Get token", "{{baseUrl}}/token", "rr.vars.set('tok', 'from-script')"), item("b", "Use token", "{{baseUrl}}/people/{{tok}}")] }] as never });
  for (const name of ["Get token", "Use token"]) {
    await app.page.getByText(name, { exact: true }).first().click();
    await app.root.getByRole("button", { name: /^Send/ }).click();
    await expect.poll(() => api.calls.length).toBe(name === "Get token" ? 1 : 2);
  }
  await openRuns(app);
  await app.root.locator(".runs-row").first().click();
  await expect(app.root.locator(".runs-panel")).toContainText("{{tok}} has no value in this environment");
  await expect(app.root.locator(".runs-rerun-btn")).toBeDisabled();
});

test("a pinned run older than 30 days opens with its result and comparison message", async ({ app, api }) => {
  api.on("GET /local/people", { status: 404, json: { error: "No people found" } });
  await app.open();
  await app.page.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await openRuns(app);
  await expect(app.root.locator(".runs-row")).toHaveCount(1);

  await copyRun(app.page, { count: 1, daysAgo: 31, prefix: "older" });
  await app.page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("rest-runner-runs");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction("runs", "readwrite");
      const store = tx.objectStore("runs");
      const request = store.get("older-0");
      request.onsuccess = () => {
        const { trimAt: _trimAt, ...run } = request.result;
        store.put({ ...run, pinnedAt: new Date().toISOString() });
      };
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });

  await app.start();
  await openRuns(app);
  await filter(app, /Pinned/).click();
  await app.root.locator('[data-run-id="older-0"]').click();
  const panel = app.root.locator(".runs-panel");
  await expect(panel.getByText("Loading run details?")).toHaveCount(0);
  await app.shot("pinned-older-than-30-days");
  await expect(panel).toContainText("404");
  await expect(panel.getByRole("region", { name: "Since it last passed" }))
    .toContainText("This run is older than the 30-day comparison window.");
  await expect(panel.getByRole("button", { name: "Unpin", exact: true })).toBeVisible();

  // Refuse the comparison query for the recent run while leaving its detail readable.
  await app.page.evaluate(() => {
    const openCursor = IDBIndex.prototype.openCursor;
    IDBIndex.prototype.openCursor = function (query, direction) {
      if (this.name === "list" && query instanceof IDBKeyRange && String(query.lower?.[0]).startsWith("request:")) {
        throw new DOMException("Comparison unavailable", "UnknownError");
      }
      return openCursor.call(this, query, direction);
    };
  });
  await filter(app, "All").click();
  await app.root.locator('.runs-row:not([data-run-id="older-0"])').click();
  await expect(panel).toContainText("404");
  await expect(panel.getByRole("region", { name: "Since it last passed" }))
    .toContainText("The previous pass could not be read.");
});
