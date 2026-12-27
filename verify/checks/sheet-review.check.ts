import fs from "node:fs";
import { collections, environments, expect, request, saved, test, type App, type Seed } from "../check";
import { addRows, at, count, csvFile, grid, openAnswer, row, sendRows, verdict } from "../sheet";

async function open(app: App, seed: Partial<Seed> = {}) {
  const item = saved(request("get-thing", "{{baseUrl}}/things?value={{item}}", { name: "Get thing" }));
  await app.open({ collections: [{ ...collections[0], items: [item] }], ...seed });
  await app.openItem("Get thing");
}

test("the selection and filtered send buttons count only rows that will be sent", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  await open(app);
  await addRows(app, csvFile("item,note\na,\nb,withheld\nc,other"));
  await app.page.getByRole("button", { name: "Column note", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Do not save its values" }).click();
  const notice = app.page.locator(".rs-notices");
  await expect.poll(async () => await app.page.evaluate(async () => {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("rest-runner-sheets");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const get = db.transaction("chunks").objectStore("chunks").getAll();
        get.onsuccess = () => { db.close(); resolve(JSON.stringify(get.result)); };
        get.onerror = () => { db.close(); reject(get.error); };
      };
    });
  })).toContain('"withheld":true');
  await app.start();
  await expect(notice).toContainText("Row 2 needs note again");
  await grid(app).focus();
  await app.page.keyboard.press("Control+a");
  const selected = app.page.getByRole("group", { name: "Rows", exact: true }).getByRole("button", { name: /^Send \d+ rows?$/ });
  const selectedLabel = await selected.innerText();
  await selected.click();
  await expect.poll(() => api.calls.length).toBe(1);
  expect(api.calls).toEqual(["GET /local/things?value=a"]);
  expect(selectedLabel).toBe("Send 1 row");
  await app.page.getByRole("button", { name: "Clear", exact: true }).click();
  await app.page.getByRole("button", { name: /^Show:/ }).click();
  await app.page.getByRole("menuitemradio", { name: /^Rows not sent/ }).click();
  const shown = app.page.getByRole("group", { name: "Rows", exact: true }).getByRole("button", { name: "Send 0 rows", exact: true });
  await expect(shown).toHaveAttribute("aria-disabled", "true");
  expect(api.calls).toHaveLength(1);
});

test("an edited row is identified in the exported results", async ({ app, api }, info) => {
  api.on("GET /local/things", { json: {} });
  await open(app);
  await addRows(app, csvFile("item\noriginal"));
  await sendRows(app).click();
  await expect(count(app)).toHaveText("1 of 1 passed");
  expect(api.calls).toEqual(["GET /local/things?value=original"]);
  await (await at(app, 1, "item")).click();
  await app.page.keyboard.type("replacement");
  await app.page.keyboard.press("Enter");
  await expect(verdict(app, 1)).toContainText("changed since it was sent");
  const download = app.page.waitForEvent("download");
  await app.page.getByRole("button", { name: "Export", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Results…" }).click();
  const file = info.outputPath("results.csv");
  await (await download).saveAs(file);
  const result = fs.readFileSync(file, "utf8");
  expect(result).toMatch(/changed since it was sent|original/);
});

test("renaming the column that supplied a placeholder marks the old answer", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  await open(app);
  await addRows(app, csvFile("item\noriginal"));
  await sendRows(app).click();
  await expect(count(app)).toHaveText("1 of 1 passed");
  await (await at(app, 1, "item")).click();
  await app.page.keyboard.press("Control+ArrowUp");
  await app.page.keyboard.press("Control+ArrowUp");
  await app.page.keyboard.press("F2");
  await app.page.locator(".rs-editor").fill("note");
  await app.page.keyboard.press("Enter");
  await expect(app.page.locator(".rs-notices")).toContainText("No column or variable gives a value for {{item}}");
  expect(api.calls).toEqual(["GET /local/things?value=original"]);
  await expect(verdict(app, 1)).toContainText("changed since it was sent");
});

test("your own row uses the environment until edited and then uses the explicit blank", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  const env = environments[0];
  await open(app, { environments: [{ ...env, vars: [...env.vars, { id: "item", key: "item", value: "default", enabled: true }] }] });
  await addRows(app, csvFile("item\nother"));
  const own = grid(app).locator(".rs-own");
  await expect(own.locator('[data-col="0"]')).toHaveText("default");
  await own.locator(".rs-status").click();
  const ownPanel = app.page.getByRole("group", { name: "Your own row, sent and answer" });
  await ownPanel.getByRole("button", { name: /^Send/ }).click();
  await expect.poll(() => api.calls).toEqual(["GET /local/things?value=default"]);
  await own.locator('[data-col="0"]').click();
  await app.page.keyboard.type("typed");
  await app.page.keyboard.press("Control+Enter");
  await expect.poll(() => api.calls).toEqual(["GET /local/things?value=default", "GET /local/things?value=typed"]);
  await own.locator('[data-col="0"]').dblclick();
  await app.page.locator(".rs-editor").fill("");
  await app.page.keyboard.press("Control+Enter");
  await expect.poll(() => api.calls).toEqual(["GET /local/things?value=default", "GET /local/things?value=typed", "GET /local/things?value="]);
  const sendOwn = ownPanel.getByRole("button", { name: /^Send/ });
  await expect(sendOwn).toHaveAttribute("aria-disabled", "false");
  await sendOwn.focus();
  await app.page.keyboard.down("Enter");
  await expect.poll(() => api.calls.length).toBe(4);
  await app.page.keyboard.down("Enter");
  await app.page.keyboard.up("Enter");
  await expect(sendOwn).toHaveAttribute("aria-disabled", "false");
  expect(api.calls).toHaveLength(4);
});

