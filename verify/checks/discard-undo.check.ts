import { expect, test } from "../check";
import { API } from "../data";

type App = Parameters<Parameters<typeof test>[2]>[0]["app"];
const url = (app: App) => app.root.getByRole("textbox", { name: "URL" });
const row = (app: App, name: string) => app.root.locator(".tree-main").filter({ hasText: name });
const discard = (app: App) => app.root.getByRole("button", { name: /^Discard changes/ });
const undo = (app: App) => app.page.getByRole("button", { name: "Undo", exact: true });
const editor = (app: App) => app.root.locator("#request-panel .cm-content").first();
const openTab = (app: App, name: string) => app.root.locator("#request-panel").getByRole("tab", { name: new RegExp(`^${name}`) }).click();

for (const [part, typed] of [["Body", " 12"], ["Scripts", "reviewNote"]]) {
  test(`Undo restores a discarded edit in ${part}`, async ({ app }) => {
    await app.open();
    await row(app, "Add person").click();
    await openTab(app, part);
    await editor(app).click();
    await app.page.keyboard.press("End");
    await app.page.keyboard.type(typed);
    await expect(editor(app)).toContainText(typed.trim());
    await discard(app).click();
    await expect(editor(app)).not.toContainText(typed.trim());
    // The bar leaves the page, as it has by the time a person reaches the notice.
    await expect(discard(app)).toHaveCount(0);
    await app.shot(`discarded-${part}`);
    await undo(app).click();
    await expect(undo(app)).toHaveCount(0);
    await app.shot(`undone-${part}`);
    await expect(editor(app)).toContainText(typed.trim());
  });
}

test("each discard has its own Undo, also from another section and window size", async ({ app }) => {
  await app.open();
  for (const name of ["List people", "Add person"]) {
    await row(app, name).click();
    await url(app).fill(`${API}/local/${name.replace(" ", "-")}`);
  }
  await discard(app).click();
  await row(app, "List people").click();
  await discard(app).click();
  await expect(undo(app)).toHaveCount(2);
  await app.section("Testing");
  await app.page.setViewportSize({ width: 900, height: 600 });
  await undo(app).first().click();
  await app.section("Requests");
  await expect(url(app)).toHaveValue("{{baseUrl}}/people");
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await row(app, "Add person").click();
  await expect(url(app)).toHaveValue(`${API}/local/Add-person`);
});
