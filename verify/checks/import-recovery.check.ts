import { expect, test } from "../check";

const RECOVERY_DB = "rest-runner-import-recovery";
const RECOVERY_STORE = "journal";
const SUITES_KEY = "rest-runner.test-suites";
const FLOWS_KEY = "rest-runner.flows";
const ENVIRONMENTS_KEY = "rest-runner.environments";

test("blocks startup on unresolved import recovery journal and recovers on retry", async ({ app }) => {
  await app.open({
    collections: [],
    environments: [
      { id: "e-dev", name: "Dev", vars: [{ id: "v1", key: "token", value: "made-up-secret", enabled: true, secret: true }] },
    ],
    suites: [{ id: "s-before", name: "Suite before", description: "", cases: [], options: { mode: "sequential", concurrency: 1, delayMs: 0, repeat: 1, stopOnFailure: false, httpErrorsFail: true, scriptTimeoutMs: 5000 } }],
    flows: [],
    tools: [],
  });

  // Simulate a prior failed import + failed rollback:
  // 1) localStorage already has the partial new suite ("Unexpected suite").
  // 2) IndexedDB has the durable secret-free before-snapshot journal.
  const beforeSuitesText = await app.page.evaluate((key) => localStorage.getItem(key), SUITES_KEY);
  await app.page.evaluate(
    async ({ dbName, storeName, suitesKey, flowsKey, envKey, beforeSuites }) => {
      const partial = [{ id: "s-bad", name: "Unexpected suite", description: "", cases: [], options: { mode: "sequential", concurrency: 1, delayMs: 0, repeat: 1, stopOnFailure: false, httpErrorsFail: true, scriptTimeoutMs: 5000 } }];
      localStorage.setItem(suitesKey, JSON.stringify(partial));
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName, { keyPath: "id" });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).put({
          id: "active",
          txnId: "txn-check-1",
          phase: "failed-rollback",
          op: "import",
          createdAt: "2026-12-28T12:00:00.000Z",
          reason: "local storage is full; rollback failed for rest-runner.test-suites",
          failedKeys: [suitesKey],
          auxiliaryNotes: [],
          snapshots: {
            [suitesKey]: beforeSuites,
            [flowsKey]: "[]",
            [envKey]: JSON.stringify([{ id: "e-dev", name: "Dev", vars: [{ id: "v1", key: "token", value: "", enabled: true, secret: true }] }]),
          },
        });
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    },
    { dbName: RECOVERY_DB, storeName: RECOVERY_STORE, suitesKey: SUITES_KEY, flowsKey: FLOWS_KEY, envKey: ENVIRONMENTS_KEY, beforeSuites: beforeSuitesText },
  );

  // Refuse localStorage writes for SUITES_KEY across reload so startup recovery stays blocked.
  await app.page.addInitScript((key) => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === key && (window as { __rrBlockSuites?: boolean }).__rrBlockSuites !== false) {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      return orig.call(this, k, v);
    };
  }, SUITES_KEY);

  await app.page.reload();
  await expect(app.page.getByRole("heading", { name: "Recovery needed" })).toBeVisible();
  await expect(app.page.getByText(/Keys still waiting to be restored: rest-runner\.test-suites/)).toBeVisible();
  await expect(app.page.getByText("Unexpected suite")).toHaveCount(0);
  await app.shot("import-recovery-blocked");

  // Confirm no secret value landed in the journal.
  const journalJson = await app.page.evaluate(async ({ dbName, storeName }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const rec = await new Promise<unknown>((resolve, reject) => {
      const get = db.transaction(storeName, "readonly").objectStore(storeName).get("active");
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    db.close();
    return JSON.stringify(rec ?? null);
  }, { dbName: RECOVERY_DB, storeName: RECOVERY_STORE });
  expect(journalJson).not.toContain("made-up-secret");

  // Allow writes again and retry recovery -> restores "Suite before", clears journal, opens workspace.
  await app.page.evaluate(() => {
    (window as { __rrBlockSuites?: boolean }).__rrBlockSuites = false;
  });
  await app.page.getByRole("button", { name: "Retry recovery" }).click();
  await expect(app.page.getByRole("heading", { name: "Recovery needed" })).toHaveCount(0);
  const restoredSuites = await app.page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]") as { name: string }[], SUITES_KEY);
  expect(restoredSuites.map((s) => s.name)).toEqual(["Suite before"]);
  await app.shot("import-recovery-restored");
});
