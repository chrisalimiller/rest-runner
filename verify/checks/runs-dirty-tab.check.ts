import { expect, test } from "../check";
import { addRows, sendRows } from "../sheet";

for (const theme of ["light", "dark"] as const) {
  test("closing an edited tab says that its rows are still being sent in " + theme, async ({ app, api }) => {
    api.on("GET /local/new", { json: {}, delayMs: 7000 });
    await app.open({ theme });
    await app.root.getByText("Add person", { exact: true }).first().dblclick();
    await app.root.getByText("List people", { exact: true }).first().click();
    await app.root.locator(".url-input").fill("{{baseUrl}}/new");
    await addRows(app, {
      name: "values.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2"),
    });
    await sendRows(app).click();
    await app.page.setViewportSize({ width: 900, height: 600 });
    await app.root.getByRole("tab", { name: /List people/ }).click({ button: "middle" });
    const notice = app.page.getByText(/unsaved changes/).first();
    await expect(notice).toBeVisible();
    await app.page.waitForTimeout(350);
    await app.shot("closed-edited-" + theme);
    await expect(notice).toContainText("Its rows are still being sent", { timeout: 500 });
    await expect(app.page.locator(".sb-activity button")).toHaveAccessibleName(/List people running/);
    await app.page.getByRole("button", { name: "Undo", exact: true }).press("Enter");
    await expect(app.root.locator(".url-input")).toHaveValue("{{baseUrl}}/new");
    const stop = app.root.getByRole("button", { name: "Stop", exact: true });
    await expect(stop).toBeInViewport();
    await stop.press("Enter");
  });
}
