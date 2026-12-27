import { collections, expect, request, saved, test, type App } from "../check";
import { addRows, at, count, csvFile, grid, sendRows } from "../sheet";

async function open(app: App, file: ReturnType<typeof csvFile>) {
  const item = saved(request("replay", "{{baseUrl}}/things?value={{item}}", { name: "Get thing" }));
  const env = environments[0];
  await app.open({
    collections: [{ ...collections[0], items: [item] }],
  });
  await app.openItem("Get thing");
  await addRows(app, file);
}

test("choosing a result filter retains keyboard focus", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  await open(app, csvFile("item\nbatch"));
  await sendRows(app).click();
  await expect(count(app)).toHaveText("1 of 1 passed");
  const show = app.page.getByRole("button", { name: /^Show:/ });
  await show.focus();
  await app.page.keyboard.press("Enter");
  await expect(app.page.getByRole("menuitemradio", { name: "All rows" })).toBeFocused();
  await app.page.keyboard.press("ArrowDown");
  await app.page.keyboard.press("ArrowDown");
  await app.page.keyboard.press("Enter");
  await expect(show).toHaveAccessibleName("Show: passed rows");
  expect(await app.page.evaluate(() => document.activeElement === document.body), "Choosing the filter should leave focus on Show or the grid").toBe(false);
});

test("the column menu's Rename action opens the editor", async ({ app }) => {
  await open(app, csvFile("item\nbatch"));
  await app.page.getByRole("button", { name: "Column item", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Rename…" }).click();
  await expect(app.page.getByRole("textbox", { name: "Name of the column" })).toBeFocused();
  await app.page.keyboard.press("Escape");
  await expect(grid(app)).toBeFocused();
});

test("sorting and closing a row leave an active cell in the grid", async ({ app }) => {
  await open(app, csvFile("item,other\na,x\nb,y"));
  await (await at(app, 1, "item")).click();
  await app.page.keyboard.press("Control+ArrowUp");
  await app.page.keyboard.press("Control+ArrowUp");
  await app.page.keyboard.press("Enter");
  await expect(app.page.getByRole("menuitem", { name: "Sort up" })).toBeFocused();
  await app.page.keyboard.press("ArrowDown");
  await app.page.keyboard.press("Enter");
  await expect(grid(app)).toBeFocused();
  await expect(grid(app).getByRole("columnheader").filter({ hasText: "item" })).toHaveAttribute("aria-sort", "descending");
  await expect(grid(app).locator(".rs-body .rs-row").first().getByRole("rowheader")).toHaveAccessibleName("Row 2");
});
