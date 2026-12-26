// One pane at a time: the ways to change it that small-window and review-fixes leave out.
import type { Page } from "@playwright/test";
import { expect, test } from "../check";
import { API, collections, request, saved } from "../data";

const small = { width: 900, height: 600 };

async function tree(page: Page, name: string) {
  await page.locator(".sb-sidebar").click();
  await page.locator(".requests-sidebar .tree-main").filter({ hasText: name }).first().click();
  await expect(page.locator(".side-scrim")).toHaveCount(0);
}

test("examples, a pasted cURL command and a closed tab show the pane they fill", async ({ app }) => {
  const def = request("list-people", "{{baseUrl}}/people", { name: "List people" });
  const response = { status: 200, statusText: "OK", headers: [], body: "{}", durationMs: 1, sizeBytes: 2 };
  const example = (id: string, name: string, extra = {}) => ({ id, name, request: { ...def, id, name }, ...extra });
  const node = { ...saved(def), examples: [example("ex1", "With answer", { response }), example("ex2", "Without answer")] };
  await app.page.setViewportSize(small);
  await app.open({ collections: [{ ...collections[0], items: [node as never] }], more: { expanded: ["people", "list-people"] } });
  const panes = app.root.getByRole("tablist", { name: "Request and results" });
  const pane = (name: string) => panes.getByRole("tab", { name, exact: true });
  const url = app.root.getByRole("textbox", { name: "URL" });

  await tree(app.page, "With answer");
  await expect(app.root.locator(".hero-code")).toBeVisible();
  await pane("Request").click();
  await tree(app.page, "With answer");
  await expect(app.root.locator(".hero-code")).toBeVisible();
  await tree(app.page, "Without answer");
  await expect(url).toBeVisible();

  await pane("Response").click();
  await app.page.evaluate((command) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", command);
    (document.activeElement as HTMLElement).blur();
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, `curl ${API}/other/pasted`);
  await expect(url).toHaveValue(`${API}/other/pasted`);
});

test("a batch that ends, and a window that changes size, leave the pane the user chose", async ({ app, api }) => {
  for (const id of [1, 2, 3]) api.on(`GET /local/people/${id}`, { json: { id }, delayMs: 700 });
  await app.page.setViewportSize(small);
  await app.open();
  await tree(app.page, "Get person");
  await app.command("Run with CSV");
  await app.page.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n3") });
  await app.root.getByRole("button", { name: "Run 3 requests" }).click();
  const url = app.root.getByRole("textbox", { name: "URL" });
  await expect(app.root.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await app.root.getByRole("button", { name: "Edit request" }).click();
  await expect(url).toBeVisible();
  await expect(app.page.getByText("Nothing running")).toBeVisible();
  await expect(url).toBeVisible();
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await expect(app.root.locator(".response-main")).toBeVisible();
  await app.page.setViewportSize(small);
  await expect(url).toBeVisible();
  await expect(app.root.locator(".response-main")).toBeHidden();
  await app.root.getByRole("tab", { name: "Batch run", exact: true }).click();
  await app.page.keyboard.press("F2");
  await expect(app.root.locator(".request-crumb input")).toBeVisible();
});
