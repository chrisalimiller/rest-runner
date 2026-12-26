// Notices, Undo and secrets around the dialogs: what the review of the shell and dialogs pull request found.
import type { Page } from "@playwright/test";
import type { Environment } from "../../src/lib/environments";
import { environments, expect, suite, test, testCase } from "../check";
import { asWindows, holdNotices } from "../desktop";

type App = Parameters<Parameters<typeof test>[2]>[0]["app"];
const SECRET = "demo-secret-value";

const inKeychain = (page: Page) => page.evaluate(() => Object.fromEntries((window as any).__keychain));

const row = (id: string, key: string, value: string, secret = false) => ({ id, key, value, enabled: true, ...(secret ? { secret: true } : {}) });
const withVars = (secretOnDisk: string): Environment[] => [
  { ...environments[0], vars: [...environments[0].vars, row("local-s", "apiKey", secretOnDisk, true), row("local-p", "pageSize", "25"), row("local-e", "", "")] },
  environments[1],
];
const openEnvironments = async (app: App) => {
  await app.root.getByRole("button", { name: "Edit environments" }).click();
  const dialog = app.page.getByRole("dialog", { name: "Environments" });
  await expect(dialog).toBeVisible();
  return dialog;
};
const notice = (app: App, text: string | RegExp) => app.page.locator(".toast").filter({ hasText: text });
const keys = async (app: App) => (await app.stored<Environment[]>("environments")).map((e) => `${e.name}: ${e.vars.map((v) => v.key).filter(Boolean).join(",")}`);

/** Fills the browser's storage, so the next save is refused. */
const fillStorage = (page: Page) =>
  page.evaluate(() => {
    let filler = "";
    for (let n = 4_000_000; n > 100; n = Math.floor(n / 2))
      for (;;) {
        try {
          localStorage.setItem("filler", filler + "x".repeat(n));
          filler += "x".repeat(n);
        } catch {
          break;
        }
      }
  });

for (const [width, height] of [[900, 600], [1280, 850]] as const)
  test(`the notice about refused saves does not lie over the run settings sheet in the Windows app at ${width}x${height}`, async ({ app }) => {
    const { page } = app;
    await asWindows(page);
    await page.setViewportSize({ width, height });
    await app.open({ suites: [suite("smoke", "Smoke checks", [testCase("one", "List people", "{{baseUrl}}/people", [])])], more: { "test-open-suite": "smoke" } });
    await fillStorage(page);
    await app.root.getByRole("textbox", { name: "URL" }).fill(`http://api.example.test/${"long/".repeat(300)}`);
    await expect(page.locator(".save-failure")).toBeVisible();
    await app.section("Testing");
    await expect(page.locator(".save-failure")).toBeVisible();
    await app.root.getByRole("button", { name: /Run settings/ }).click();
    const sheet = page.getByRole("dialog", { name: "Run settings and data" });
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(400);
    await app.shot(`refused-sheet-${width}`);
    const [notice, box] = [(await page.locator(".save-failure").boundingBox())!, (await sheet.boundingBox())!];
    expect(box.y).toBeGreaterThanOrEqual(notice.y + notice.height);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
  });

for (const [width, height, density] of [[900, 600, "default"], [900, 600, "larger"], [1280, 850, "default"]] as const)
  test(`the notice about refused saves does not lie over a dialog in the Windows app at ${width}x${height}, ${density}`, async ({ app }) => {
    const { page } = app;
    await asWindows(page);
    await page.setViewportSize({ width, height });
    await app.open({ more: { density } });
    await fillStorage(page);
    await app.root.getByRole("textbox", { name: "URL" }).fill(`http://api.example.test/${"long/".repeat(300)}`);
    const refused = page.locator(".save-failure");
    await expect(refused).toBeVisible();
    const over: string[] = [];
    for (const [name, open] of [
      ["Environments", () => app.root.getByRole("button", { name: "Edit environments" }).click()],
      ["Import from cURL", () => app.command("Import from cURL…")],
      ["Settings", () => app.command("Settings and about")],
    ] as const) {
      await open();
      const dialog = page.getByRole("dialog", { name, exact: true });
      await expect(dialog).toBeVisible();
      if (name === "Environments") await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Local ".repeat(60));
      await page.waitForTimeout(300);
      await app.shot(`refused-${name.split(" ")[0]}-${width}-${density}`);
      const hidden = await dialog.evaluate((d) => {
        const n = document.querySelector(".save-failure")!.getBoundingClientRect();
        const hit = (r: DOMRect) => r.width > 0 && r.left < n.right && r.right > n.left && r.top < n.bottom && r.bottom > n.top;
        const items = [...d.querySelectorAll("h2, button, input, select, textarea")].filter((e) => hit(e.getBoundingClientRect()));
        return { dialog: hit(d.getBoundingClientRect()), covered: items.map((e) => `${e.tagName.toLowerCase()} ${(e.getAttribute("aria-label") ?? e.textContent ?? "").slice(0, 24)}`) };
      });
      if (hidden.dialog) over.push(`${name}: ${hidden.covered.join(", ")}`);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
    expect(over).toEqual([]);
  });

test("Undo in the older notice, after its environment was deleted too, loses nothing", async ({ app }) => {
  await app.open({ environments: withVars(SECRET) });
  const dialog = await openEnvironments(app);
  await dialog.getByRole("button", { name: "Remove row 3" }).click();
  await holdNotices(app.page);
  await dialog.getByRole("button", { name: /^Delete/ }).first().click();
  await expect(notice(app, "Deleted environment")).toBeVisible();
  await app.page.waitForTimeout(400);
  await app.shot("two-notices");
  const [older, newer] = [(await notice(app, "Deleted variable").boundingBox())!, (await notice(app, "Deleted environment").boundingBox())!];
  expect(older.y + older.height).toBeLessThanOrEqual(newer.y);
  await notice(app, "Deleted variable").getByRole("button", { name: "Undo" }).click();
  await notice(app, "Deleted environment").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => keys(app)).toEqual(["Local: baseUrl,apiKey,pageSize", "Production: baseUrl"]);
});

