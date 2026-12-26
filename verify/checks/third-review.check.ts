// What the third review of the Requests and batch changes proved. Each fails until its fix is in.
import type { Locator } from "@playwright/test";
import { expect, test } from "../check";
import { API, request } from "../data";

/** The characters of each cell that are inside it, before its own ellipsis. */
const readable = (cells: Locator) =>
  cells.evaluateAll((all) =>
    all.map((cell) => {
      const shown = cell.querySelector('[aria-hidden="true"]') ?? cell;
      const box = cell.getBoundingClientRect();
      const texts = document.createTreeWalker(shown, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let read = "";
      for (let text = texts.nextNode() as Text | null; text; text = texts.nextNode() as Text | null)
        for (let i = 0; i < text.length; i++) {
          range.setStart(text, i);
          range.setEnd(text, i + 1);
          const at = range.getBoundingClientRect();
          if (at.right <= box.right && at.bottom <= box.bottom + 1) read += text.data[i];
        }
      return read;
    }),
  );

test("history rows for two orders of two customers with long ids look different", async ({ app }) => {
  const customers = ["3f2b1c9e-8d7a-4c3b-9e11-5a6b7c8d9e0f", "a81d44c2-1b7f-4e2a-8c55-0f1e2d3c4b5a"];
  const urls = customers.flatMap((id) => [1, 2].map((order) => `${API}/api/customers/${id}/orders/${order}`));
  const history = urls.map((url, i) => ({ id: `h${i}`, method: "GET", url, def: request("same", url, { name: "Get order" }), status: 200, sentAt: new Date().toISOString(), durationMs: 12 }));
  await app.open({ more: { history } });
  await app.root.getByRole("tab", { name: "History", exact: true }).click();
  await app.shot("history-long-ids");
  const seen = await readable(app.root.locator(".hist-path"));
  expect(new Set(seen).size, seen.join("  ")).toBe(4);
});

for (const [width, height] of [[900, 600], [1100, 800], [1280, 850]])
  test(`batch rows can be told apart by their URL at ${width}x${height} with Variables open`, async ({ app, api }) => {
    for (const id of [1, 2, 3]) api.on(`GET /local/people/${id}`, { json: { id } });
    await app.open();
    await app.root.locator(".tree-main").filter({ hasText: "Get person" }).click();
    await app.command("Run with CSV");
    await app.page.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n3") });
    await app.root.getByRole("button", { name: "Run 3 requests" }).click();
    await expect(app.root.getByText("Finished").first()).toBeVisible();
    await app.page.setViewportSize({ width, height });
    await app.page.locator('footer button[title^="Variables"]').click();
    await expect(app.page.getByPlaceholder("Filter by name")).toBeVisible();
    await app.page.waitForTimeout(400);
    const cells = app.root.locator(".batch-results td.url-cell");
    await cells.first().scrollIntoViewIfNeeded();
    await app.shot(`batch-urls-${width}`);
    const seen = await readable(cells);
    expect(new Set(seen).size, seen.join("  ")).toBe(3);
  });
