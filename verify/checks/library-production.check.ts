import { expect, request, saved, test, type App } from "../check";
import type { Seed } from "../check";

const ask = (app: App) => app.page.getByRole("dialog", { name: "Send to Production?" });
const requestA = request("example-a", "{{baseUrl}}/example-a", { name: "Example A" });
const requestB = request("example-b", "{{baseUrl}}/example-b", { name: "Example B" });
const seed: Seed = {
  collections: [{ id: "work", name: "Work", items: [saved(requestA), saved(requestB)] }],
  more: { expanded: ["work"] },
};
const openSaved = (app: App, name: string) => app.sidebar.locator(".tree-main").getByText(name, { exact: true }).dblclick();

test("a valid production confirmation after a tab round trip sends only its original request", async ({ app, api }) => {
  api.on("GET /production/example-a", { json: { sample: true } });
  await app.open({ ...seed, environment: "production" });
  await openSaved(app, "Example B");
  await app.openItem("Example A");
  await app.root.getByRole("button", { name: "Send to Production" }).click();
  await expect(ask(app)).toContainText("/production/example-a");
  const tabs = app.root.getByRole("tablist", { name: "Open tabs" });
  await app.page.keyboard.press("Control+k");
  const quick = app.page.getByRole("dialog", { name: "Quick open" });
  await quick.getByRole("combobox").fill("Example B");
  await quick.getByRole("option", { name: /Example B/ }).click();
  await expect(tabs.getByRole("tab", { selected: true })).toContainText("Example B");
  await expect(ask(app)).toBeHidden();
  expect(api.calls).toEqual([]);
  await tabs.getByRole("tab", { name: /Example A/ }).click();
  await expect(ask(app)).toBeVisible({ timeout: 2500 });
  const confirm = ask(app).getByRole("button", { name: "Send to Production" });
  await confirm.dispatchEvent("click", { detail: 2 });
  await expect(ask(app)).toBeVisible();
  expect(api.calls).toEqual([]);
  await confirm.click();
  await expect.poll(() => api.calls).toEqual(["GET /production/example-a"]);
});
