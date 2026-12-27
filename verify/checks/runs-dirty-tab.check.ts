import { expect, test } from "../check";

for (const theme of ["light", "dark"] as const) {
  test("closing an edited tab explains that the CSV run continues in " + theme, async ({ app, api }) => {
    api.on("GET /local/new", { json: {}, delayMs: 7000 });
    await app.open({ theme });
    await app.root.getByText("Add person", { exact: true }).first().dblclick();
    await app.root.getByText("List people", { exact: true }).first().click();
    await app.root.locator(".url-input").fill("{{baseUrl}}/new");
    await app.command("Run with CSV");
    await app.root.locator(".batch:visible input[type=file]").setInputFiles({
      name: "values.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2"),
    });
    await app.root.getByRole("button", { name: "Run 2 requests" }).click();
    await app.page.setViewportSize({ width: 900, height: 600 });
    await app.root.getByRole("tab", { name: /List people/ }).click({ button: "middle" });
    const notice = app.page.getByText(/unsaved changes/).first();
    await expect(notice).toBeVisible();
    await app.page.waitForTimeout(350);
    await app.shot("closed-edited-" + theme);
    await expect(notice).toContainText("The CSV run goes on", { timeout: 500 });
    await expect(app.page.locator(".sb-activity button")).toHaveAccessibleName(/List people running/);
    await app.page.getByRole("button", { name: "Undo", exact: true }).press("Enter");
    await expect(app.root.locator(".url-input")).toHaveValue("{{baseUrl}}/new");
    const stop = app.root.getByRole("button", { name: "Stop", exact: true });
    await expect(stop).toBeInViewport();
    await stop.press("Enter");
  });
}
