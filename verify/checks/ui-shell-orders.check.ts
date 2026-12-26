// Dialogs, notices and Undo in orders a person may try: a long random walk with the keyboard, and Undo after more edits.
import type { Page } from "@playwright/test";
import type { Environment } from "../../src/lib/environments";
import { environments, expect, suite, test, testCase } from "../check";
import { holdNotices } from "../desktop";

type App = Parameters<Parameters<typeof test>[2]>[0]["app"];
const SECRET = "demo-secret-value";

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

const place = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    const open = [...document.querySelectorAll('[aria-modal="true"]')].filter((e) => !e.closest("[inert]"));
    const inside = open.find((d) => d.contains(el));
    return { dialogs: open.map((d) => d.getAttribute("aria-label")), at: el?.closest(".toast-region") ? "notice" : inside ? inside.getAttribute("aria-label") : `page: ${el?.tagName} ${el?.className}` };
  });

/** A small repeatable random source. */
const random = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

for (const seedNumber of [1, 2])
  test(`random Tab, Shift+Tab, Escape and Undo over nested dialogs, run ${seedNumber}`, async ({ app }) => {
    test.setTimeout(60_000);
    const { page } = app;
    const next = random(seedNumber * 7919);
    const trail: string[] = [];
    for (let round = 0; round < 4; round++) {
      await app.open({ environments: withVars(SECRET) });
      const dialog = await openEnvironments(app);
      const size = dialog.getByRole("button", { name: "Remove row 3" });
      await size.click();
      await holdNotices(page);
      await dialog.getByRole("textbox", { name: "Search environments" }).focus();
      for (let step = 0; step < 45; step++) {
        const before = await place(page);
        const dice = next();
        const key = dice < 0.4 ? "Tab" : dice < 0.75 ? "Shift+Tab" : dice < 0.87 ? "Escape" : dice < 0.95 ? "Control+k" : "Undo";
        if (key === "Undo") {
          if (before.at !== "notice" || !(await page.evaluate(() => document.activeElement?.textContent === "Undo"))) continue;
          await page.keyboard.press("Enter");
        } else await page.keyboard.press(key);
        await page.waitForTimeout(15);
        const now = await place(page);
        trail.push(`${key}: ${before.at} -> ${now.at} [${now.dialogs}]`);
        const why = trail.slice(-6).join("\n");
        if (now.dialogs.length) expect(now.at, why).not.toContain("page:");
        if (now.dialogs.length) expect(["notice", now.dialogs.at(-1)], why).toContain(now.at);
        if (key === "Escape") expect(now.dialogs.length, why).toBe(before.at === "notice" ? before.dialogs.length : before.dialogs.length - 1);
        if (key.endsWith("Tab")) expect(now.dialogs, why).toEqual(before.dialogs);
        if (!now.dialogs.length) break;
      }
      for (let i = 0; i < 6 && (await place(page)).dialogs.length; i++) await page.keyboard.press("Escape");
      expect((await place(page)).dialogs).toEqual([]);
      await page.waitForTimeout(400);
      const undo = notice(app, "pageSize").getByRole("button", { name: "Undo" });
      if (await undo.count()) await undo.click();
      await expect.poll(() => keys(app), trail.slice(-8).join("\n")).toEqual(["Local: baseUrl,apiKey,pageSize", "Production: baseUrl"]);
      await expect(app.page.locator(".toast")).toHaveCount(0);
    }
  });

test("Undo after the dialog closed keeps edits made since, here and in another section", async ({ app }) => {
  const { page } = app;
  await app.open({ environments: withVars(SECRET), suites: [suite("smoke", "Smoke checks", [testCase("one", "List people", "{{baseUrl}}/people", [])])] });
  let dialog = await openEnvironments(app);
  await dialog.getByRole("button", { name: "Remove row 3" }).click();
  await holdNotices(page);
  await dialog.getByRole("button", { name: "Done" }).click();
  // A second visit renames the environment.
  dialog = await openEnvironments(app);
  await dialog.getByRole("textbox", { name: /name/i }).first().fill("Renamed");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect.poll(async () => (await keys(app))[0]).toBe("Renamed: baseUrl,apiKey");
  await app.section("Testing");
  await notice(app, "Deleted variable").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => keys(app)).toEqual(["Renamed: baseUrl,apiKey,pageSize", "Production: baseUrl"]);
  await app.section("Requests");
  dialog = await openEnvironments(app);
  await dialog.getByRole("button", { name: "Show value of apiKey" }).click();
  await expect(dialog.getByLabel("apiKey value (secret)")).toHaveValue(SECRET);
});

