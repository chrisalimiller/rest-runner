import { expect, test } from "../check";
import { count, csvFile, openReport, sendCsv, sendRows } from "../sheet";

test("Compare filters stay clear of the selected row with the sidebar open at 1280", async ({ app, api }) => {
  await app.page.setViewportSize({ width: 1280, height: 820 });
  let status = 200;
  api.on("GET /local/people/1", () => ({ status, json: { id: 1 } }));
  await app.open();
  await app.openItem("Get person");
  await sendCsv(app, csvFile("id\n1\n"));
  await expect(count(app)).toHaveText("1 of 1 passed");
  status = 500;
  await sendRows(app).click();
  await expect(count(app)).toHaveText("0 of 1 passed");
  await openReport(app);
  await app.root.getByRole("button", { name: /Compare with/ }).click();
  await expect(app.sidebar).toBeVisible();
  const slower = app.root.locator(".results-toolbar label").filter({ hasText: "Slower (0)" });
  const heading = app.root.getByRole("heading", { name: "Row 1", exact: true });
  await expect(slower).toBeVisible();
  await expect(heading).toBeVisible();
  await app.shot("sidebar-1280");
  const filter = (await slower.boundingBox())!;
  const detail = (await heading.boundingBox())!;
  expect(filter.x + filter.width <= detail.x || detail.x + detail.width <= filter.x
    || filter.y + filter.height <= detail.y || detail.y + detail.height <= filter.y,
  `Slower ${JSON.stringify(filter)} and Row 1 ${JSON.stringify(detail)} should not intersect`).toBe(true);
});
