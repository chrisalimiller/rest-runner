import { collections, environments, expect, request, saved, test, type App, type Seed } from "../check";
import { addRows, at, count, csvFile, grid, sendRows, verdict } from "../sheet";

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

test("the production question uses the values typed in your own row", async ({ app, api }) => {
  api.on("GET /production/things", { json: {} });
  await open(app, { environment: "production" });
  await grid(app).locator('.rs-own [data-col="0"]').click();
  await app.page.keyboard.type("typed");
  await app.page.keyboard.press("Control+Enter");
  const dialog = app.page.getByRole("dialog", { name: /^Send .*to .*Prod/ });
  await expect(dialog.locator("code")).toContainText("/production/things?value=typed");
  expect(api.calls).toEqual([]);
  await dialog.getByRole("button", { name: /^Send to/ }).click();
  await expect.poll(() => api.calls).toEqual(["GET /production/things?value=typed"]);
});

test("a second start during request preparation keeps the first run and sends each row once", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  await open(app, {}, { preScript: "for (let i = 0; i < 2_000_000; i++) { Math.sqrt(i); }" });
  await sendRows(app).evaluate((button) => {
    if (!(button instanceof HTMLButtonElement)) throw new Error("The send control is not a button.");
    button.click();
    button.click();
  });
  await expect(count(app)).toHaveText("2 of 2 passed");
  expect([...api.calls].sort()).toEqual(["GET /local/things?value=a", "GET /local/things?value=b"]);
});

test("an uncommitted cell edit survives closing and reopening its tab", async ({ app }) => {
  await open(app);
  await (await at(app, 1, "item")).click();
  await app.page.keyboard.type("last edit");
  await expect(app.page.locator(".rs-editor")).toBeFocused();
  const warned = await app.page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(warned, "The window warns before losing the text in its cell editor").toBe(true);
  await app.page.keyboard.press("Control+w");
  await expect(grid(app)).toHaveCount(0);
  await app.openItem("Get thing");
  await expect(await at(app, 1, "item")).toHaveText("last edit");
});

test("a replacement CSV and its Undo keep results on their original rows", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  await open(app);
  await sendRows(app).click();
  await expect(count(app)).toHaveText("2 of 2 passed");
  await addRows(app, csvFile("item,note\nc,c-note\nd,d-note", "other.csv"));
  await expect(await at(app, 1, "item")).toHaveText("c");
  await expect(verdict(app, 1)).toBeEmpty();
  await sendRows(app).click();
  await expect(count(app)).toHaveText("2 of 2 passed");
  expect(api.calls.slice(2).sort()).toEqual(["GET /local/things?value=c", "GET /local/things?value=d"]);
  await app.page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(await at(app, 1, "item")).toHaveText("a");
  await expect(verdict(app, 1)).toHaveText("Passed");
});
