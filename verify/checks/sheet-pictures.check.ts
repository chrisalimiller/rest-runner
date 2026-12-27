// The pictures of the sheet. With `--base` the same moments of "Batch run", which it took the place of.
import { expect, test, type App, type Api } from "../check";
import { addRows, csvFile, grid, row, sendRows } from "../sheet";

const CITIES = ["Leeds", "York", "Bath", "Hull", "Derby", "Truro", "Wells", "Ely", "Ripon", "Durham", "Exeter", "Lincoln"];
const people = csvFile(["name,city", ...CITIES.map((city, i) => `person${i + 1},${city}`)].join("\n"));

function answer(api: Api, slow = 0) {
  CITIES.forEach((city, i) => {
    const name = `person${i + 1}`;
    api.on(`GET /local/people/${name}`, name === "person3" ? { status: 404, json: { error: "not found" } } : { json: { id: 100 + i, name, address: { city, country: "GB" }, active: i % 2 === 0 }, delayMs: i > 6 ? slow : 5 });
  });
}

const seed = (theme: "light" | "dark") => ({
  theme,
  collections: undefined,
  more: {},
});

/** In a narrow window it lies over the page until an item is opened. */
async function closeSidebar(app: App) {
  await expect(app.page.locator(".side-scrim")).toHaveCount(0);
}

async function open(app: App, theme: "light" | "dark", size: { width: number; height: number }) {
  await app.page.setViewportSize(size);
  await app.open(seed(theme));
  await app.openItem("Get person");
  await closeSidebar(app);
  const url = app.page.getByRole("textbox", { name: "URL" }).first();
  await url.fill("{{baseUrl}}/people/{{name}}?city={{city}}");
}

for (const theme of ["light", "dark"] as const)
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }]) {
    test(`looks like the mockup in ${theme} at ${size.width}`, async ({ app, api }) => {
      answer(api);
      await open(app, theme, size);
      await addRows(app, people);
      await sendRows(app).click();
      await expect(app.page.locator(".rs-count")).toHaveText("11 of 12 passed");
      await expect(row(app, 3)).toHaveClass(/open/);
      await expect(grid(app).locator(".vp-scroll")).toBeVisible();
      await app.shot(`sheet-${theme}-${size.width}`);
    });
  }
