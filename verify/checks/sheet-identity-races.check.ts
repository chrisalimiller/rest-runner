import type { Page } from "@playwright/test";
import { collections, expect, request, saved, test } from "../check";
import { addRows, count, csvFile, row, sendRows, verdict } from "../sheet";

const item = saved(request("get-person", "{{baseUrl}}/people/{{name}}", { name: "Get person" }));
const seed = { collections: [{ ...collections[0], items: [item] }] };
const importWithoutRows = {
  app: "rest-runner",
  version: 8,
  exportedAt: "",
  collections: seed.collections,
  environments: [],
  suites: [],
  flows: [],
};

async function openWithRows(app: Parameters<typeof addRows>[0]) {
  await app.open(seed);
  await app.openItem("Get person");
  await addRows(app, csvFile("name\nann\nbo"));
}

async function importReplacingRows(app: Parameters<typeof addRows>[0]) {
  await app.showSidebar();
  await app.sidebar.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  await dialog.locator("input[type=file]").setInputFiles({
    name: "empty-rows.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(importWithoutRows)),
  });
  await dialog.getByRole("button", { name: "Review" }).click();
  await dialog.getByText("Replace", { exact: true }).first().click();
  await dialog.getByRole("button", { name: /^Import \d/ }).click();
  await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
  return dialog;
}

/** Hold one saved-run read until the test releases it; optionally fail it once. */
async function controlNextSavedRunRead(page: Page, mode: "hold" | "fail-once") {
  await page.addInitScript((readMode) => {
    const original = IDBObjectStore.prototype.getAll;
    let used = false;
    let releaseRead: (() => void) | undefined;
    let markWaiting: (() => void) | undefined;
    const waiting = new Promise<void>((resolve) => { markWaiting = resolve; });
    Object.assign(window, {
      waitForSavedRunRead: () => waiting,
      releaseSavedRunRead: () => releaseRead?.(),
    });
    IDBObjectStore.prototype.getAll = function (...args: Parameters<IDBObjectStore["getAll"]>) {
      const req = original.apply(this, args);
      if (this.transaction.db.name !== "rest-runner-runs" || this.name !== "pieces" || used) return req;
      used = true;
      const gate = new Promise<void>((resolve) => { releaseRead = resolve; });
      let success: ((this: IDBRequest, ev: Event) => unknown) | null = null;
      Object.defineProperty(req, "onsuccess", {
        configurable: true,
        get: () => success,
        set: (handler: typeof success) => { success = handler; },
      });
      req.addEventListener("success", () => {
        const handler = success;
        success = null;
        markWaiting?.();
        if (readMode === "fail-once") {
          Object.defineProperty(req, "error", { configurable: true, value: new DOMException("synthetic temporary read failure", "UnknownError") });
          req.dispatchEvent(new Event("error"));
          return;
        }
        void gate.then(() => handler?.call(req, new Event("success")));
      }, { once: true });
      return req;
    };
  }, mode);
}

const waitForRead = (page: Page) => page.evaluate(() => (window as unknown as { waitForSavedRunRead: () => Promise<void> }).waitForSavedRunRead());
const releaseRead = (page: Page) => page.evaluate(() => (window as unknown as { releaseSavedRunRead: () => void }).releaseSavedRunRead());
const savedSheetState = (page: Page) => page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("rest-runner-runs");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const tx = db.transaction(["runs", "pieces", "listings"], "readonly");
  const values = await Promise.all(["runs", "pieces", "listings"].map((name) => new Promise<unknown[]>((resolve, reject) => {
    const req = tx.objectStore(name).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  })));
  db.close();
  return { runs: values[0], pieces: values[1], listings: values[2] };
});

