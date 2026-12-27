// The pictures of the sheet. With `--base 888a1f41` the same moments of "Batch run", which it took the place of.
import { collections, expect, request, saved, test, type Api, type App } from "../check";
import { addRows, at, count, csvFile, grid, panel, row, sendRows } from "../sheet";

const CITIES = ["Leeds", "York", "Bath", "Hull", "Derby", "Truro", "Wells", "Ely", "Ripon", "Durham", "Exeter", "Lincoln"];
const people = csvFile(["name,city", ...CITIES.map((city, i) => `person${i + 1},${city}`)].join("\n"));
const many = csvFile(["name,city", ...Array.from({ length: 320 }, (_, i) => `person${i + 1},${CITIES[i % 12]}`)].join("\n"));

/** The last rows wait, so the run is caught on its way. */
function answer(api: Api, wait: () => number) {
  CITIES.forEach((city, i) => {
    const name = `person${i + 1}`;
    api.on(`GET /local/people/${name}`, () => (i === 2 ? { status: 404, json: { error: "not found", name } } : { json: { id: 101 + i, name, address: { city, country: "GB" }, active: i % 2 === 0 }, delayMs: i > 6 ? wait() : 5 }));
  });
}

async function open(app: App, theme: "light" | "dark", size: { width: number; height: number }) {
  await app.page.setViewportSize(size);
  const get = saved(request("get-person", "{{baseUrl}}/people/{{name}}?city={{city}}", { name: "Get person" }));
  await app.open({ theme, collections: [{ ...collections[0], items: [get, saved(request("list-people", "{{baseUrl}}/people", { name: "List people" }))] }] });
  await app.openItem("Get person");
}

for (const theme of ["light", "dark"] as const)
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }]) {
    const shot = (app: App, name: string) => app.shot(`${name}-${theme}-${size.width}`);

    test(`the moments of a sheet in ${theme} at ${size.width}`, async ({ app, api }, info) => {
      let wait = 60_000;
      answer(api, () => wait);
      await open(app, theme, size);
      if (info.project.name === "before") {
        const { page, root } = app;
        await app.command("Run with CSV");
        await expect(root.locator(".batch")).toBeVisible();
        await page.waitForTimeout(300);
        await shot(app, "empty");
        await root.locator(".batch input[type=file]").setInputFiles(people);
        const run = root.getByRole("button", { name: /^Run \d+ requests?$/ });
        await expect(run).toBeVisible();
        await page.waitForTimeout(300);
        await shot(app, "typing");
        await run.click();
        await expect(root.locator(".batch-results tbody tr")).toHaveCount(7);
        await shot(app, "running");
        wait = 5;
        await root.getByRole("button", { name: /^Stop/ }).click();
        await run.click();
        await expect(root.locator(".batch-results tbody tr")).toHaveCount(12);
        await expect(run).toBeVisible();
        await shot(app, "sheet");
        await root.locator(".batch-results tbody tr").first().click();
        await root.locator(".call-detail .tabs").getByRole("button", { name: "Response" }).click();
        await root.getByRole("listbox", { name: "Answer" }).getByRole("option", { name: "address.city" }).click();
        await root.getByRole("button", { name: "Make a column" }).click();
        await expect(root.locator(".batch-results th.capture-col").first()).toBeVisible();
        await page.waitForTimeout(300);
        await shot(app, "column");
      } else {
        await app.command("Add rows or a CSV");
        await expect(grid(app)).toBeVisible();
        await app.page.waitForTimeout(300);
        await shot(app, "empty");
        await addRows(app, people);
        await (await at(app, 2, "city")).click();
        await app.page.keyboard.type("Scarb");
        await shot(app, "typing");
        await app.page.keyboard.press("Escape");
        await sendRows(app).click();
        await expect(count(app)).toHaveText("7 of 12 rows sent");
        await shot(app, "running");
        wait = 5;
        await app.page.getByRole("button", { name: /^Stop/ }).click();
        await expect(count(app)).toHaveText("6 of 12 passed");
        await addRows(app, people);
        await sendRows(app).click();
        await expect(count(app)).toHaveText("11 of 12 passed");
        await expect(row(app, 3)).toHaveClass(/open/);
        await expect(grid(app).locator(".vp-scroll")).toBeVisible();
        await shot(app, "sheet");
        await row(app, 1).locator(".rs-status").click();
        await panel(app, 1).getByText('"Leeds"').click();
        await panel(app, 1).getByRole("button", { name: "Make a column" }).click();
        await expect(grid(app).locator(".rs-head .rs-pick")).toHaveCount(1);
        await app.page.waitForTimeout(300);
        await shot(app, "column");
      }
      await app.command("Export workspace");
      // Batch run kept no rows, so its export had nothing to warn of and began at once.
      if (info.project.name !== "before") await expect(app.page.getByRole("dialog", { name: "Export workspace" })).toBeVisible();
      await app.page.waitForTimeout(300);
      await shot(app, "export");
    });

    test(`many failed rows in ${theme} at ${size.width}`, async ({ app, api }, info) => {
      for (let i = 1; i <= 320; i++) api.on(`GET /local/people/person${i}`, i % 40 === 0 ? { json: { id: i } } : { status: 503, json: { error: "The made-up server is busy", retryAfter: 30, person: i } });
      await open(app, theme, size);
      if (info.project.name === "before") {
        await app.command("Run with CSV");
        await app.root.locator(".batch input[type=file]").setInputFiles(many);
        const run = app.root.getByRole("button", { name: /^Run \d+ requests?$/ });
        await run.click();
        await expect(app.root.getByRole("progressbar")).toHaveAttribute("aria-valuetext", /320 of 320|312 failed/, { timeout: 30_000 });
      } else {
        await addRows(app, many);
        await sendRows(app).click();
        await expect(count(app)).toHaveText("8 of 320 passed", { timeout: 30_000 });
        await expect(app.page.getByRole("button", { name: "Open all 312" })).toBeVisible();
      }
      await app.page.waitForTimeout(500);
      await shot(app, "failed");
    });
  }