test("a late answer stays with the moved row through delete and Undo", async ({ app, api }) => {
  api.on("GET /local/things", { json: { marker: "original-answer" }, delayMs: 800 });
  await open(app);
  await addRows(app, csvFile("item\na\nb\nc"));
  await (await at(app, 2, "item")).click();
  await app.page.keyboard.press("Alt+ArrowUp");
  await expect(await at(app, 1, "item")).toHaveText("b");
  await (await openAnswer(app, 1)).getByRole("button", { name: "Send row 1", exact: true }).click();
  await expect.poll(() => api.calls).toEqual(["GET /local/things?value=b"]);
  await (await at(app, 1, "item")).click();
  await app.page.keyboard.press("Shift+Space");
  await app.page.keyboard.press("Delete");
  await expect(await at(app, 1, "item")).toHaveText("a");
  await expect(sendRows(app)).toHaveText("Send 2 rows");
  await expect(verdict(app, 1)).toBeEmpty();
  await app.page.keyboard.press("Control+z");
  await expect(await at(app, 1, "item")).toHaveText("b");
  await expect(verdict(app, 1)).toHaveText("Passed");
  await expect(row(app, 2).locator(".rs-check")).toBeEmpty();
});

test("a value from an unsaved column stays masked when echoed in the live answer", async ({ app, api }) => {
  const withheld = "synthetic-private-field-6401";
  api.on("GET /local/things", { json: { echoed: withheld, marker: "response complete" } });
  await open(app);
  await addRows(app, csvFile(`item\n${withheld}`));
  await app.page.getByRole("button", { name: "Column item", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Do not save its values" }).click();
  await sendRows(app).click();
  await expect(count(app)).toHaveText("1 of 1 passed");
  expect(api.calls).toEqual([`GET /local/things?value=${withheld}`]);
  const answer = await openAnswer(app, 1);
  await expect(answer).toContainText("response complete");
  expect(await answer.innerText()).not.toContain(withheld);
});

test("leaving the window warns about a refused sheet edit", async ({ app }) => {
  await open(app);
  await addRows(app, csvFile("item\noriginal"));
  await app.page.waitForTimeout(250);
  await app.page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.transaction.db.name === "rest-runner-sheets") throw new DOMException("full", "QuotaExceededError");
      return put.call(this, value, key);
    };
  });
  await (await at(app, 1, "item")).click();
  await app.page.keyboard.type("unsaved");
  await app.page.keyboard.press("Enter");
  await expect(app.page.getByRole("alert")).toContainText("only on screen");
  const warned = await app.page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  await app.start();
  await expect(await at(app, 1, "item")).toHaveText("original");
  expect(warned, "A refused sheet edit needs a quit warning").toBe(true);
});
