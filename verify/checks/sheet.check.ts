// A request with rows is a sheet: from a dropped CSV to its results, its exports, and the next start of the app.
import fs from "node:fs";
import { expect, test, collections, environments, request, saved, type Api, type App, type Seed } from "../check";
import { everyStoredByte } from "../runs";
import { addRows, at, columnOf, count, csvFile, dropFile, grid, panel, row, sendRows, verdict } from "../sheet";

const PERSON = "{{baseUrl}}/people/{{name}}?city={{city}}";
const CSV = "name,city\nann,Leeds\nbo,York\ncy,Bath\ndi,Hull\n";
const path = (name: string, city: string) => `GET /local/people/${name}?city=${city}`;

const seed = (over: Partial<Seed> = {}, url = PERSON): Seed => ({ collections: [{ ...collections[0], items: [saved(request("get-person", url, { name: "Get person" })), saved(request("list-people", "{{baseUrl}}/people", { name: "List people" }))] }], ...over });

/** "cy" is not found, all others are. */
function people(api: Api, names = ["ann", "bo", "cy", "di"], delayMs = 0) {
  for (const name of names) api.on(`GET /local/people/${name}`, name === "cy" ? { status: 404, json: { error: "no such person" }, delayMs } : { json: { id: name.length, name, home: { street: `${name} street` } }, delayMs });
}

