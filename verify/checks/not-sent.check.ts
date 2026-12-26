import { readFileSync } from "node:fs";
import type { Locator } from "@playwright/test";
import { API, expect, request, saved, test } from "../check";

const csv = (ids: string[]) => ({ name: "orders.csv", mimeType: "text/csv", buffer: Buffer.from(["id", ...ids].join("\n")) });
const text = async (part: Locator) => (await part.innerText()).replace(/\s+/g, " ");
const slow = { json: {}, delayMs: 4000 };

test("a stopped run with a row that could not be prepared counts only that row as not sent", async ({ app, api }) => {
  // Row 1 is answered, row 2 cannot be prepared, rows 3 to 5 are with the server and rows 6 to 8 never start.
  api.on("POST /local/graphql", () => (api.calls.length === 1 ? { json: { data: {} } } : slow));
  await app.open({
    collections: [{ id: "c", name: "Orders", items: [saved(request("o", "{{baseUrl}}/graphql", { name: "Create order", method: "POST", bodyMode: "graphql", body: "mutation($id: Int) { order(id: $id) { id } }", graphqlVariables: '{"id": {{id}}}' }))] }],
    more: { "batch-options": { concurrency: 3, delayMs: 0, stopOnFailure: false, httpErrorsFail: true } },
  });
  await app.page.getByText("Create order", { exact: true }).click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles(csv(["1", "oops", "3", "4", "5", "6", "7", "8"]));
  await app.root.getByRole("button", { name: "Run 8 requests" }).click();
  await expect.poll(() => api.calls.length).toBe(4);
  await expect(app.root.locator(".results-scroll tbody tr")).toHaveCount(2);
  await app.root.locator(".batch-send").click();
  await expect(app.root.getByText("Stopped").first()).toBeVisible();
  const pane = await text(app.root.locator(".batch"));

  await app.root.getByRole("button", { name: "Open in run explorer" }).click();
  await app.root.getByRole("button", { name: /Show run log/ }).click();
  await app.shot("stopped-with-unprepared-row");
  const card = await text(app.root.locator(".stat").first());
  const chips = await text(app.root.locator(".explorer-meta"));
  const log = await text(app.root.locator(".run-log"));
  const files: string[] = [];
  for (const kind of ["HTML", "CSV"]) {
    const download = app.page.waitForEvent("download");
    await app.root.getByRole("button", { name: `Export ${kind} report` }).click();
    const file = test.info().outputPath(`report.${kind}`);
    await (await download).saveAs(file);
    files.push(readFileSync(file, "utf8"));
  }
  const [html, sheet] = files;
  const report = /<b>[^<]*<\/b><span>requests sent[^<]*/.exec(html)?.[0].replace(/<[^>]*>/g, " ").trim() ?? "";
  console.log(`MIXED ${test.info().project.name} server got ${api.calls.length} of 8 | pane: ${pane.match(/Stopped.*?Average/)?.[0]} | explorer: ${card} | chips: ${chips} | report: ${report} | log: ${log.match(/Stopped by you.*/)?.[0]} | csv rows: ${sheet.trimEnd().split("\r\n").slice(1).map((l) => l.split(",").slice(0, 3).join(",")).join(" ; ")}`);

  expect.soft(card).toBe("1 / 8 sent · 1 not sent");
  expect.soft(report).toBe("1 / 8  requests sent · 1 not sent");
  expect.soft(chips).toContain("Not sent × 1");
  expect.soft(log).toContain("Stopped by you.");
  expect.soft(log).not.toMatch(/not (be )?sent|before all rows/);
  expect.soft(sheet.match(/Not sent/g)?.length, "only row 2 in the CSV").toBe(2); // Its status and its note.
  await app.root.locator(".explorer-body .results-scroll").getByRole("row").filter({ hasText: "Not sent" }).click();
  await expect(app.root.locator(".run-explorer .result-detail")).toContainText("Not sent: GraphQL variables are not valid JSON.");
});

