import { collections, expect, request, saved, test, type App, type Seed } from "../check";
import { addRows, at, count, csvFile, grid, openAnswer, row, sendRows } from "../sheet";

async function open(app: App, seed: Partial<Seed> = {}) {
  const item = saved(request("inputs", "{{baseUrl}}/things?value={{item}}", { name: "Get thing" }));
  await app.open({ collections: [{ ...collections[0], items: [item] }], ...seed });
  await app.openItem("Get thing");
}

test("semicolon and tab files retain text, and ragged lines and duplicate headers are described", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  await open(app);
  const text = '\uFEFFitem;;item\r\nfirst;"quoted;value";a\r\nsecond;;b\r\nthird;short\r\nfourth;full;d;extra\r\n';
  await addRows(app, csvFile(text, "semicolon.csv"));
  await expect(grid(app).getByRole("columnheader").nth(2)).toContainText("column2");
  await expect(grid(app).getByRole("columnheader").nth(3)).toContainText("item_2");
  await expect(row(app, 1).locator('[data-col="1"]')).toHaveText("quoted;value");
  await expect(row(app, 3).locator('[data-col="2"]')).toBeEmpty();
  await expect(app.page.locator(".rs-notices")).toContainText("appears more than once");
  await expect(app.page.locator(".rs-notices")).toContainText("2 row(s) have a different number of values");
  await sendRows(app).click();
  await expect(count(app)).toHaveText("4 of 4 passed");
  expect([...api.calls].sort()).toEqual(["first", "fourth", "second", "third"].map((v) => `GET /local/things?value=${v}`));
  await addRows(app, csvFile('item\tnote\r\ntab\t"a ""quote""\r\non two lines"\r\n', "table.tsv"));
  await expect(row(app, 1).locator('[data-col="1"]')).toHaveText('a "quote" on two lines');
  await expect(row(app, 2)).toHaveCount(0);
});

test("a UTF-16 file with a BOM keeps its text, and a binary file leaves those rows alone", async ({ app }) => {
  await open(app);
  await addRows(app, { ...csvFile("", "wide.csv"), buffer: Buffer.from("\uFEFFitem\nété", "utf16le") });
  await expect(await at(app, 1, "item")).toHaveText("été");
  const input = app.page.locator(".rs-file");
  await input.setInputFiles({ ...csvFile("", "binary.csv"), buffer: Buffer.from([0, 1, 2, 3, 4, 5]) });
  await expect(app.page.locator(".rs-notices")).toContainText("binary.csv looks like a binary file");
  await expect(await at(app, 1, "item")).toHaveText("été");
  await expect(app.page.getByRole("dialog", { name: "Rows from binary.csv" })).toHaveCount(0);
});

for (const [theme, density, variables] of [["light", "compact", false], ["dark", "comfortable", true]] as const) {
  test(`40 columns and a 1 MiB answer fit at 900x600 in ${theme}, ${density}`, async ({ app, api }) => {
    api.on("GET /local/things", { json: { payload: "x".repeat(1024 * 1024 - 100), marker: "Last value" } });
    await open(app, { theme, more: { density } });
    const headers = ["item", ...Array.from({ length: 39 }, (_, i) => `field${i + 1}`)];
    const data = ["wide", ...Array.from({ length: 38 }, (_, i) => `value${i + 1}`), "long cell ".repeat(150)];
    await addRows(app, csvFile([headers.join(","), data.join(",")].join("\n")));
    await app.page.setViewportSize({ width: 900, height: 600 });
    if (variables) {
      await app.page.locator('footer button[title^="Variables"]').click();
      await expect(app.page.getByPlaceholder("Filter by name")).toBeVisible();
    }
    await expect(grid(app)).toHaveAttribute("aria-colcount", "44");
    await sendRows(app).click();
    await expect(count(app)).toHaveText("1 of 1 passed");
    expect(api.calls).toEqual(["GET /local/things?value=wide"]);
    const before = await row(app, 1).locator(".rs-first").boundingBox();
    await grid(app).evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    expect(await grid(app).evaluate((el) => el.scrollLeft)).toBeGreaterThan(1000);
    expect((await row(app, 1).locator(".rs-first").boundingBox())?.x).toBe(before?.x);
    for (const column of [".rs-first", ".rs-status", ".rs-time"]) {
      await expect(row(app, 1).locator(column)).toBeInViewport();
    }
    await grid(app).evaluate((el) => { el.scrollLeft = 0; });
    const answer = await openAnswer(app, 1);
    await expect(answer).toContainText("Last value");
    await expect(answer.getByRole("button", { name: "Details" })).toBeInViewport();
  });
}
