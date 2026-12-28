// The rows of a request when storage is slow or refuses, when a file replaces their request, and what Runs says of them later.
import type { Page } from "@playwright/test";
import { collections, expect, request, saved, test, type App } from "../check";
import { addRows, count, csvFile, ended, grid, openReport, row, sendRows } from "../sheet";

const CSV = "name,city\nann,Leeds\nbo,York\n";
const items = [saved(request("get-person", "{{baseUrl}}/people/{{name}}?city={{city}}", { name: "Get person" })), saved(request("list-people", "{{baseUrl}}/people", { name: "List people" }))];
const seed = { collections: [{ ...collections[0], items }] };
const unread = (app: App) => app.page.getByRole("alert").filter({ hasText: "The saved rows could not be read" });

async function withRows(app: App) {
  await app.open(seed);
  await app.openItem("Get person");
  await addRows(app, csvFile(CSV));
  await app.page.waitForTimeout(500);
}

/** From the next start on, the database of the rows opens this much later, or not at all until `heal`. */
const sheetsOpen = (page: Page, how: "late" | "broken") =>
  page.addInitScript((mode) => {
    const real = IDBFactory.prototype.open;
    let healed = false;
    Object.assign(window, { heal: () => (healed = true) });
    IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) {
      if (name !== "rest-runner-sheets" || healed) return real.call(this, name, version);
      if (mode === "broken") throw new DOMException("the disk said no", "UnknownError");
      const request = {} as Record<string, unknown>;
      const until = setInterval(() => {
        if (!healed) return;
        clearInterval(until);
        const opened = real.call(this, name, version);
        for (const event of ["onupgradeneeded", "onsuccess", "onerror", "onblocked"])
          (opened as unknown as Record<string, unknown>)[event] = (e: Event) => {
            for (const key of ["result", "error", "transaction"]) try { request[key] = (opened as unknown as Record<string, unknown>)[key]; } catch { /* Not there yet. */ }
            (request[event] as ((e: Event) => void) | undefined)?.(e);
          };
      }, 20);
      return request as unknown as IDBOpenDBRequest;
    };
  }, how);
const heal = (page: Page) => page.evaluate(() => (window as unknown as { heal: () => void }).heal());

test("rows that take long to read come in when they are there, and until then the request can be sent", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await withRows(app);
  await sheetsOpen(app.page, "late");
  await app.start();
  await expect(unread(app)).toContainText("did not open in time", { timeout: 10_000 });
  await expect(app.page.getByRole("grid")).toHaveCount(0);
  await app.shot("rows-late");
  await app.openItem("List people");
  await app.root.getByRole("button", { name: /^Send/ }).first().click();
  await expect.poll(() => api.calls).toEqual(["GET /local/people"]);
  // A file cannot take the place of rows that nobody has seen.
  await app.openItem("Get person");
  await heal(app.page);
  await expect(row(app, 2)).toBeVisible();
  await expect(unread(app)).toHaveCount(0);
  await expect(count(app)).toHaveText("2 rows");
});

test("rows that cannot be read say why, and Try again brings them", async ({ app }) => {
  await withRows(app);
  await sheetsOpen(app.page, "broken");
  await app.start();
  await expect(unread(app)).toContainText("the disk said no");
  await app.command("Add rows or a CSV");
  await expect(unread(app)).toContainText("Nothing was changed or deleted.");
  await app.page.getByRole("button", { name: "Try again" }).click();
  await expect(unread(app)).toContainText("the disk said no");
  await heal(app.page);
  await app.page.getByRole("button", { name: "Try again" }).click();
  await expect(row(app, 2)).toBeVisible();
});

