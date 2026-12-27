import { expect, request, saved, test, type App } from "../check";

const people = {
  id: "people", name: "People",
  items: [saved(request("list-people", "{{baseUrl}}/people", { name: "List people" }))],
};
const orders = {
  id: "orders", name: "Orders",
  items: [saved(request("list-orders", "{{baseUrl}}/orders", { name: "List orders" }))],
};
const strip = (app: App) => app.root.getByRole("tablist", { name: "Open tabs" });
test("deleting the focused inactive tab returns focus to the remaining editor", async ({ app }) => {
  await app.open({ collections: [people, orders], more: { expanded: ["people", "orders"] } });
  for (const name of ["List people", "List orders"]) await app.sidebar.locator(".tree-main").getByText(name, { exact: true }).dblclick();
  await app.page.keyboard.press("Control+b");
  await expect(app.sidebar).toBeHidden();
  const active = strip(app).getByRole("tab", { selected: true });
  await active.focus();
  await app.page.keyboard.press("ArrowLeft");
  await expect(strip(app).getByRole("tab", { name: /List people/ })).toBeFocused();
  await app.page.keyboard.press("Delete");
  await expect(strip(app)).toHaveCount(0);
  await expect(app.root.locator("#request-panel")).toBeFocused({ timeout: 2500 });
});
