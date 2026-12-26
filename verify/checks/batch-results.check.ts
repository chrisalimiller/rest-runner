import type { Page } from "@playwright/test";
import { collections, environments, request, saved } from "../data";
import { expect, test } from "../check";

async function openBatch(app: { page: Page; command(name: string): Promise<void> }, name: string, csv: string) {
  await app.page.locator(".requests-sidebar .tree-main").filter({ hasText: name }).click();
  await app.command("Run with CSV");
  await app.page.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
}
const ids = Array.from({ length: 10 }, (_, i) => i + 1);

test("another section and a smaller window during a run, then Stop: the unsent share stays empty", async ({ app, api }) => {
  await app.page.setViewportSize({ width: 1280, height: 850 });
  for (const id of ids) api.on(`GET /local/people/${id}`, { status: id === 2 ? 500 : 200, json: { id }, delayMs: id > 4 ? 5000 : 0 });
  await app.open({ more: { "batch-options": { concurrency: 1 } } });
  await openBatch(app, "Get person", `id\n${ids.join("\n")}`);
  await app.root.getByRole("button", { name: "Run 10 requests" }).click();
  await expect.poll(() => api.calls.length).toBe(5);
  await app.section("Testing");
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.page.locator("footer .sb-tab").first().click();
  await app.root.getByRole("button", { name: /^Stop/ }).click();
  await expect(app.root.getByRole("button", { name: "Edit setup" })).toBeInViewport({ ratio: 1 });
  await expect(app.root.locator(".batch-results tbody tr").nth(3)).toBeInViewport({ ratio: 1 });
  const bar = app.root.getByRole("progressbar");
  await expect(bar).toHaveAttribute("aria-valuetext", "3 passed, 1 failed, 4 of 10 complete");
  const shares = await bar.evaluate((el) => [...el.children].map((part) => Math.round((100 * part.getBoundingClientRect().width) / el.getBoundingClientRect().width)));
  expect(shares).toEqual([30, 10]);
  await app.shot("stopped-small");
});

test("rows with the same URL show what differs, and never a secret", async ({ app, api }) => {
  await app.page.setViewportSize({ width: 1280, height: 850 });
  const target = saved(request("body", "{{baseUrl}}/people?key={{tok}}", { name: "Body only", method: "POST", bodyMode: "json", body: '{"name":"{{name}}"}' }));
  const local = { ...environments[0], vars: [...environments[0].vars, { id: "tok", key: "tok", value: "synthetic-secret-value", enabled: true, secret: true }] };
  api.on("POST /local/people", { json: {} });
  await app.open({ environments: [local], collections: [{ ...collections[0], items: [target] }] });
  await openBatch(app, "Body only", "name\nAda\nGrace");
  await app.root.getByRole("button", { name: "Run 2 requests" }).click();
  const cells = app.root.locator(".batch-results td.url-cell");
  await expect(cells.locator('[aria-hidden="true"]')).toHaveText(["Ada", "Grace"]);
  for (const text of await cells.evaluateAll((all) => all.map((cell) => `${cell.getAttribute("title")} ${cell.textContent}`))) expect(text).not.toContain("synthetic-secret-value");
});