async function open(app: App, over?: Partial<Seed>, url?: string) {
  await app.open(seed(over, url));
  await app.openItem("Get person");
}
const press = async (app: App, ...keys: string[]) => {
  for (const key of keys) await app.page.keyboard.press(key);
};
/** What the line for screen readers said last. */
const said = (app: App) => app.page.locator(".rs > [role=status]");
/** The text of the cell the arrow keys are on. */
const active = (app: App) => grid(app).locator(".active");
const column = async (app: App, name: string) => {
  const place = await columnOf(app, name);
  return grid(app).locator(`.rs-body [data-col="${place}"]`).allTextContents();
};
async function menu(app: App, name: string, item: string) {
  await app.page.getByRole("button", { name, exact: true }).click();
  await app.page.getByRole("menu").getByRole("button", { name: item }).or(app.page.getByRole("menuitem", { name: item })).or(app.page.getByRole("menuitemradio", { name: item })).first().click();
}
async function download(app: App, item: string, to: string) {
  const file = app.page.waitForEvent("download");
  await menu(app, "Export", item);
  await (await file).saveAs(to);
  return fs.readFileSync(to, "utf8");
}
/** Pastes as a person does. All checks share one clipboard, so the event brings its own text. */
const paste = (app: App, text: string) =>
  grid(app).evaluate((el, t) => {
    const data = new DataTransfer();
    data.setData("text/plain", t);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
const copied = (app: App, type: "copy" | "cut" = "copy") =>
  grid(app).evaluate((el, t) => {
    const data = new DataTransfer();
    el.dispatchEvent(new ClipboardEvent(t, { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData("text/plain");
  }, type);

test("a dropped CSV is a sheet: edit, send, send one again, start again, export", async ({ app, api }, info) => {
  people(api);
  const SECRET = "made-up-secret-7421";
  const vars = [...environments[0].vars, { id: "s", key: "apiKey", value: SECRET, enabled: true, secret: true }];
  await open(app, { environments: [{ ...environments[0], vars }] });
  const file = csvFile(`name,city,note\nann,Leeds,a\nbo,York,${SECRET}\ncy,Bath,c\ndi,Hull,d\n`);
  const before = file.buffer.toString("utf8");
  await dropFile(app.page.locator("#request-panel"), file);
  await expect(row(app, 4)).toBeVisible();
  expect(api.calls).toEqual([]);

  // Edit: Leeds becomes Ripon.
  await (await at(app, 1, "city")).dblclick();
  await press(app, "Control+a");
  await app.page.keyboard.type("Ripon");
  await press(app, "Enter");
  await expect(await at(app, 1, "city")).toHaveText("Ripon");

  await sendRows(app).click();
  await expect(count(app)).toHaveText("3 of 4 passed");
  expect([...api.calls].sort()).toEqual([path("ann", "Ripon"), path("bo", "York"), path("cy", "Bath"), path("di", "Hull")]);
  await expect(verdict(app, 1)).toHaveText("Passed");
  await expect(verdict(app, 3)).toHaveText("Expected a status below 400");
  await expect(panel(app, 3)).toContainText("no such person");

  // The failed row again, with a value that was fixed in between.
  api.on("GET /local/people/cyd", { json: { id: 9 } });
  await (await at(app, 3, "name")).click();
  await app.page.keyboard.type("cyd");
  await press(app, "Enter");
  await expect(verdict(app, 3)).toContainText("changed since it was sent");
  await panel(app, 3).getByRole("button", { name: "Send row 3 again" }).click();
  await expect(count(app)).toHaveText("4 of 4 passed");
  await expect(panel(app, 3)).toContainText("cyd");
  expect(api.calls.slice(4)).toEqual([path("cyd", "Bath")]);

  // The next start of the app: the same sheet with its results, and without the secret.
  await app.page.waitForTimeout(500);
  expect(await everyStoredByte(app.page)).not.toContain(SECRET);
  await app.start();
  await expect(count(app)).toHaveText("4 of 4 passed");
  expect(await column(app, "name")).toEqual(["ann", "bo", "cyd", "di"]);
  await expect(await at(app, 2, "note")).toHaveText("Type it again");
  await expect(app.page.locator(".rs-notice")).toContainText("Row 2 needs note again.");
  await expect(sendRows(app)).toHaveText("Send 3 rows");
  expect(api.calls).toHaveLength(5);

  expect(await download(app, "Rows…", info.outputPath("rows.csv"))).toBe("name,city,note\nann,Ripon,a\nbo,York,\ncyd,Bath,c\ndi,Hull,d");
  await expect(app.page.getByText("note is left out")).toBeVisible();
  const results = await download(app, "Results…", info.outputPath("results.csv"));
  expect(results.split("\n")[0]).toBe("name,city,note,status,ms,result");
  expect(results.split("\n")[3]).toMatch(/^cyd,Bath,c,200,\d+,Passed$/);

  // A workspace export warns first.
  await app.showSidebar();
  const all = app.page.waitForEvent("download");
  await app.command("Export workspace");
  const dialog = app.page.getByRole("dialog", { name: "Export workspace" });
  await expect(dialog).toContainText("This file will hold 4 rows of data from 1 request. Anyone you give it to can read them.");
  await expect(dialog).toContainText('Secret and unsaved values are left out: note in "Get person".');
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await (await all).saveAs(info.outputPath("all.json"));
  const text = fs.readFileSync(info.outputPath("all.json"), "utf8");
  expect(text).toContain("Ripon");
  expect(text).not.toContain(SECRET);
  expect(file.buffer.toString("utf8")).toBe(before);
});

test("a file with rows is asked about: add or replace, and both can be undone", async ({ app }) => {
  await open(app);
  await dropFile(app.page.locator("#request-panel"), csvFile(CSV));
  await expect(row(app, 4)).toBeVisible();
  const more = csvFile("city,name,age\nEly,ed,7\n", "more.csv");
  const dialog = app.page.getByRole("dialog", { name: "Rows from more.csv" });

  await dropFile(grid(app), more);
  await expect(dialog).toContainText("The file has 1 row. This request has 4 rows already.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await column(app, "name")).toEqual(["ann", "bo", "cy", "di"]);

  await dropFile(grid(app), more);
  await dialog.getByRole("button", { name: "Add below" }).click();
  expect(await column(app, "name")).toEqual(["ann", "bo", "cy", "di", "ed"]);
  expect(await column(app, "age")).toEqual(["", "", "", "", "7"]);
  await app.page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row(app, 5)).toHaveCount(0);

  await dropFile(grid(app), more);
  await dialog.getByRole("button", { name: "Replace the 4 rows" }).click();
  expect(await column(app, "name")).toEqual(["ed"]);
  await app.page.getByRole("button", { name: "Undo", exact: true }).click();
  expect(await column(app, "name")).toEqual(["ann", "bo", "cy", "di"]);
  await app.page.getByRole("button", { name: "Redo", exact: true }).click();
  expect(await column(app, "name")).toEqual(["ed"]);
});

test("a file that is no CSV changes nothing and says why", async ({ app }) => {
  await open(app);
  await dropFile(app.page.locator("#request-panel"), csvFile('{"a": 1}', "data.json"));
  await expect(app.page.getByRole("dialog", { name: "Rows" })).toContainText("data.json isn't a CSV file. Choose a .csv, .tsv or .txt file.");
  await app.page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(app.page.locator(".rs")).toHaveCount(0);
});

test("rows are typed, corrected and sent with the keyboard alone", async ({ app, api }) => {
  people(api, ["ann", "bo", "eve"]);
  await open(app);
  await app.command("Add rows or a CSV");
  await expect(grid(app)).toContainText("Type a row, paste from a spreadsheet, or drop a CSV");
  await grid(app).focus();
  await app.page.keyboard.type("ann");
  await press(app, "Tab");
  await app.page.keyboard.type("Leeds");
  await press(app, "Enter");
  await app.page.keyboard.type("bo");
  await press(app, "Tab");
  await app.page.keyboard.type("York");
  await press(app, "Enter");
  expect(await column(app, "name")).toEqual(["ann", "bo"]);
  expect(await column(app, "city")).toEqual(["Leeds", "York"]);

  // Escape drops what was typed, F2 changes the text that is there, Delete empties the cell.
  await press(app, "ArrowUp");
  await expect(active(app)).toHaveText("bo");
  await app.page.keyboard.type("wrong");
  await press(app, "Escape");
  await expect(active(app)).toHaveText("bo");
  await press(app, "F2", "Backspace", "Backspace");
  await app.page.keyboard.type("eve");
  await press(app, "Tab");
  await expect(active(app)).toHaveText("York");
  await press(app, "Delete");
  expect(await column(app, "name")).toEqual(["ann", "eve"]);
  expect(await column(app, "city")).toEqual(["Leeds", ""]);
  await press(app, "Control+z");
  expect(await column(app, "city")).toEqual(["Leeds", "York"]);
  await press(app, "Control+y", "Control+z");
  expect(await column(app, "city")).toEqual(["Leeds", "York"]);

  // The focus leaves with Escape and Tab, and goes round to the button that sends.
  await expect(grid(app)).toBeFocused();
  await press(app, "Escape");
  await expect(said(app)).toHaveText("Press Tab to leave the rows.");
  await press(app, "Shift+Tab");
  await expect(grid(app)).not.toBeFocused();
  await sendRows(app).focus();
  await press(app, "Enter");
  await expect(count(app)).toHaveText("2 of 2 passed");
  await expect(said(app)).toHaveText("2 of 2 rows passed.");
  expect([...api.calls].sort()).toEqual([path("ann", "Leeds"), path("eve", "York")]);

  // Into the answer of a row with Enter, and back with Escape.
  await grid(app).focus();
  await press(app, "Control+Home", "Control+ArrowRight", "Enter");
  await expect(panel(app, 1)).toBeVisible();
  await expect(app.page.locator(".rs-panel-cell:focus")).toHaveCount(1);
  await press(app, "Escape");
  await expect(grid(app)).toBeFocused();
  await press(app, "Space");
  await expect(panel(app, 1)).toHaveCount(0);
});

test("a block is pasted, filled, copied, cut, moved and deleted as in a spreadsheet", async ({ app }) => {
  await open(app);
  await app.command("Add rows or a CSV");
  await grid(app).focus();
  await paste(app, "name\tcity\tage\nann\tLeeds\t1\nbo\tYork\t2\ncy\tBath\t3");
  expect(await column(app, "name")).toEqual(["ann", "bo", "cy"]);
  expect(await column(app, "age")).toEqual(["1", "2", "3"]);

  // Over cells that are there, and past the last row.
  await (await at(app, 3, "name")).click();
  await paste(app, 'cyd\t"two\nlines"\r\ndi\tHull');
  expect(await column(app, "name")).toEqual(["ann", "bo", "cyd", "di"]);
  expect(await column(app, "city")).toEqual(["Leeds", "York", "two\nlines", "Hull"]);
  expect(await copied(app)).toBe('cyd\t"two\nlines"\ndi\tHull');

  // One value fills what is selected.
  await (await at(app, 1, "city")).click();
  await press(app, "Shift+ArrowDown", "Shift+ArrowDown");
  await paste(app, "Ely");
  expect(await column(app, "city")).toEqual(["Ely", "Ely", "Ely", "Hull"]);
  expect(await copied(app, "cut")).toBe("Ely\nEly\nEly");
  expect(await column(app, "city")).toEqual(["", "", "", "Hull"]);
  await press(app, "Control+z", "Control+z");
  expect(await column(app, "city")).toEqual(["Leeds", "York", "two\nlines", "Hull"]);

  // Rows: select with the keyboard, move, insert, delete.
  await (await at(app, 4, "name")).click();
  await press(app, "Shift+Space", "Alt+ArrowUp", "Alt+ArrowUp");
  expect(await column(app, "name")).toEqual(["ann", "di", "bo", "cyd"]);
  await press(app, "Delete");
  expect(await column(app, "name")).toEqual(["ann", "bo", "cyd"]);
  await expect(grid(app)).toBeFocused();
  await press(app, "Insert");
  expect(await column(app, "name")).toEqual(["ann", "", "bo", "cyd"]);
  await press(app, "Control+a");
  await expect(app.page.getByText("4 rows selected")).toBeVisible();
  await app.page.getByRole("button", { name: "Delete 4 rows" }).click();
  await expect(app.page.locator(".rs-body .rs-row")).toHaveCount(0);
  await press(app, "Control+z");
  expect(await column(app, "name")).toEqual(["ann", "", "bo", "cyd"]);
});

test("columns are added, renamed and deleted, from the menu and from the keyboard", async ({ app }) => {
  await open(app);
  await addRows(app, csvFile(CSV));
  await menu(app, "Column city", "Insert column after");
  await grid(app).focus();
  await press(app, "Control+Home", "Control+ArrowUp", "ArrowRight", "ArrowRight");
  await expect(active(app)).toContainText("column3");
  await press(app, "F2", "Control+a");
  await app.page.keyboard.type("city");
  await press(app, "Enter");
  await expect(app.page.getByRole("alert")).toContainText('There is already a column "city".');
  await press(app, "ArrowUp", "F2", "Control+a");
  await app.page.keyboard.type("password");
  await press(app, "Enter");
  // The name of a credential: its values are not written.
  await expect(grid(app).getByRole("columnheader").nth(3)).toContainText("not saved");
  await press(app, "Control+ArrowUp", "Control+ArrowUp", "Enter");
  await expect(app.page.getByRole("menuitem", { name: "Delete column" })).toBeVisible();
  await press(app, "End", "Enter");
  await expect(grid(app).getByRole("columnheader").filter({ hasText: "password" })).toHaveCount(0);
  await expect(grid(app)).toBeFocused();
  await press(app, "Control+z");
  await expect(grid(app).getByRole("columnheader").filter({ hasText: "password" })).toHaveCount(1);
});

test("your own row is sent alone, with the value that is being typed", async ({ app, api }) => {
  people(api, ["ann", "zed"]);
  await open(app);
  await addRows(app, csvFile(CSV));
  await grid(app).focus();
  await press(app, "Control+Home", "ArrowUp");
  await app.page.keyboard.type("zed");
  await press(app, "Tab");
  await app.page.keyboard.type("Rye");
  await press(app, "Control+Enter");
  await expect(grid(app).locator(".rs-own .rs-status")).toHaveText("200");
  expect(api.calls).toEqual([path("zed", "Rye")]);
  // It stays apart from the rows.
  await expect(count(app)).toHaveText("4 rows");
  await grid(app).locator(".rs-own .rs-status").click();
  await expect(app.page.getByRole("group", { name: "Your own row, sent and answer" })).toContainText("zed street");
});

test("a missing column and a withheld value are named before anything is sent", async ({ app, api }) => {
  people(api);
  await open(app);
  await addRows(app, csvFile("name\nann\nbo\n"));
  const notice = app.page.locator(".rs-notice");
  await expect(notice).toContainText("No column or variable gives a value for {{city}}. It is sent as written.");
  await notice.getByRole("button", { name: "Add the column" }).click();
  await expect(notice).toHaveCount(0);
  await expect(grid(app).getByRole("columnheader").filter({ hasText: "{{city}}" })).toBeVisible();
  await menu(app, "Column city", "Do not save its values");
  await (await at(app, 2, "city")).click();
  await app.page.keyboard.type("York");
  await press(app, "Enter");
  await app.page.waitForTimeout(400);
  await app.start();
  await expect(notice).toContainText("Row 2 needs city again.");
  await expect(sendRows(app)).toHaveText("Send 1 row");
  await sendRows(app).click();
  await expect(verdict(app, 1)).toHaveText("Passed");
  await expect(verdict(app, 2)).toHaveText("");
  expect(api.calls).toEqual([path("ann", "")]);
});

test("production is asked first, with the request and the number of rows, and a double click sends once", async ({ app, api }) => {
  for (const name of ["ann", "bo", "cy", "di"]) api.on(`GET /production/people/${name}`, { json: {} });
  await open(app, { environment: "production" });
  await addRows(app, csvFile(CSV));
  await sendRows(app).dblclick();
  const dialog = app.page.getByRole("dialog", { name: /Send 4 rows of “Get person” to/ });
  await expect(dialog).toBeVisible();
  expect(api.calls).toEqual([]);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await sendRows(app).click();
  await dialog.getByRole("button", { name: /^Send 4 rows to/ }).click();
  await expect(count(app)).toHaveText("4 of 4 passed");
  expect(api.calls).toHaveLength(4);
});

test("a double click sends nothing twice", async ({ app, api }) => {
  people(api);
  await open(app);
  await addRows(app, csvFile(CSV));
  await sendRows(app).dblclick();
  await expect(count(app)).toHaveText("3 of 4 passed");
  const again = app.page.getByRole("button", { name: "Send 1 failed row again" });
  await again.dblclick();
  await expect.poll(() => api.calls.length).toBe(5);
  await app.page.waitForTimeout(300);
  expect(api.calls).toHaveLength(5);
  await expect(panel(app, 3)).toBeVisible();
  await panel(app, 3).getByRole("button", { name: "Send row 3 again" }).dblclick();
  await app.page.waitForTimeout(500);
  expect(api.calls).toHaveLength(6);
});

test("typing goes on during a run, which sends what was there at its start", async ({ app, api }) => {
  const names = Array.from({ length: 40 }, (_, i) => `p${i + 1}`);
  for (const name of names) api.on(`GET /local/people/${name}`, { status: 500, json: { name }, delayMs: 60 });
  await open(app, { more: { "batch-options": { concurrency: 1 } } });
  await addRows(app, csvFile("name,city\n" + names.map((n) => `${n},x`).join("\n")));
  await sendRows(app).click();
  await expect(sendRows(app)).toHaveAccessibleName("Stop");
  const last = await at(app, 6, "name");
  await last.click();
  await app.page.keyboard.type("changed");
  const editor = grid(app).locator("textarea");
  const box = await editor.boundingBox();
  await expect.poll(() => api.calls.length).toBeGreaterThan(8);
  // Rows failed above it. It is still where it was, with its text.
  expect(await editor.boundingBox()).toEqual(box);
  await expect(editor).toHaveValue("changed");
  await expect(editor).toBeFocused();
  // The end of the run opens rows. That waits for the cell too.
  await expect(count(app)).toHaveText("0 of 40 passed");
  await expect(app.page.locator(".rs-body .rs-panel")).toHaveCount(0);
  expect(await editor.boundingBox()).toEqual(box);
  await press(app, "Enter");
  await expect(last).toHaveText("changed");
  await expect(app.page.locator(".rs-row.open").first()).toBeVisible();
  // The next cell is where the keys are now. It stayed, and the rows opened around it.
  const after = (await active(app).boundingBox())!;
  expect(after.y).toBeCloseTo(box!.y + box!.height, 0);
  expect(api.calls).toContain(path("p6", "x"));
  expect(api.calls.join()).not.toContain("changed");
  expect(api.calls).toHaveLength(40);
});

test("a run that is stopped keeps what came back, and the rest can still be sent", async ({ app, api }) => {
  const names = Array.from({ length: 40 }, (_, i) => `p${i + 1}`);
  for (const name of names) api.on(`GET /local/people/${name}`, { json: { name }, delayMs: 60 });
  await open(app, { more: { "batch-options": { concurrency: 1 } } });
  await addRows(app, csvFile("name,city\n" + names.map((n) => `${n},x`).join("\n")));
  await sendRows(app).click();
  await expect.poll(() => api.calls.length).toBeGreaterThan(5);
  await sendRows(app).click();
  await expect(sendRows(app)).toHaveText(/^Send 40 rows/);
  const sent = api.calls.length;
  await app.page.waitForTimeout(300);
  expect(api.calls).toHaveLength(sent);
  expect(sent).toBeLessThan(40);
  await expect(verdict(app, 1)).toHaveText("Passed");
  await expect(verdict(app, 40)).toHaveCount(0);
});

test("the first ten failed rows open, and the others on request", async ({ app, api }) => {
  const names = Array.from({ length: 30 }, (_, i) => `p${i + 1}`);
  for (const [i, name] of names.entries()) api.on(`GET /local/people/${name}`, { status: i % 2 ? 503 : 200, json: { name } });
  await open(app);
  await addRows(app, csvFile("name,city\n" + names.map((n) => `${n},x`).join("\n")));
  await sendRows(app).click();
  await expect(count(app)).toHaveText("15 of 30 passed");
  const openRows = () => app.page.evaluate(() => document.querySelector(".rs-body")!.getBoundingClientRect().height);
  const line = (await row(app, 1).boundingBox())!.height;
  expect(await openRows()).toBe(30 * line + 10 * 240);
  await app.page.getByRole("button", { name: "Open all 15" }).click();
  await expect.poll(openRows).toBe(30 * line + 15 * 240);
  await menu(app, "Show: all rows", "Failed rows (15)");
  await expect.poll(openRows).toBe(15 * line + 15 * 240);
  await expect(app.page.getByRole("rowheader", { name: /^Row 2, failed/ })).toBeVisible();
  await menu(app, "Show: failed rows", "Close all rows");
  await expect.poll(openRows).toBe(15 * line);
});

test("a value in an answer becomes a column, for the rows that were sent and the next ones", async ({ app, api }) => {
  people(api);
  await open(app);
  await addRows(app, csvFile(CSV));
  await sendRows(app).click();
  await expect(count(app)).toHaveText("3 of 4 passed");
  await row(app, 1).locator(".rs-status").click();
  await panel(app, 1).getByText('"ann street"').click();
  await panel(app, 1).getByRole("button", { name: "Make a column" }).click();
  await expect(grid(app).getByRole("columnheader").filter({ hasText: "Street" })).toBeVisible();
  await expect.poll(() => column(app, "Street")).toEqual(["ann street", "bo street", expect.any(String), "di street"]);
  await panel(app, 1).getByText('"ann street"').click();
  await expect(panel(app, 1)).toContainText("This is already a column.");
  await menu(app, "Column Street", "Remove column");
  await expect(grid(app).getByRole("columnheader").filter({ hasText: "Street" })).toHaveCount(0);
  await panel(app, 1).getByRole("button", { name: "Make a column" }).click();
  await expect.poll(() => column(app, "Street")).toEqual(["ann street", "bo street", expect.any(String), "di street"]);
});

test("filters and sorts what is shown, and sends the rows shown", async ({ app, api }) => {
  people(api);
  await open(app);
  await addRows(app, csvFile(CSV + "ann,York\n"));
  await menu(app, "Column city", "Filter…");
  await app.page.getByLabel("Filter city").selectOption("York");
  await expect.poll(() => column(app, "name")).toEqual(["bo", "ann"]);
  // A row stays while it is changed, also when it no longer fits.
  await (await at(app, 2, "city")).click();
  await app.page.keyboard.type("Ely");
  await press(app, "Enter");
  expect(await column(app, "city")).toEqual(["Ely", "York"]);
  await app.page.getByRole("button", { name: "Send the 2 rows shown" }).click();
  await expect(verdict(app, 5)).toHaveText("Passed");
  expect([...api.calls].sort()).toEqual([path("ann", "York"), path("bo", "Ely")]);
  await app.page.getByRole("button", { name: "Apply again" }).click();
  await expect.poll(() => column(app, "city")).toEqual(["York"]);
  await menu(app, "Show: 1 of 5 rows", "All rows");
  await menu(app, "Column name", "Sort down");
  await expect.poll(() => column(app, "name")).toEqual(["di", "cy", "bo", "ann", "ann"]);
  await expect(grid(app).getByRole("columnheader").nth(1)).toHaveAttribute("aria-sort", "descending");
});

test("the rows stay with the request: another tab, a duplicate, the options", async ({ app }) => {
  await open(app);
  await addRows(app, csvFile(CSV));
  await expect(app.page.locator(".rs-foot")).toContainText("no delay · keep going after a failure");
  await app.page.getByRole("button", { name: "Change how rows are sent" }).click();
  const options = app.page.getByRole("dialog", { name: "How rows are sent" });
  await options.getByRole("group", { name: "Concurrent requests" }).getByRole("button", { name: "10", exact: true }).click();
  await options.getByLabel("Stop at the first failure").check();
  await options.getByRole("button", { name: "Done" }).click();
  await expect(app.page.locator(".rs-foot")).toContainText("10 at a time · no delay · stop at the first failure");
  await app.page.getByRole("button", { name: "Edit request" }).click();
  await expect(app.page.locator("#request-panel")).toBeVisible();
  await expect(app.page.getByRole("tab", { name: "Rows 4" })).toBeVisible();
  await app.openItem("List people");
  await expect(app.page.locator(".rs")).toHaveCount(0);
  await app.openItem("Get person");
  await app.page.getByRole("tab", { name: "Rows 4" }).click();
  expect(await column(app, "name")).toEqual(["ann", "bo", "cy", "di"]);
});

test("rows that cannot be saved say so, and a try later saves them", async ({ app }) => {
  await open(app);
  await addRows(app, csvFile(CSV));
  await app.page.waitForTimeout(300);
  await app.page.evaluate(() => {
    const real = IDBObjectStore.prototype.put;
    Object.assign(window, { heal: () => (IDBObjectStore.prototype.put = real) });
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("made up", "QuotaExceededError");
    };
  });
  await (await at(app, 1, "name")).click();
  await app.page.keyboard.type("amy");
  await press(app, "Enter");
  await expect(app.page.getByRole("alert")).toContainText("only on screen: there is no room left on this computer.");
  await app.page.evaluate(() => (window as unknown as { heal: () => void }).heal());
  await app.page.getByRole("button", { name: "Try again" }).click();
  await expect(app.page.getByRole("alert")).toHaveCount(0);
  await app.start();
  await expect(row(app, 1)).toContainText("amy");
});

test("in a small window it scrolls sideways, and the first column, status and time stay in view", async ({ app, api }) => {
  people(api);
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open(seed());
  await app.openItem("Get person");
  await expect(app.page.locator(".side-scrim")).toHaveCount(0);
  const wide = Array.from({ length: 20 }, (_, i) => `field${i + 1}`);
  await addRows(app, csvFile(`name,city,${wide.join(",")}\n${["ann", "bo", "cy"].map((n) => `${n},x,${wide.map((w) => `${w} of ${n} with a long value`).join(",")}`).join("\n")}`));
  await sendRows(app).click();
  await expect(count(app)).toHaveText("2 of 3 passed");
  const box = (await grid(app).boundingBox())!;
  for (const left of [0, 700, 99999]) {
    await grid(app).evaluate((el, x) => el.scrollTo(x, 0), left);
    for (const part of [".rs-first", ".rs-status", ".rs-time"]) {
      const cell = (await row(app, 1).locator(part).boundingBox())!;
      expect(cell.x, `${part} at ${left}`).toBeGreaterThanOrEqual(box.x);
      expect(cell.x + cell.width, `${part} at ${left}`).toBeLessThanOrEqual(box.x + box.width);
    }
  }
  // The arrow keys bring a cell out from under those that stay.
  await grid(app).focus();
  await press(app, "Control+Home", ...Array.from({ length: 12 }, () => "ArrowRight"));
  const cell = (await active(app).boundingBox())!;
  const first = (await row(app, 1).locator(".rs-first").boundingBox())!;
  const status = (await row(app, 1).locator(".rs-status").boundingBox())!;
  expect(cell.x).toBeGreaterThanOrEqual(first.x + first.width - 1);
  expect(cell.x + cell.width).toBeLessThanOrEqual(status.x + 1);
  expect(await app.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a screen reader gets the row, the column and the state of a cell", async ({ app, api }) => {
  people(api);
  await open(app);
  await addRows(app, csvFile(CSV));
  await sendRows(app).click();
  await expect(count(app)).toHaveText("3 of 4 passed");
  await expect(grid(app)).toHaveAttribute("aria-rowcount", "7");
  await expect(grid(app)).toHaveAttribute("aria-colcount", "6");
  await (await at(app, 3, "city")).click();
  const cell = app.page.locator(`[id="${await grid(app).getAttribute("aria-activedescendant")}"]`);
  await expect(cell).toHaveAttribute("role", "gridcell");
  await expect(cell).toHaveAttribute("aria-colindex", "3");
  await expect(cell.locator("..")).toHaveAttribute("aria-rowindex", "5");
  await expect(row(app, 3).getByRole("rowheader")).toHaveAccessibleName("Row 3, failed, open");
  await expect(grid(app).getByRole("columnheader").nth(2)).toHaveAttribute("aria-colindex", "3");
});

test("rows that cannot be read say why, change nothing, and open with Try again", async ({ app }) => {
  await open(app);
  await addRows(app, csvFile(CSV));
  await app.page.waitForTimeout(500);
  await app.openItem("List people");
  await app.start();
  // Reading waits until it is let go, and fails the first time.
  await app.page.evaluate(() => {
    const real = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function () {
      throw new DOMException("the disk said no", "UnknownError");
    };
    Object.assign(window, { heal: () => (IDBObjectStore.prototype.getAll = real) });
  });
  await app.openItem("Get person");
  const alert = app.page.getByRole("alert");
  await expect(alert).toContainText("the disk said no");
  await expect(alert).toContainText("Nothing was changed or deleted.");
  await expect(app.page.getByRole("grid")).toHaveCount(0);
  await app.shot("rows-not-read");
  await app.page.evaluate(() => (window as unknown as { heal: () => void }).heal());
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(row(app, 4)).toBeVisible();
  expect(await column(app, "name")).toEqual(["ann", "bo", "cy", "di"]);
});

test("long values stay on one line, are whole in the editor, and do not push anything away", async ({ app, api }) => {
  const long = "a rather long value that goes on ".repeat(40).trim();
  await open(app);
  await addRows(app, csvFile(`name,city,${"a_name_that_is_long_".repeat(6)}\nann,"${long}",x\nbo,"two\nlines",y\n`));
  api.on(`GET /local/people/ann`, { json: { name: long } });
  const height = async (n: number) => (await row(app, n).boundingBox())!.height;
  expect(await height(1)).toBe(await height(2));
  await sendRows(app).click();
  await expect(count(app)).toHaveText(/ passed$/);
  await (await at(app, 1, "city")).dblclick();
  await expect(app.page.locator(".rs-editor")).toHaveValue(long);
  await press(app, "Escape");
  await (await at(app, 2, "city")).dblclick();
  await expect(app.page.locator(".rs-editor")).toHaveValue("two\nlines");
  await press(app, "Escape");
  await expect(sendRows(app)).toBeInViewport();
  await expect(row(app, 1).locator(".rs-status")).toBeInViewport();
  expect(await app.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing scrolls the page").toBe(true);
  await app.shot("long-values");
});

test("failed rows that are sent again from Runs show it in the sheet as well", async ({ app, api }) => {
  people(api);
  await open(app);
  await addRows(app, csvFile(CSV));
  await sendRows(app).click();
  await expect(count(app)).toHaveText("3 of 4 passed");
  await expect(app.page.getByRole("button", { name: "Send 1 failed row again" })).toBeVisible();
  api.on("GET /local/people/cy", { json: { id: 2, name: "cy" } });
  await app.goTo("Runs");
  await app.root.locator(".runs-row").first().click();
  await app.root.locator(".runs-panel .runs-rerun-btn").first().click();
  await expect.poll(() => api.calls.filter((call) => call.includes("/people/cy")).length).toBe(2);
  await app.goTo("Library");
  await expect(count(app)).toHaveText("4 of 4 passed");
  await expect(verdict(app, 3)).toHaveText("Passed");
});
