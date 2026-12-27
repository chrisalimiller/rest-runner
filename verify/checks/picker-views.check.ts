import { expect, test, type App } from "../check";

const longName = "a_very_long_name_".repeat(14);
const PLACES = ["city", "count", "active", "middle", "note"];
const body = {
  city: "London", count: 12, active: true, middle: null, note: "",
  [longName]: { [longName]: "deep under long names" },
  sentence: "A long sentence that goes on. ".repeat(12),
  long: "x".repeat(700),
  orders: Array.from({ length: 30 }, (_, i) => ({ total: i * 10 })),
};
async function open(app: App, theme: "dark" | "light", density: string, size: { width: number; height: number }, columns = 0) {
  await app.page.setViewportSize({ width: 1280, height: 820 });
  const rules = Array.from({ length: columns }, (_, i) => ({ id: `r${i}`, label: i % 3 ? `Total, item ${i + 1}` : `A rather long column name ${i}`, path: `$.orders[${i}].total` }));
  await app.open({ theme, more: { density, ...(columns ? { "batch-captures": [["get-person", rules]] } : {}) } });
  await app.page.getByText("Get person", { exact: true }).click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n") });
  await app.root.getByRole("button", { name: "Run 2 requests" }).click();
  await expect(app.root.getByRole("button", { name: /run explorer/ })).toBeVisible();
  await app.root.locator(".batch-results tbody tr").first().click();
  await app.root.locator(".call-detail .tabs").getByRole("button", { name: "Response" }).click();
  await app.page.setViewportSize(size);
  await app.page.waitForTimeout(350);
}
/** The contrast of an element's text on everything painted behind it. */
const contrast = (e: Element) => {
  const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const stack: string[] = [];
  for (let n: Element | null = e; n; n = n.parentElement) stack.unshift(getComputedStyle(n).backgroundColor);
  const px = (colors: string[]) => { cv.globalCompositeOperation = "source-over"; cv.fillStyle = "#fff"; cv.fillRect(0, 0, 1, 1); for (const c of colors) { cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); } return [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const lum = (rgb: number[]) => { const [r, g, b] = rgb.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const a = lum(px([...stack, getComputedStyle(e).color])), b = lum(px(stack));
  return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
};

for (const theme of ["dark", "light"] as const) {
  test(`contrast, resting and pointed at, ${theme}`, async ({ app, api }) => {
    for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: body });
    await open(app, theme, "default", { width: 1280, height: 820 });
    const box = app.root.getByRole("listbox", { name: "Answer" });
    const out: Record<string, number[]> = {};
    for (const name of PLACES) {
      const v = box.getByRole("option", { name: new RegExp(`^${name}:`) });
      await app.page.mouse.move(5, 5);
      const rest = await v.evaluate(contrast);
      await v.hover();
      out[name] = [rest, await v.evaluate(contrast)];
    }
    await box.getByRole("option", { name: /^count:/ }).hover();
    await app.shot(`number-${theme}`);
    for (const [name, pair] of Object.entries(out)) for (const c of pair) expect.soft(c, name).toBeGreaterThanOrEqual(4.5);
  });
  for (const [w, h] of [[900, 600], [1280, 820]]) {
    for (const density of ["default", "larger"]) {
      test(`long names and 20 columns, ${theme}, ${w}x${h}, ${density}`, async ({ app, api }) => {
        for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: body });
        await open(app, theme, density, { width: w, height: h }, 20);
        const box = app.root.getByRole("listbox", { name: "Answer" });
        await box.focus();
        for (let i = 0; i < 5; i++) await app.page.keyboard.press("ArrowDown");
        await app.page.keyboard.press("Enter");
        await app.page.waitForTimeout(100);
        await expect(app.root.locator(".vp-said")).toContainText("There are 20 columns, which is the most.");
        expect.soft((await box.boundingBox())!.height).toBeGreaterThan(40);
        expect.soft(await app.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
        await expect.soft(app.root.getByRole("option", { name: new RegExp(`^${longName}\\.`) })).toBeInViewport();
        await app.shot(`long-${theme}-${w}-${density}`);
      });
    }
  }
}