for (const what of ["variable", "environment"] as const)
  test(`Undo of ${what === "variable" ? "a variable" : "an environment"} after the dialog closed, while storage refuses writes, keeps the edit made since`, async ({ app }) => {
    const { page } = app;
    await app.open({ environments: withVars(SECRET) });
    let dialog = await openEnvironments(app);
    if (what === "variable") await dialog.getByRole("button", { name: "Remove row 3" }).click();
    else {
      await dialog.getByText("Production", { exact: true }).first().click();
      await dialog.getByRole("button", { name: /^Delete/ }).first().click();
    }
    const undo = page.locator(".toast").getByRole("button", { name: "Undo" });
    await expect(undo).toBeVisible();
    await holdNotices(page);
    await expect.poll(async () => (await keys(app)).join()).toBe(what === "variable" ? "Local: baseUrl,apiKey,Production: baseUrl" : "Local: baseUrl,apiKey,pageSize");
    await fillStorage(page);
    await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Renamed while storage is full ".repeat(20));
    await expect(page.locator(".save-failure")).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
    await undo.click();
    await app.root.getByRole("button", { name: "Edit environments" }).click();
    dialog = page.getByRole("dialog", { name: "Environments" });
    await page.waitForTimeout(250);
    await app.shot(`refused-undo-${what}`);
    await expect(dialog.getByText(/^Renamed while/).first()).toBeVisible();
    await expect(dialog.getByText("Production", { exact: true }).first()).toBeVisible();
  });

for (const reads of ["wait", "fail"] as const)
  test(`a secret deleted while the keychain ${reads === "wait" ? "is being read" : "cannot be read"} comes back with Undo`, async ({ app }) => {
    test.setTimeout(45_000);
    const { page } = app;
    await asWindows(page, { keychain: { local: { "local-s": SECRET }, prod: { "prod-s": "demo-other-value" } }, reads });
    const [here, there] = withVars("");
    await app.open({ environments: [here, { ...there, id: "prod", vars: [...there.vars, row("prod-s", "otherKey", "", true)] }] });
    let dialog = await openEnvironments(app);
    await dialog.getByRole("button", { name: "Remove row 2" }).click();
    await holdNotices(page);
    await expect(notice(app, "apiKey")).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
    // The keychain answers now: by itself, or because the person pressed Retry.
    await page.evaluate(() => (window as any).__finishReads());
    if (reads === "fail") {
      await page.getByRole("button", { name: "Retry" }).first().click();
    }
    await page.waitForTimeout(500);
    await notice(app, "apiKey").getByRole("button", { name: "Undo" }).click();
    dialog = await openEnvironments(app);
    await expect(dialog.getByRole("textbox", { name: "Variable name 2" }).or(dialog.locator('[data-row-name="local-s"]')).first()).toHaveValue("apiKey");
    await page.waitForTimeout(300);
    const show = dialog.getByRole("button", { name: "Show value of apiKey" });
    if (await show.isEnabled()) await show.click();
    await app.shot(`undo-after-${reads}`);
    expect(JSON.parse((await inKeychain(page)).local ?? "{}")).toEqual({ "local-s": SECRET });
  });