test("a run saved before rows recorded whether they were sent claims nothing about them", async ({ app }) => {
  await app.open({ collections: [{ id: "c", name: "Orders", items: [saved(request("o", "{{baseUrl}}/orders/{{id}}", { name: "Create order", method: "POST" }))] }] });
  await app.root.getByText("Create order", { exact: true }).first().click();
  await expect.poll(() => app.page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === "rest-runner-runs"))).toBe(true);
  // The shape 0.3.10 saved: no csvId, and `sent` only on rows of a request with scripts. Pinned, so that it stays however old it is.
  await app.page.evaluate(async (api) => {
    const at = "2026-12-01T10:00:00.000Z";
    const sent = (n: number) => ({ method: "POST", url: `${api}/local/orders/${n}`, headers: [], body: "{}" });
    const entry = (index: number, outcome: object, extra: object = {}) => ({ index, vars: { id: String(index + 1) }, failed: true, notes: [], outcome: { request: sent(index + 1), sentAt: at, ...outcome }, ...extra });
    const summary = { id: "old", requestId: "o", requestName: "Create order", method: "POST", urlTemplate: "{{baseUrl}}/orders/{{id}}", csvName: "orders.csv", environmentName: "Local", totalRows: 6, startedAt: at, finishedAt: at, end: "cancelled", options: { concurrency: 3, delayMs: 0, stopOnFailure: false, httpErrorsFail: true }, completed: 3, passed: 1, failed: 2 };
    const run = {
      ...summary,
      request: { id: "o", name: "Create order", method: "POST", url: "{{baseUrl}}/orders/{{id}}", params: [], headers: [], bodyMode: "none", body: "", formBody: [], auth: { type: "none" } },
      columns: ["id"],
      log: [{ at, message: "Finished: 3 of 6 sent, 1 passed, 2 failed." }],
    };
    const entries = [
      entry(0, { ok: true, response: { status: 200, statusText: "OK", headers: [], body: "{}", sizeBytes: 2, durationMs: 5 } }, { failed: false }),
      entry(1, { ok: false, error: "error sending request for url", durationMs: 5 }),
      entry(2, { ok: false, error: "Not sent: the pre-request script failed (boom)", durationMs: 0 }, { sent: false, preScript: { tests: [], logs: [], vars: {}, error: "boom", durationMs: 1 } }),
    ];
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("rest-runner-runs");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    const tx = db.transaction(["runs", "pieces", "listings"], "readwrite");
    tx.objectStore("pieces").put({ runId: "old", seq: 0, json: json({ kind: "csv", run }), maskedAt: 1 });
    tx.objectStore("pieces").put({ runId: "old", seq: 1, json: json(entries.map((item) => ({ key: `row:${item.index}`, item }))), maskedAt: 1 });
    tx.objectStore("listings").put({ runId: "old", step: -1, lists: [["csv", at, "old", -1], ["request:o", at, "old", -1]], row: summary });
    tx.objectStore("runs").put({ id: "old", startedAt: at, savedAt: at, pinnedAt: at, bytes: 1, headBytes: 1, nextSeq: 2, maskedAt: 1, summary: { id: "old", startedAt: at, subject: { kind: "csv" }, state: { at: "ended", finishedAt: at, how: "stopped" }, counts: {}, environment: {} } });
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
  }, API);
  await app.start();
  await app.page.getByText("Create order", { exact: true }).first().click();
  await app.root.getByRole("combobox", { name: "Earlier sends of this request" }).click();
  await app.root.getByRole("option", { name: /Batch/ }).click();
  await expect(app.root.locator(".stat").first()).toBeVisible();
  const card = await text(app.root.locator(".stat").first());
  const chips = await text(app.root.locator(".explorer-meta"));
  console.log(`OLD ${test.info().project.name} explorer: ${card} | chips: ${chips}`);
  await app.shot("old-run");
  expect.soft(card).toBe("2 / 6 sent · 1 not sent");
  expect.soft(chips).toContain("Not sent × 1");
  expect.soft(chips).toContain("Error × 1");
});
