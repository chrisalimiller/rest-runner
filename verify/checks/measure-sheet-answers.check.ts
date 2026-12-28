// Ten rows open at once, each with an answer of 1 MB: opening them, scrolling past them and typing.
import { collections, expect, request, saved } from "../check";
import { test } from "../measure";
import { addRows, at, csvFile, ended, grid, openAnswer, panel, row, sendRows } from "../sheet";

test("ten open rows with answers of 1 MB", async ({ app, measure }) => {
  test.setTimeout(120_000);
  const item = saved(request("big", "{{baseUrl}}/things/{{item}}", { name: "Get big thing" }));
  await app.open({ collections: [{ ...collections[0], items: [item] }] });
  await app.openItem("Get big thing");
  await addRows(app, csvFile(`item\n${Array.from({ length: 200 }, (_, i) => `row-${i + 1}`).join("\n")}`));
  // The page answers itself: ten of 1 MB, and small ones after that.
  await app.page.evaluate(() => {
    let sent = 0;
    const list = Array.from({ length: 9000 }, (_, id) => ({ id, name: `made-up item ${id}`, city: "Ripon", note: "x".repeat(50) }));
    const big = JSON.stringify({ list });
    window.fetch = async () => new Response(++sent <= 10 ? big : "{}", { status: 200, headers: { "content-type": "application/json", "x-size": String(big.length) } });
  });
  await sendRows(app).click();
  await ended(app);
  await measure("open a row with 1 MB", { reset: async () => { if (await panel(app, 1).isVisible()) await row(app, 1).locator(".rs-status").click(); }, run: () => row(app, 1).locator(".rs-status").click(), done: () => !!document.querySelector(".rs-panel [role=option]"), limits: { ms: 500 } });
  for (let n = 1; n <= 10; n++) await openAnswer(app, n);
  await measure("scroll past ten open rows of 1 MB", {
    reset: () => grid(app).evaluate((el) => void (el.scrollTop = 0)),
    run: () => grid(app).evaluate(async (el) => {
      for (let i = 0; i < 90; i++) {
        el.scrollTop += 60;
        await new Promise(requestAnimationFrame);
      }
    }),
    times: 3,
    // Two 60 Hz refresh intervals take 33.33 ms. Allow clock rounding and still catch a third interval.
    limits: { frameMs: 34, longTaskMs: 200 },
  });
  await grid(app).evaluate((el) => void (el.scrollTop = 0));
  await (await at(app, 1, "item")).click();
  await app.page.keyboard.type("typed");
  await app.page.keyboard.press("Enter");
  await expect(await at(app, 1, "item")).toHaveText("typed");
  expect(await app.page.evaluate(() => document.querySelectorAll("*").length)).toBeLessThan(20_000);
});