test("a file that replaces a collection takes its rows away, and Undo brings them back", async ({ app }) => {
  await withRows(app);
  const file = { app: "rest-runner", version: 4, exportedAt: "", collections: seed.collections, environments: [], suites: [], flows: [] };
  await app.showSidebar();
  await app.sidebar.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  await dialog.locator("input[type=file]").setInputFiles({ name: "team.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
  await dialog.getByRole("button", { name: "Review" }).click();
  await dialog.getByText("Replace", { exact: true }).first().click();
  await dialog.getByRole("button", { name: /^Import \d/ }).click();
  await expect(dialog).toContainText('Removed the rows of "Get person". The file has none for it.');
  await app.shot("rows-replaced");
  await expect(row(app, 1)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Undo import" }).click();
  await app.page.keyboard.press("Escape");
  await app.openItem("Get person");
  await expect(row(app, 2)).toBeVisible();
  await app.start();
  await expect(row(app, 2)).toBeVisible();
});

test("the first import says that its rows cannot be stored, and leaves nothing of the file behind", async ({ app }) => {
  await app.open({ collections: [], environments: [], more: { onboarded: null } });
  const sheet = { requestId: "get-person", source: null, columns: [{ name: "name", saved: true }], captures: [], options: {}, rows: [["ann"], ["bo"]] };
  const file = { app: "rest-runner", version: 8, exportedAt: "", collections: seed.collections, environments: [], suites: [], flows: [], sheets: [sheet] };
  await app.page.evaluate(() => {
    const real = IDBObjectStore.prototype.put;
    Object.assign(window, { heal: () => (IDBObjectStore.prototype.put = real) });
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("made up", "QuotaExceededError");
    };
  });
  const choose = () => app.page.locator(".first-run input[type=file]").setInputFiles({ name: "team.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
  await choose();
  await expect(app.page.getByRole("alert")).toContainText("Could not import team.json: there is no room for its rows on this computer");
  expect(await app.stored("collections")).toEqual([]);
  await heal(app.page);
  await choose();
  await expect(app.page.locator(".first-run-card")).toHaveCount(0);
  await app.openItem("Get person");
  await expect(row(app, 2)).toBeVisible();
});

test("Compare matches the same file when it is loaded again, and does not match rows that were replaced by others", async ({ app, api }) => {
  let status = 200;
  for (const name of ["ann", "bo", "cy"]) api.on(`GET /local/people/${name}`, () => ({ status, json: {} }));
  await withRows(app);
  await sendRows(app).click();
  await ended(app);
  await addRows(app, csvFile(CSV));
  status = 500;
  await sendRows(app).click();
  await expect(count(app)).toHaveText("0 of 2 passed");
  await openReport(app);
  await app.root.getByRole("button", { name: /Compare with/ }).click();
  await expect(app.root.locator(".compare-table .pill", { hasText: "Regression" })).toHaveCount(2);
  await expect(app.root).not.toContainText("not matched");
  await app.root.getByRole("button", { name: "Back to run" }).click();
  await app.root.getByRole("button", { name: /Back to request/ }).click();
  await addRows(app, csvFile("name,city\nbo,Leeds\ncy,York\n"));
  await sendRows(app).click();
  await expect(count(app)).toHaveText("0 of 2 passed");
  await openReport(app);
  await app.root.getByRole("button", { name: /Compare with/ }).click();
  await expect(app.root).toContainText("The rows were replaced between these runs, so they are not matched.");
  await expect(app.root.locator(".compare-table tbody tr:not(.compare-spacer)")).toHaveCount(4);
  await app.shot("compare-replaced");
});

test("a value that is not saved is not in Runs either: the run names it, and is not sent again without it", async ({ app, api }) => {
  for (const [name, city] of [["ann", "Leeds"], ["bo", "York"]]) api.on(`GET /local/people/${name}`, { status: 500, json: { error: `no ${city}` } });
  await withRows(app);
  await grid(app).getByRole("button", { name: "Column city", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Do not save its values" }).click();
  await sendRows(app).click();
  await expect(count(app)).toHaveText("0 of 2 passed");
  await app.page.waitForTimeout(800);
  await openReport(app);
  await expect(app.root.locator(".run-explorer")).toContainText("Not kept in saved runs");
  await expect(app.root.locator(".run-explorer")).not.toContainText("Leeds");
  await app.shot("not-kept");
  api.calls.length = 0;
  await app.goTo("Runs");
  await app.root.locator(".runs-row").first().click();
  await expect(app.root.locator(".runs-panel")).toContainText("2 rows are not sent, because values were not kept (secrets, or columns that are not saved): row 1 (city), row 2 (city).");
  await expect(app.root.locator(".runs-panel .runs-rerun-btn").first()).toHaveAttribute("aria-disabled", "true");
  await app.start();
  await app.goTo("Library");
  await expect(app.page.locator(".rs-notices")).toContainText("Row 1 needs city again");
  expect(api.calls).toEqual([]);
});
