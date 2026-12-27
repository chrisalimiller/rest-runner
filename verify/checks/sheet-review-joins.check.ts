import { collections, environments, expect, request, saved, test, type App, type Seed } from "../check";
import { addRows, csvFile, grid } from "../sheet";

async function open(app: App, seed: Partial<Seed> = {}, config: Parameters<typeof request>[2] = {}) {
  const item = saved(request("get-thing", "{{baseUrl}}/things?value={{item}}", { name: "Get thing", ...config }));
  await app.open({ collections: [{ ...collections[0], items: [item] }], ...seed });
  await app.openItem("Get thing");
  await addRows(app, csvFile("item,note\na,a-note\nb,b-note"));
}

test("deleting a column removes its invisible override from your own sends", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  const env = environments[0];
  await open(app, { environments: [{ ...env, vars: [...env.vars, { id: "item", key: "item", value: "default", enabled: true }] }] });
  const own = grid(app).locator('.rs-own [data-col="0"]');
  await own.click();
  await app.page.keyboard.type("typed");
  await app.page.keyboard.press("Control+Enter");
  await expect.poll(() => api.calls).toEqual(["GET /local/things?value=typed"]);
  await expect(grid(app).locator(".rs-own .rs-status")).toHaveText("200");
  await app.page.getByRole("button", { name: "Column item", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Delete column" }).click();
  await expect(grid(app).getByRole("columnheader").filter({ hasText: "item" })).toHaveCount(0);
  await grid(app).focus();
  await app.page.keyboard.press("Control+Enter");
  await expect.poll(() => api.calls.length).toBe(2);
  expect(api.calls[1]).toBe("GET /local/things?value=default");
});
