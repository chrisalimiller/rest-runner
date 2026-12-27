// Runs page speed with 43,000 summaries (a flow running every minute for 30 days):
// first list under 500 ms, a filter or a letter in search under 100 ms, scrolling with 95th percentile frame under 33 ms.
import type { Page } from "@playwright/test";
import type { StoredListing, StoredPiece, StoredRun } from "../../src/lib/runs/record";
import { assertion, expect, suite, test, testCase } from "../measure";

const TOTAL_RUNS = 43_000;

/** Seeds 43,000 realistic summaries into rest-runner-runs using one real saved run as template. */
async function seed43kRuns(page: Page) {
  await page.evaluate(async (total) => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));
    const db = await result(indexedDB.open("rest-runner-runs"));
    const read = db.transaction(["runs", "pieces", "listings"]);
    const [runs, pieces, listings] = (await Promise.all([
      result(read.objectStore("runs").getAll()),
      result(read.objectStore("pieces").getAll()),
      result(read.objectStore("listings").getAll()),
    ])) as [StoredRun[], StoredPiece[], StoredListing[]];
    const template = runs[0]!;
    const templatePieces = pieces.filter((p) => p.runId === template.id);
    const templateListing = listings.find((l) => l.runId === template.id)!;

    const newest = Date.now() + 60_000;
    const chunk = 1000;
    for (let i = 0; i < total; i += chunk) {
      const tx = db.transaction(["runs", "pieces", "listings"], "readwrite");
      const done = new Promise<void>((res, rej) => ((tx.oncomplete = () => res()), (tx.onabort = () => rej(tx.error))));
      const runStore = tx.objectStore("runs");
      const pieceStore = tx.objectStore("pieces");
      const listStore = tx.objectStore("listings");
      const end = Math.min(total, i + chunk);
      for (let n = i; n < end; n++) {
        const id = `bulk-${n}`;
        const startedAt = new Date(newest - n * 60_000).toISOString();
        const failed = n % 7 === 0;
        const name = n % 5 === 1 ? "Echo nightly" : "Status ping";
        const summary = {
          ...template.summary,
          id,
          startedAt,
          subject: { ...template.summary.subject, name },
          counts: { ...template.summary.counts, passed: failed ? 0 : 1, failed: failed ? 1 : 0 },
          ...(failed ? { cause: "Check failed" } : {}),
        };
        runStore.put({ ...template, id, startedAt, keptFrom: startedAt, trimAt: startedAt, summary });
        // Only write pieces & listings for the newest 100 so seeding 43k summaries finishes in ~2 s; list never reads pieces anyway.
        if (n < 100) {
          for (const p of templatePieces) pieceStore.put({ ...p, runId: id });
          listStore.put({
            ...templateListing,
            runId: id,
            lists: templateListing.lists.map(([list, , , step]) => [list, startedAt, id, step]),
          });
        }
      }
      await done;
    }
    db.close();
  }, TOTAL_RUNS);
}

test("43,000 summaries: first list < 500 ms, filter < 100 ms, search < 100 ms, scroll p95 < 33 ms", async ({ app, api, measure }) => {
  test.setTimeout(180_000);
  api.on("GET /local/people", { status: 200, json: [{ id: 1 }] });
  const s = suite("s-perf", "Health ping", [testCase("c1", "Ping", "{{baseUrl}}/people", [assertion("a1", "status", "", "eq", "200")])]);
  await app.open({ section: "testing", suites: [s], more: { "test-open-suite": "s-perf" } });
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible({ timeout: 10_000 });
  await seed43kRuns(app.page);

  // 1. First list under 500 ms (and virtualized so DOM holds < 100 rows)
  await measure("first list with 43,000 summaries", {
    reset: async () => {
      await app.page.evaluate(() => localStorage.setItem("rest-runner.section", JSON.stringify("testing")));
      await app.start();
    },
    run: () => app.page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /^Runs/ }).click(),
    done: () => document.querySelectorAll(".runs-row").length > 5,
    count: ".runs-row",
    limits: { ms: 500, elements: 100 },
  });

  // 2. Filter click under 100 ms
  await measure("filter Failed with 43,000 summaries", {
    reset: async () => {
      await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "All", exact: true }).click();
      await expect(app.root.locator(".runs-row").first()).toBeVisible();
    },
    run: () => app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "Failed" }).click(),
    done: () => {
      const btn = document.querySelector('.runs-filter-btn[aria-pressed="true"]');
      return btn?.textContent?.trim() === "Failed" && document.querySelectorAll(".runs-row").length > 0;
    },
    limits: { ms: 100 },
  });

  // 3. A letter in search under 100 ms
  const search = app.root.getByRole("searchbox", { name: "Search runs" });
  await measure("a letter in search with 43,000 summaries", {
    reset: async () => {
      await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "All", exact: true }).click();
      await search.fill("");
      await expect(app.root.locator(".runs-row").first()).toContainText("Status ping");
      await search.focus();
    },
    run: () => app.page.keyboard.type("y"),
    done: () => {
      const first = document.querySelector(".runs-row .runs-name");
      return first !== null && first.textContent === "Echo nightly";
    },
    limits: { ms: 100 },
  });

  // 4. Scrolling with 95th percentile frame under 33 ms
  await measure("scroll runs list with 43,000 summaries", {
    reset: async () => {
      await search.fill("");
      await app.root.locator(".runs-list-scroll").evaluate((el) => {
        el.scrollTop = 0;
      });
    },
    run: () =>
      app.root.locator(".runs-list-scroll").evaluate(async (box) => {
        const bottom = Math.min(box.scrollHeight - box.clientHeight, 12_000);
        if (bottom <= 0) throw new Error("The runs list did not overflow to scroll.");
        for (let i = 0; i <= 60; i++) {
          box.scrollTop = (bottom * i) / 60;
          await new Promise(requestAnimationFrame);
        }
        box.scrollTop = 0;
      }),
    limits: { frameMs: 33 },
  });
});
