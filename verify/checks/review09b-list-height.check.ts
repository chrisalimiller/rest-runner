// The height of "Where this request is used" beside a long answer: while the window changes, when the answer arrives, and
// the last use reached with the keyboard.
import { expect, request, saved, suite, test, type App, type Seed } from "../check";

const base: Seed = { collections: [{ id: "requests", name: "Requests", items: [saved(request("source", "{{baseUrl}}/source", { name: "Request source" }))] }], more: { expanded: ["requests"] } };
const linked = (id: string) => ({ id, name: id, enabled: true, request: { kind: "linked", requestId: "source", overrides: {} }, preScript: "", postScript: "", assertions: [] });
const region = (app: App) => app.root.getByRole("region", { name: "Where this request is used" });
const toggle = (app: App) => region(app).getByRole("button", { name: /^Where this request is used/ });
const open = async (app: App) => {
  await app.openItem("Request source");
  await expect(app.root.getByRole("textbox", { name: "URL" })).toBeVisible();
};
const uses = (count: number) => [{ ...suite("s", "Many checks", []), cases: Array.from({ length: count }, (_, i) => linked(`case-${i}`)) }] as unknown as Seed["suites"];
const long = { json: { lines: Array.from({ length: 130 }, (_, i) => `Made-up line ${i}`) } };
/** What the list and the answer do on every frame, until `stop`. */
const watchHeights = (app: App) =>
  app.page.evaluate(() => {
    const seen: string[] = [];
    let last = "";
    (window as unknown as { heights: string[] }).heights = seen;
    const look = () => {
      const list = document.querySelector<HTMLElement>(".where-used-body");
      const now = `${list ? list.offsetHeight : "folded"}/${document.querySelector<HTMLElement>(".response-body")?.offsetHeight ?? "none"}`;
      if (last !== now) seen.push(now);
      last = now;
      requestAnimationFrame(look);
    };
    look();
  });
const heights = (app: App) => app.page.evaluate(() => (window as unknown as { heights: string[] }).heights.splice(0));

for (const density of ["default", "compact", "larger"] as const)
  test(`the list settles at once while the window changes, ${density}`, async ({ app, api }) => {
    api.on("GET /local/source", long);
    await app.page.setViewportSize({ width: 1280, height: 820 });
    await app.open({ ...base, suites: uses(30), more: { ...base.more, density } });
    await open(app);
    await app.root.getByRole("button", { name: /^Send/ }).click();
    await expect(app.root.locator(".response-body")).toContainText("Made-up line 0");
    await watchHeights(app);
    const at: Record<string, string> = {};
    const problems: string[] = [];
    for (const [width, height] of [[1280, 820], [1180, 760], [1000, 700], [961, 651], [960, 650], [900, 600], [1000, 700], [1280, 820]] as const) {
      await app.page.setViewportSize({ width, height });
      await app.page.waitForTimeout(250);
      const changes = await heights(app);
      await app.page.waitForTimeout(250);
      const later = await heights(app);
      if (later.length > 0) problems.push(`${width}x${height} goes on changing: ${later.join(" ")}`);
      if (changes.length > 3) problems.push(`${width}x${height} took ${changes.length} steps: ${changes.join(" ")}`);
      const now = await app.page.evaluate(() => `${document.querySelector<HTMLElement>(".where-used-body")?.offsetHeight ?? "folded"}/${document.querySelector<HTMLElement>(".response-body")?.offsetHeight}`);
      const key = `${width}x${height}`;
      if (at[key] && at[key] !== now) problems.push(`${key} was ${at[key]} and is ${now} on the way back`);
      at[key] = now;
    }
    expect(problems).toEqual([]);
  });

for (const sizes of [[660, 690, 720, 750], [780, 820, 900]])
  test(`an open list stays open and where it is when the answer arrives, ${sizes[0]} to ${sizes.at(-1)} px high`, async ({ app, api }) => {
  api.on("GET /local/source", { ...long, delayMs: 300 });
  await app.open({ ...base, suites: uses(30) });
  const problems: string[] = [];
  for (const height of sizes) {
    await app.page.setViewportSize({ width: 1280, height });
    await app.start();
    await open(app);
    await app.page.waitForTimeout(200);
    await watchHeights(app);
    const list = () => app.page.evaluate(() => document.querySelector<HTMLElement>(".where-used-body")?.offsetHeight ?? 0);
    const before = await list();
    await app.root.getByRole("button", { name: /^Send/ }).click();
    await expect(app.root.locator(".response-body")).toContainText("Made-up line 0");
    await app.page.waitForTimeout(200);
    const after = await list();
    const seen = await heights(app);
    if (Math.abs(after - before) > 12) problems.push(`${height}: ${before} px before the answer, ${after} px after it (${seen.join(" ")})`);
  }
  expect(problems).toEqual([]);
});

for (const [width, height, zoom] of [[1280, 820, 1], [900, 600, 1], [1280, 820, 1.5]] as const)
  test(`the last of 200 uses is reached with the keyboard at ${width}x${height}, zoom ${zoom}`, async ({ app, api }) => {
    api.on("GET /local/source", long);
    // Zoom makes the window smaller in CSS pixels.
    await app.page.setViewportSize({ width: Math.round(width / zoom), height: Math.round(height / zoom) });
    await app.open({ ...base, suites: uses(200) });
    await open(app);
    const scrim = app.page.locator(".side-scrim");
    // Opening the request closes the sidebar that lies over it.
    await expect(scrim).toHaveCount(0);
    if ((await toggle(app).getAttribute("aria-expanded")) === "false") await toggle(app).press("Enter");
    await expect(region(app).getByRole("listitem")).toHaveCount(200);
    await app.page.evaluate(() => {
      const all = [...document.querySelectorAll<HTMLElement>(".where-used-list button")];
      all.at(-2)!.focus();
    });
    await app.page.keyboard.press("Tab");
    const last = region(app).getByRole("listitem").last().getByRole("button", { name: /^Open / });
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: 1 });
    // Folding puts the list away, and Tab does not land in it.
    await toggle(app).press("Enter");
    await expect(region(app).getByRole("listitem")).toHaveCount(0);
    await toggle(app).press("Enter");
    await expect(region(app).getByRole("listitem")).toHaveCount(200);
    await expect(toggle(app)).toBeFocused();
  });
