import { readFileSync } from "node:fs";
import { expect, request, saved, test } from "../check";

test("a stopped batch does not call a row unsent when the server got it", async ({ app, api }) => {
  api.on("POST /local/orders/1", { json: {} });
  // These three have reached the server and are waiting for its answer when Stop is pressed.
  for (const n of [2, 3, 4]) api.on(`POST /local/orders/${n}`, { json: {}, delayMs: 4000 });
  await app.open({
    collections: [{ id: "c", name: "Orders", items: [saved(request("o", "{{baseUrl}}/orders/{{id}}", { name: "Create order", method: "POST", bodyMode: "json", body: "{}" }))] }],
    more: { "batch-options": { concurrency: 3, delayMs: 0, stopOnFailure: false, httpErrorsFail: true } },
  });
  await app.page.getByText("Create order", { exact: true }).click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({ name: "orders.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n3\n4\n5\n6\n") });
  await app.root.getByRole("button", { name: "Run 6 requests" }).click();
  await expect.poll(() => api.calls.length).toBe(4);
  await expect(app.root.locator(".results-scroll tbody tr")).toHaveCount(1);
  await app.root.locator(".batch-send").click();
  await expect(app.root.getByText("Stopped").first()).toBeVisible();
  await app.root.getByRole("button", { name: "Open in run explorer" }).click();
  await app.root.getByRole("button", { name: /Show run log/ }).click();
  await app.shot("stopped");

  const card = (await app.root.locator(".stat").first().innerText()).replace(/\s+/g, " ");
  const log = (await app.root.locator(".run-log").innerText()).split("\n").slice(-2).join(" ");
  const download = app.page.waitForEvent("download");
  await app.root.getByRole("button", { name: "Export HTML report" }).click();
  const file = test.info().outputPath("report.html");
  await (await download).saveAs(file);
  const report = /<b>[^<]*<\/b><span>requests sent[^<]*/.exec(readFileSync(file, "utf8"))?.[0].replace(/<[^>]*>/g, " ").trim() ?? "";
  console.log(`STOP ${test.info().project.name} server got ${api.calls.length} of 6 | explorer: ${card} | report: ${report} | log: ${log}`);

  expect.soft(card).not.toContain("not sent");
  expect.soft(report).not.toContain("not sent");

  for (const n of [2, 3, 4, 5, 6]) api.on(`POST /local/orders/${n}`, { json: {} });
  await app.root.getByRole("button", { name: /Back to request/ }).click();
  await app.root.getByRole("button", { name: "Run 6 requests" }).click();
  await expect(app.root.getByText("Finished").first()).toBeVisible();
  await app.root.getByRole("button", { name: "Open in run explorer" }).click();
  await app.root.getByRole("button", { name: /Compare with/ }).click();
  const comparison = app.root.getByRole("region", { name: "Compare runs" });
  await comparison.getByRole("row").filter({ hasText: "New row" }).first().click();
  await app.shot("stopped-comparison");
  await expect(comparison.locator('[aria-label="Baseline run"]')).toContainText("No result was recorded for this row in the baseline run.");
});
