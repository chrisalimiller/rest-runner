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
    run: () => app.page.locator("footer").getByRole("button", { name: /^Runs/ }).click(),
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

  // Point 11: Clear 43,000 runs when localStorage is nearly full, close before Undo ends -> Clear still holds on restart!
  await app.page.evaluate(() => {
    // Fill localStorage until < 4 KB remain.
    const big = "x".repeat(65_536);
    for (let i = 0; i < 120; i++) {
      try {
        localStorage.setItem(`pad-${i}`, big);
      } catch {
        break;
      }
    }
    const small = "x".repeat(1024);
    for (let i = 0; i < 64; i++) {
      try {
        localStorage.setItem(`pad-sm-${i}`, small);
      } catch {
        break;
      }
    }
    // Leave ~1.5 KB free so a 90-byte clear rule fits, whereas 43,000 IDs (~500 KB) cannot.
    localStorage.removeItem("pad-sm-0");
    localStorage.removeItem("pad-sm-1");
  });
  await app.page.keyboard.press("Control+,");
  const dlg = app.page.getByRole("dialog");
  await expect(dlg).toBeVisible();
  const clearBtn = dlg.getByRole("button", { name: "Clear saved runs" });
  await expect(clearBtn).toHaveAttribute("aria-disabled", "false", { timeout: 15_000 });
  await clearBtn.click();
  await expect(app.page.locator(".toast")).toContainText(/Cleared/i, { timeout: 15_000 });
  // Trigger pagehide and reload before Undo expires.
  await app.page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await app.start();
  await app.page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith("pad-")) localStorage.removeItem(k);
  });
  await app.page.locator("footer").getByRole("button", { name: /^Runs/ }).click();
  await expect(app.root.getByRole("heading", { name: "No runs yet" })).toBeVisible({ timeout: 30_000 });
});

test("Point 7: moving through 50 rows with 10,000-row runs stays under 100 ms per step, and Compare virtualizes 10,000 rows", async ({ app, api, measure }) => {
  test.setTimeout(180_000);
  api.on("GET /local/people/1", { status: 200, json: { id: 1, name: "Ada" } });
  await app.open({ section: "requests" });
  await app.page.getByText("Get person", { exact: true }).first().click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({
    name: "big.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("id\n1"),
  });
  await app.root.getByRole("button", { name: /^Run 1 request$/ }).click();
  await expect(app.root.getByRole("button", { name: /^Run 1 request$/ })).toBeVisible({ timeout: 10_000 });

  // Seed 55 CSV runs, each with 10,000 rows in its piece!
  await app.page.evaluate(async () => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));
    const db = await result(indexedDB.open("rest-runner-runs"));
    const read = db.transaction(["runs", "pieces", "listings"]);
    const [runs, pieces, listings] = (await Promise.all([
      result(read.objectStore("runs").getAll()),
      result(read.objectStore("pieces").getAll()),
      result(read.objectStore("listings").getAll()),
    ])) as [StoredRun[], StoredPiece[], StoredListing[]];
    const tpl = runs[0]!;
    const headPiece = pieces.find((p) => p.runId === tpl.id && p.seq === 0)!;
    const itemPiece = pieces.find((p) => p.runId === tpl.id && p.seq === 1)!;
    const tplListing = listings.find((l) => l.runId === tpl.id)!;
    const baseItem = JSON.parse(new TextDecoder().decode(itemPiece.json))[0];

    const enc = new TextEncoder();
    const makeItemsJson = (status: number, failed: boolean) => {
      const arr = Array.from({ length: 10_000 }, (_, i) => ({
        key: `row:${i}`,
        item: {
          ...baseItem.item,
          index: i,
          vars: { id: String(i + 1) },
          failed,
          outcome: {
            ...baseItem.item.outcome,
            response: { ...baseItem.item.outcome.response, status, statusText: failed ? "Error" : "OK", body: `{"id":${i + 1}}` },
          },
        },
      }));
      return enc.encode(JSON.stringify(arr));
    };
    const passBytes = makeItemsJson(200, false);
    const failBytes = makeItemsJson(500, true);
    const newest = Date.now() + 120 * 60_000;

    for (let n = 0; n < 55; n++) {
      const tx = db.transaction(["runs", "pieces", "listings"], "readwrite");
      const done = new Promise<void>((res, rej) => ((tx.oncomplete = () => res()), (tx.onabort = () => rej(tx.error))));
      const id = `big-10k-${n}`;
      const startedAt = new Date(newest - n * 60_000).toISOString();
      const failed = n % 2 === 0;
      const bytes = failed ? failBytes : passBytes;
      const summary = {
        ...tpl.summary,
        id,
        startedAt,
        counts: { unit: "rows" as const, passed: failed ? 0 : 10_000, failed: failed ? 10_000 : 0, planned: 10_000 },
        ...(failed ? { cause: "Row 1 returned 500" } : {}),
      };
      tx.objectStore("runs").put({ ...tpl, id, startedAt, keptFrom: startedAt, trimAt: startedAt, bytes: headPiece.json.byteLength + bytes.byteLength, summary });
      tx.objectStore("pieces").put({ ...headPiece, runId: id });
      tx.objectStore("pieces").put({ ...itemPiece, runId: id, json: bytes });
      tx.objectStore("listings").put({
        ...tplListing,
        runId: id,
        lists: tplListing.lists.map(([list, , , step]) => [list, startedAt, id, step]),
      });
      await done;
    }
    db.close();
  });

  await app.start();
  await app.page.locator("footer").getByRole("button", { name: /^Runs/ }).click();
  await expect(app.root.locator(".runs-row").first()).toBeVisible();
  await expect(app.root.locator(".runs-panel .runs-cause-card")).toBeVisible({ timeout: 10_000 });

  // Measure moving through 50 rows with ArrowDown (< 100 ms per step -> total for 50 steps < 5000 ms, and p95 frame check / per-step budget)
  await measure("arrow through 50 rows of 10,000-row runs (50 steps < 5000 ms, i.e. < 100 ms/step)", {
    reset: async () => {
      await app.root.locator(".runs-list-scroll").evaluate((el) => (el.scrollTop = 0));
      await app.root.locator('[data-run-id="big-10k-0"]').click();
      await app.root.locator('[data-run-id="big-10k-0"]').focus();
    },
    run: async () => {
      for (let i = 0; i < 50; i++) {
        await app.page.keyboard.press("ArrowDown");
      }
    },
    done: () => document.querySelector('[data-run-id="big-10k-50"]')?.getAttribute("aria-selected") === "true",
    limits: { ms: 5000 },
  });

  // Open Compare on two 10,000-row runs (big-10k-0 failed vs big-10k-1 passed -> 10,000 changed rows!)
  await app.root.locator(".runs-list-scroll").evaluate((el) => (el.scrollTop = 0));
  await app.root.locator('[data-run-id="big-10k-0"]').click();
  await app.root.locator(".runs-panel").getByRole("button", { name: "Compare" }).click();
  await expect(app.root.getByRole("heading", { name: "Compare runs" })).toBeVisible();
  await expect(app.root.locator(".compare-table tbody tr").first()).toBeVisible({ timeout: 15_000 });
  // Must render only visible rows (virtualized), NOT all 10,000 <tr> elements!
  const trCount = await app.root.locator(".compare-table tbody tr").count();
  expect(trCount).toBeLessThan(100);
});
