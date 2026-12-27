// The columns of a sheet: twenty picked ones and no more, two with one name, a name that is a secret, and values that are empty.
import * as fs from "node:fs";
import { collections, environments, expect, request, saved, test, type App } from "../check";
import { addRows, csvFile, ended, grid, openAnswer, picks, pickCells, row, rows, sendRows } from "../sheet";

const env = environments[0];
async function open(app: App, csv: string, vars: { key: string; value: string; secret?: boolean }[] = []) {
  const item = saved(request("thing", "{{baseUrl}}/things?value={{item}}", { name: "Get thing" }));
  await app.open({ collections: [{ ...collections[0], items: [item] }], environments: [{ ...env, vars: [...env.vars, ...vars.map((v) => ({ id: v.key, enabled: true, ...v }))] }] });
  await app.openItem("Get thing");
  await addRows(app, csvFile(csv));
}
async function menu(app: App, name: string | RegExp, item: string) {
  await app.page.getByRole("button", { name, exact: typeof name === "string" }).first().click();
  await app.page.getByRole("menuitem", { name: item, exact: true }).click();
}
async function download(app: App, item: string, to: string) {
  const file = app.page.waitForEvent("download");
  await menu(app, "Export", item);
  await (await file).saveAs(to);
  return { name: (await file).suggestedFilename(), text: fs.readFileSync(to, "utf8") };
}

test("twenty values can be columns and the next one says why not, and two with one name stay apart", async ({ app, api }, info) => {
  const values = Object.fromEntries(Array.from({ length: 19 }, (_, i) => [`v${i + 1}`, `value ${i + 1}`]));
  api.on("GET /local/things", { json: { home: { city: "Ripon" }, work: { city: "Bath" }, ...values } });
  await open(app, "item\nann");
  await sendRows(app).click();
  await ended(app);
  const answer = await openAnswer(app, 1);
  const pick = async (path: string) => {
    await answer.getByRole("option", { name: new RegExp(`^${path.replace(".", "\\.")}(:|$)`) }).click();
  };
  const make = app.page.getByRole("button", { name: "Make a column" });
  for (const path of ["home.city", "work.city", ...Object.keys(values).slice(0, 18)]) {
    await pick(path);
    await make.click();
    await expect(make).toHaveCount(0);
  }
  await expect(pickCells(app, 1)).toHaveCount(20);
  await expect(pickCells(app, 1).nth(0)).toHaveText("Ripon");
  await expect(pickCells(app, 1).nth(1)).toHaveText("Bath");
  const names = await picks(app).allInnerTexts();
  expect(new Set(names).size, names.join(", ")).toBe(20);
  await pick("v19");
  await expect(app.page.locator(".vp-said")).toContainText("There are 20 columns, which is the most.");
  await expect(make).toHaveCount(0);

  // Two values got one name. They are told apart on screen and in the export.
  await expect(picks(app).nth(0)).toHaveText("City");
  await expect(picks(app).nth(1)).toHaveText("City (2)");
  await expect(pickCells(app, 1).nth(1)).toHaveText("Bath");
  const { text } = await download(app, "Results…", info.outputPath("results.csv"));
  const [head, first] = text.split("\n").map((line) => line.split(","));
  expect(first[head.indexOf("City")]).toBe("Ripon");
  expect(first[head.indexOf("City (2)")]).toBe("Bath");

  await app.start();
  await app.openItem("Get thing");
  await expect(picks(app)).toHaveCount(20);
  await expect(pickCells(app, 1).nth(1)).toHaveText("Bath");
});

test("a column whose name is a known secret shows it nowhere, and still fills its placeholder", async ({ app, api }, info) => {
  const MARKER = "made-up-header-9138";
  api.on("GET /local/things", { json: {} });
  await open(app, `item,${MARKER}\nann,ordinary\nbo,`, [{ key: "credential", value: MARKER, secret: true }]);
  const nowhere = async (when: string) => expect(await app.page.locator("body").evaluate((el) => el.innerHTML), when).not.toContain(MARKER);
  await expect(row(app, 2)).toBeVisible();
  await nowhere("the sheet");
  const masked = /^Column •+/;
  await app.page.getByRole("button", { name: masked }).click();
  await nowhere("the menu");
  await app.page.getByRole("menuitem", { name: "Filter…" }).click();
  await nowhere("the filter");
  await app.page.keyboard.type("ordinary");
  await expect(rows(app)).toHaveCount(2);
  await nowhere("a filter in use");
  await app.page.keyboard.press("Escape");
  await menu(app, masked, "Do not save its values");
  await nowhere("a column that is not saved");
  await sendRows(app).click();
  await expect.poll(() => api.calls.length).toBeGreaterThan(0);
  await openAnswer(app, 1);
  await nowhere("an answer");
  const file = await download(app, "Results…", info.outputPath("results.csv"));
  expect(file.name + file.text).not.toContain(MARKER);
  await menu(app, masked, "Delete column");
  await expect(app.page.getByRole("button", { name: masked })).toHaveCount(0);
  await nowhere("the deleted column");
});

test("your own row says when a value is empty where the environment has one", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  await open(app, "item\nann", [{ key: "item", value: "default" }]);
  const own = grid(app).locator('.rs-own [data-col="0"]');
  await expect(own).toHaveText("default");
  await own.dblclick();
  await app.page.keyboard.press("Control+a");
  await app.page.keyboard.press("Delete");
  await app.page.keyboard.press("Enter");
  await expect(own).toHaveText("empty");
  await own.click();
  await app.page.keyboard.press("Control+Enter");
  await expect.poll(() => api.calls).toEqual(["GET /local/things?value="]);
  await own.click();
  await app.page.keyboard.press("Delete");
  await expect(own).toHaveText("default");
});

test("one column with empty values is exported and read again as the same rows", async ({ app }, info) => {
  await open(app, 'item\nfirst\n""\n\nthird\n""\n');
  const cells = () => rows(app).locator('[data-col="0"]').allInnerTexts();
  const had = await cells();
  expect(had.map((t) => t.trim())).toEqual(["", "", "first", "", "third", ""].slice(-had.length));
  const { text } = await download(app, "Rows…", info.outputPath("rows.csv"));
  expect(text).toBe('item\nfirst\n""\nthird\n""');
  await addRows(app, csvFile(text, "again.csv"));
  expect(await cells()).toEqual(had);
});

for (const theme of ["light", "dark"] as const)
  for (const [width, height] of [[1280, 820], [900, 600]] as const)
    test(`what a masked name and an emptied value look like, ${theme}, ${width}`, async ({ app }) => {
      await app.page.setViewportSize({ width, height });
      const item = saved(request("thing", "{{baseUrl}}/people/{{name}}?city={{city}}", { name: "Get person" }));
      const vars = [...env.vars, { id: "a", key: "credential", value: "made-up-header-9138", enabled: true, secret: true }, { id: "b", key: "city", value: "Ripon", enabled: true }];
      await app.open({ theme, collections: [{ ...collections[0], items: [item] }], environments: [{ ...env, vars }] });
      await app.openItem("Get person");
      await addRows(app, csvFile("name,city,made-up-header-9138\nann,Leeds,one\nbo,York,two\ncy,Bath,three"));
      await grid(app).locator('.rs-own [data-col="1"]').dblclick();
      await app.page.keyboard.press("Control+a");
      await app.page.keyboard.press("Delete");
      await app.page.keyboard.press("Enter");
      await app.page.waitForTimeout(400);
      await app.shot(`sheet-names-${theme}-${width}`);
    });
