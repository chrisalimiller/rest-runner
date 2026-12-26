// Problems found in the review of the shell and dialogs pull request. Each test fails until its problem is fixed.
import type { Locator, Page } from "@playwright/test";
import type { Environment } from "../../src/lib/environments";
import { environments, expect, suite, test, testCase } from "../check";
import { asWindows, everySection, holdNotices } from "../desktop";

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

const place = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    const open = [...document.querySelectorAll('[aria-modal="true"]')].filter((e) => !e.closest("[inert]"));
    const inside = open.find((d) => d.contains(el));
    return { dialogs: open.map((d) => d.getAttribute("aria-label")), at: el?.closest(".toast-region") ? "notice" : inside ? inside.getAttribute("aria-label") : `page: ${el?.tagName} ${el?.className}` };
  });

// At fe3ac84 the second dialog did not even take the focus. Now it does, but closing it sends the focus to the URL box.
test("a dialog opened from Quick open over another dialog closes in order and gives focus back", async ({ app }) => {
  const { page } = app;
  await app.open({ environments: withVars(SECRET) });
  const dialog = await openEnvironments(app);
  const importing = dialog.getByRole("button", { name: "Import…" });
  await importing.focus();
  for (const [command, name] of [["Keyboard shortcuts", "Keyboard shortcuts"], ["Settings and about", "Settings"]]) {
    await app.command(command);
    const top = page.getByRole("dialog", { name, exact: true });
    await expect(top).toBeVisible();
    await expect.poll(async () => (await place(page)).at).toBe(name);
    await page.keyboard.press("Tab");
    expect((await place(page)).at).toBe(name);
    await page.waitForTimeout(250);
    await app.shot(`nested-${name.split(" ")[0]}`);
    await page.keyboard.press("Escape");
    await expect(top).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect.poll(async () => (await place(page)).at).toBe("Environments");
  }
  await page.keyboard.press("Escape");
  await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
});

// Also at fe3ac84.
test("a dialog left open in another section does not hold the keyboard", async ({ app }) => {
  const { page } = app;
  await app.open({ environments: withVars(SECRET), suites: [suite("smoke", "Smoke checks", [testCase("one", "List people", "{{baseUrl}}/people", [])])] });
  await openEnvironments(app);
  await page.keyboard.press("Control+2");
  await expect.poll(() => app.stored("section")).toBe("testing");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.closest(".root-section:not([hidden]), footer") !== null && document.activeElement !== document.body)).toBe(true);
});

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

for (const density of ["default", "larger"])
  test(`at 900x600 a notice lies on no button of a menu or a dialog, ${density}`, async ({ app }) => {
    const { page } = app;
    await asWindows(page);
    await page.setViewportSize({ width: 900, height: 600 });
    await app.open(everySection({ more: { density } }));
    const menuOf = async (name: string) => {
      await page.locator(".requests-sidebar:not([inert])").getByText(name, { exact: true }).hover();
      await page.getByRole("button", { name: `Actions for ${name}` }).click();
      return page.getByRole("menuitem", { name: /^Delete/ });
    };
    await page.locator(".sb-sidebar").click();
    await (await menuOf("Spare request")).press("Enter");
    await expect(page.locator(".toast")).toBeVisible();
    await holdNotices(page);
    const covered: string[] = [];
    /** Whether a click in the middle of the button lands on the notice. */
    const look = async (name: string, button: Locator) => {
      await expect(button).toBeVisible();
      await page.waitForTimeout(400);
      await app.shot(`covered-${name.replace(/\W+/g, "-")}-${density}`);
      const under = await button.evaluate((e) => {
        const r = e.getBoundingClientRect();
        return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(".toast-region");
      });
      if (under) covered.push(name);
    };
    await look("Delete in the menu of a request", await menuOf("Get person"));
    await page.keyboard.press("Escape");
    await app.command("Import…");
    const dialog = page.getByRole("dialog", { name: "Import" });
    await dialog.getByRole("button", { name: "Paste text…" }).click();
    await dialog.getByRole("textbox", { name: "Pasted text" }).fill("region=eu-demo");
    await look("Add pasted text", dialog.getByRole("button", { name: "Add pasted text" }));
    await page.keyboard.press("Escape");
    await app.command("Import from cURL…");
    await page.getByRole("textbox", { name: "cURL command" }).fill("curl http://api.example.test/local/people -H 'Authorization: Bearer demo-token'");
    await look("Show value of token", page.getByRole("button", { name: "Show value of token" }));
    expect(covered).toEqual([]);
  });