test("a delayed saved result read stays tied to its sheet through import and Undo", async ({ app, api }) => {
  api.on("GET /local/people/ann", { json: { person: "Ann" } });
  api.on("GET /local/people/bo", { json: { person: "Bo" } });
  await openWithRows(app);
  await sendRows(app).click();
  await expect(count(app)).toHaveText("2 of 2 passed");
  app.proof("sheet-results-before-restore", {
    persisted: await savedSheetState(app.page),
    visible: { row1: await verdict(app, 1).innerText(), row2: await verdict(app, 2).innerText() },
  });

  await controlNextSavedRunRead(app.page, "hold");
  await app.start();
  await app.openItem("Get person");
  await waitForRead(app.page);
  const dialog = await importReplacingRows(app);
  await expect(row(app, 1)).toHaveCount(0);
  await app.shot("saved-read-while-import-empty");
  await dialog.getByRole("button", { name: "Undo import" }).click();
  await app.page.keyboard.press("Escape");
  await expect(row(app, 2)).toBeVisible();
  await releaseRead(app.page);
  await expect(verdict(app, 1)).toHaveText("Passed");
  await expect(verdict(app, 2)).toHaveText("Passed");
  app.proof("sheet-results-after-restore", {
    persisted: await savedSheetState(app.page),
    visible: { row1: await verdict(app, 1).innerText(), row2: await verdict(app, 2).innerText() },
  });
  await app.shot("saved-read-after-import-undo");
});

test("a transient saved-result read failure can be retried without reopening", async ({ app, api }) => {
  api.on("GET /local/people/ann", { json: { person: "Ann" } });
  api.on("GET /local/people/bo", { json: { person: "Bo" } });
  await openWithRows(app);
  await sendRows(app).click();
  await expect(count(app)).toHaveText("2 of 2 passed");

  await controlNextSavedRunRead(app.page, "fail-once");
  await app.start();
  await app.openItem("Get person");
  await waitForRead(app.page);
  await expect(row(app, 1)).toBeVisible();
  await expect(verdict(app, 1)).toBeEmpty();
  await app.shot("saved-read-transient-failure");
  const notice = app.page.getByRole("alert").filter({ hasText: /saved.*result|read.*result/i });
  await expect(notice).toBeVisible();
  await app.shot("saved-read-retry-notice");
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(verdict(app, 1)).toHaveText("Passed");
  await app.shot("saved-read-recovered-on-reopen");
});

test("a run that finishes after replacement rows are created does not mark them with its result", async ({ app, api }) => {
  api.on("GET /local/people/ann", { json: { person: "Old Ann" }, delayMs: 3000 });
  api.on("GET /local/people/bo", { json: { person: "Old Bo" }, delayMs: 3000 });
  await openWithRows(app);
  await sendRows(app).click();
  await expect.poll(() => api.calls.length).toBe(2);

  const dialog = await importReplacingRows(app);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row(app, 1)).toHaveCount(0);
  await addRows(app, csvFile("name\nnew-person", "new.csv"));
  await expect(row(app, 1)).toBeVisible();
  await expect(verdict(app, 1)).toBeEmpty();
  await expect(sendRows(app)).toHaveAttribute("aria-label", "Stop");
  await app.shot("new-sheet-before-old-run-finishes");

  await expect(sendRows(app)).toHaveAttribute("aria-label", /^Send/, { timeout: 10_000 });
  await expect(app.page.getByText("2 of 2 rows passed.", { exact: true })).toHaveCount(0);
  await expect(verdict(app, 1)).toBeEmpty();
  await expect(row(app, 1)).toContainText("new-person");
  await app.shot("new-sheet-after-old-run-finishes");
});

test("Stop cancels the old run after replacement rows are created", async ({ app, api }) => {
  api.on("GET /local/people/ann", { json: {}, delayMs: 10000 });
  api.on("GET /local/people/bo", { json: {}, delayMs: 10000 });
  await openWithRows(app);
  await sendRows(app).click();
  await expect.poll(() => api.calls.length).toBe(2);
  const dialog = await importReplacingRows(app);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await addRows(app, csvFile("name\nnew-person", "new.csv"));
  await expect(sendRows(app)).toHaveAttribute("aria-label", "Stop");
  await sendRows(app).click();
  await expect(sendRows(app)).toHaveAttribute("aria-label", /^Send/, { timeout: 5000 });
  await expect(verdict(app, 1)).toBeEmpty();
  await expect(row(app, 1)).toContainText("new-person");
});
