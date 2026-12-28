import { expect, request, saved, test } from "../check";

for (const theme of ["light", "dark"] as const) {
  test(`the Postman script warning has a plain border in ${theme}`, async ({ app }) => {
    const sample = request("postman", "{{baseUrl}}/sample", { name: "Imported request", preScript: 'pm.environment.set("order", "fixture");' });
    await app.open({ theme, collections: [{ id: "source", name: "Imports", items: [saved(sample)] }] });
    await app.openItem("Imported request");
    await app.root.getByRole("tab", { name: /^Scripts/ }).click();
    const notice = app.root.locator(".postman-strip");
    await expect(notice).toContainText("Postman script.");
    await expect(notice).toContainText("It will not run until these are converted.");
    await expect(notice.getByRole("button", { name: "Convert all" })).toBeVisible();
    await app.shot(theme);
    await expect(notice).toHaveCSS("border-left-width", "1px");
    expect(await notice.evaluate((el) => getComputedStyle(el).borderLeftColor)).toBe(await notice.evaluate((el) => getComputedStyle(el).borderTopColor));
  });
}
