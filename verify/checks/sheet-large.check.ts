import { collections, expect, request, saved, test } from "../check";
import { addRows, at, csvFile, grid } from "../sheet";

test("30,000 rows open with a size note, scroll, and take an edit", async ({ app }) => {
  test.setTimeout(60_000);
  await app.page.setViewportSize({ width: 900, height: 600 });
  const item = saved(request("large-sheet", "{{baseUrl}}/people/{{name}}", { name: "Large sheet" }));
  await app.open({ collections: [{ ...collections[0], items: [item] }] });
  await app.openItem("Large sheet");
  const data = Array.from({ length: 30_000 }, (_, index) => `record-${index + 1},inbox`).join("\n");
  await addRows(app, csvFile(`name,queue\n${data}`, "large.csv"));
  await expect(grid(app)).toHaveAttribute("aria-rowcount", "30003");
  await expect(app.page.locator(".rs-notices")).toContainText("30,000 rows. Sheets are made for up to 10,000, so this one can be slow.");

  await grid(app).evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const last = await at(app, 30_000, "name");
  await expect(last).toBeInViewport();
  await expect(last).toHaveText("record-30000");
  await last.click();
  await app.page.keyboard.type("revised");
  await app.page.keyboard.press("Enter");
  await expect(last).toHaveText("revised");
});
