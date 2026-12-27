// The list of uses beside large saved suite runs: ten of 10,000 rows each, and 200 suites that use one request.
import type { Collection } from "../../src/lib/collections";
import type { KeyedItem, StoredListing, StoredPiece, StoredRun } from "../../src/lib/runs/record";
import type { CaseResult } from "../../src/lib/testing/types";
import { expect, request, saved, suite, test, type App, type Seed } from "../measure";

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const linked = (id: string, requestId: string) => ({ id, name: id, enabled: true, request: { kind: "linked", requestId, overrides: {} }, preScript: "", postScript: "", assertions: [] });
const names = ["one", "two", "three", "many", "plain"];
const collections: Collection[] = [{ id: "c", name: "Calls", items: names.map((n) => saved(request(n, `{{baseUrl}}/${n}`, { name: `Request ${n}` }))) }];
const row = (app: App) => app.root.getByRole("region", { name: "Where this request is used" }).getByRole("listitem");

/** Ten saved runs of 10,000 rows for each saved suite run, made of the case result the app saved itself. */
function tenLargeRuns(app: App, rows = 10_000) {
  return app.page.evaluate(async (rows) => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))));
    const db = await result(indexedDB.open("rest-runner-runs"));
    const stores = ["runs", "pieces", "listings"];
    const read = db.transaction(stores);
    const [runs, pieces, listings] = (await Promise.all(stores.map((s) => result(read.objectStore(s).getAll())))) as [StoredRun[], StoredPiece[], StoredListing[]];
    for (const run of runs.filter((r) => r.summary.subject.kind === "suite")) {
      const own = pieces.filter((p) => p.runId === run.id).sort((a, b) => a.seq - b.seq);
      const { item } = (JSON.parse(new TextDecoder().decode(own[1].json)) as KeyedItem[])[0] as { item: CaseResult };
      const parts = Array.from({ length: Math.ceil(rows / 500) }, (_, p) => new TextEncoder().encode(JSON.stringify(Array.from({ length: Math.min(500, rows - p * 500) }, (_, i) => {
        const at = p * 500 + i;
        return { key: `case:each:${at}:0:${item.caseId}`, item: { ...item, iteration: at, rowIndex: at } };
      }))));
      const size = parts.reduce((sum, p) => sum + p.byteLength, 0);
      for (let n = 0; n < 10; n++) {
        const id = `${run.id}-${n}`;
        const startedAt = new Date(Date.parse(run.startedAt) - (n + 1) * 60_000).toISOString();
        const tx = db.transaction(stores, "readwrite");
        const written = new Promise<void>((resolve, reject) => ((tx.oncomplete = () => resolve()), (tx.onabort = () => reject(tx.error))));
        tx.objectStore("runs").put({ ...run, id, startedAt, keptFrom: startedAt, trimAt: startedAt, bytes: size, nextSeq: parts.length + 1, summary: { ...run.summary, id, startedAt } });
        tx.objectStore("pieces").put({ ...own[0], runId: id });
        parts.forEach((json, i) => tx.objectStore("pieces").put({ ...own[1], runId: id, seq: i + 1, json }));
        for (const l of listings.filter((x) => x.runId === run.id)) tx.objectStore("listings").put({ ...l, runId: id, row: { ...(l.row as object), id, startedAt }, lists: l.lists.map(([list, , , step]) => [list, startedAt, id, step]) });
        await written;
      }
    }
    db.close();
  }, rows);
}

test("ten runs of 10,000 rows do not hold the page up when a request opens", async ({ app, api, measure }) => {
  test.setTimeout(240_000);
  for (const n of names) api.on(`GET /local/${n}`, { json: { name: "Grace Example" } });
  // The second case was added after the last run, so every run is looked through for it.
  const suites = names.slice(0, 3).map((n) => ({ ...suite(n, `Suite ${n}`, []), cases: [linked(`${n}-case`, n)] })) as unknown as NonNullable<Seed["suites"]>;
  await app.open({ collections, suites, more: { expanded: ["c"] } });
  for (const n of names.slice(0, 3)) {
    await app.openItem(`Suite ${n}`);
    const run = app.root.getByRole("button", { name: "Run suite" });
    await run.click();
    await expect.poll(() => api.calls.filter((c) => c === `GET /local/${n}`).length).toBe(1);
    await expect(run).toBeEnabled();
  }
  await tenLargeRuns(app);
  await app.page.evaluate((s) => localStorage.setItem("rest-runner.test-suites", s), JSON.stringify(suites.map((s) => ({ ...s, cases: [...s.cases, linked(`${s.id}-new`, s.id)] }))));
  await app.start();
  let turn = 0;
  await measure("open a request used beside ten large runs", {
    times: 2,
    reset: async () => {
      await app.openItem("Request plain");
      await expect(row(app)).toHaveCount(0);
    },
    run: () => app.openItem(`Request ${names[turn++]}`),
    done: () => document.querySelectorAll(".where-used-result").length === 2,
    limits: { ms: 900, longTaskMs: 150 },
  });
});

test("200 suites that use one request, each with a saved run", async ({ app, api, measure }) => {
  test.setTimeout(240_000);
  api.on("GET /local/many", { json: { name: "Grace Example" } });
  const suites = range(200).map((n) => ({ ...suite(`s${n}`, `Suite ${n}`, []), cases: [linked(`s${n}-case`, "many")] })) as unknown as NonNullable<Seed["suites"]>;
  await app.open({ collections, suites, more: { expanded: ["c"] } });
  await app.openItem(/^.*Suite 0$/);
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect.poll(() => api.calls.length).toBe(1);
  await expect(app.root.getByRole("button", { name: "Run suite" })).toBeEnabled();
  // The same run for every other suite.
  await app.page.evaluate(async () => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))));
    const db = await result(indexedDB.open("rest-runner-runs"));
    const stores = ["runs", "pieces", "listings"];
    const read = db.transaction(stores);
    const [[run], pieces, [listing]] = (await Promise.all(stores.map((s) => result(read.objectStore(s).getAll())))) as [StoredRun[], StoredPiece[], StoredListing[]];
    const tx = db.transaction(stores, "readwrite");
    const written = new Promise<void>((resolve, reject) => ((tx.oncomplete = () => resolve()), (tx.onabort = () => reject(tx.error))));
    for (let n = 1; n < 200; n++) {
      const id = `${run.id}-${n}`;
      const mine = (json: Uint8Array) => new TextEncoder().encode(new TextDecoder().decode(json).replaceAll("s0-case", `s${n}-case`));
      tx.objectStore("runs").put({ ...run, id, summary: { ...run.summary, id } });
      for (const p of pieces) tx.objectStore("pieces").put({ ...p, runId: id, json: mine(p.json) });
      tx.objectStore("listings").put({ ...listing, runId: id, row: { ...(listing.row as object), id, suiteId: `s${n}` }, lists: listing.lists.map(([list, at, , step]) => [list === "suite" ? list : `suite:s${n}`, at, id, step]) });
    }
    await written;
    db.close();
  });
  await app.start();
  await app.openItem("Request many");
  await expect(app.root.locator(".where-used-result")).toHaveCount(200);
  await measure("open a request with 200 uses again", {
    times: 5,
    reset: async () => {
      await app.openItem("Request plain");
      await expect(row(app)).toHaveCount(0);
    },
    run: () => app.openItem("Request many"),
    done: () => document.querySelectorAll(".where-used-result").length === 200,
    limits: { ms: 500, longTaskMs: 150 },
  });
});
