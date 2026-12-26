// Below 1000 px wide and 700 px high the request and the response share one pane. What the user just asked for must be the one on screen.
import type { Page } from "@playwright/test";
import { expect, test } from "../check";
import { API, request } from "../data";

/** Opens a request from the floating sidebar. */
async function openRequest(page: Page, name: string) {
  await expect(page.locator(".side-scrim")).toHaveCount(0);
  await page.locator(".sb-sidebar").click();
  await page.locator(".requests-sidebar .tree-main").filter({ hasText: name }).first().click();
}

/** Switches to the response where there is a switch. Older versions show both panes. */
async function showResponse(page: Page) {
  const panes = page.getByRole("tablist", { name: "Request and results" });
  if (await panes.isVisible()) await panes.getByRole("tab", { name: "Response", exact: true }).click();
}

for (const size of [{ width: 900, height: 600 }, { width: 1000, height: 700 }]) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.beforeEach(async ({ app }) => app.page.setViewportSize(size));
    const shot = (name: string) => `${name}-${size.width}`;

    test("Send shows the answer", async ({ app, api }) => {
      api.on("GET /local/people", { status: 500, json: { error: "down" } });
      await app.open();
      await openRequest(app.page, "List people");
      await app.root.getByRole("button", { name: "Send", exact: true }).click();
      await expect.poll(() => api.calls).toEqual(["GET /local/people"]);
      await app.page.waitForTimeout(500);
      await app.shot(shot("send"));
      await expect(app.root.locator(".hero-code")).toBeVisible();
    });

    test("a history entry shows its response", async ({ app }) => {
      const def = request("old", `${API}/local/old`, { name: "Old send" });
      const response = { status: 200, statusText: "OK", headers: [], body: "{}", durationMs: 12, sizeBytes: 2 };
      await app.open({ more: { history: [{ id: "old", method: "GET", url: def.url, def, status: 200, sentAt: new Date().toISOString(), durationMs: 12, response }] } });
      await app.page.locator(".sb-sidebar").click();
      await app.root.getByRole("tab", { name: "History", exact: true }).click();
      await app.root.locator(".hist-row").click();
      await expect(app.page.locator(".side-scrim")).toHaveCount(0);
      await app.shot(shot("history"));
      await expect(app.root.locator(".hero-code")).toBeVisible();
    });

    test("opening another request shows that request", async ({ app }) => {
      await app.open();
      await showResponse(app.page);
      await openRequest(app.page, "Add person");
      await expect(app.page.locator(".side-scrim")).toHaveCount(0);
      await app.shot(shot("open"));
      await expect(app.root.getByRole("textbox", { name: "URL" })).toBeVisible();
    });

    test("New request shows an empty request", async ({ app }) => {
      await app.open();
      await showResponse(app.page);
      await app.page.locator(".sb-sidebar").click();
      await app.root.getByRole("button", { name: "+ New request" }).click();
      await expect(app.root.getByRole("textbox", { name: "URL" })).toBeVisible();
    });

    test("F2 shows the name it renames", async ({ app }) => {
      await app.open();
      await openRequest(app.page, "List people");
      await showResponse(app.page);
      await app.page.keyboard.press("F2");
      await expect(app.root.locator(".request-crumb input")).toBeVisible();
    });
  });
}
