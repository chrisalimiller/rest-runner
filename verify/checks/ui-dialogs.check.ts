import type { Locator } from "@playwright/test";
import { environments, expect, test } from "../check";
import type { Environment } from "../../src/lib/environments";

const TOKEN = "demo-token-1234567890";
const row = (id: string, key: string, value: string, secret = false) => ({ id, key, value, enabled: true, ...(secret ? { secret: true } : {}) });

const withSecret: Environment[] = [
  { ...environments[0], vars: [...environments[0].vars, row("local-s", "apiKey", "demo-secret-value", true), row("local-p", "pageSize", "25"), row("local-e", "", "")] },
  environments[1],
];

const look = (locator: Locator) => locator.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).borderTopColor, getComputedStyle(el).borderTopWidth].join(" "));

test.beforeEach(async ({ app }) => {
  await app.page.setViewportSize({ width: 1280, height: 850 });
});

/** Dialogs fade in; wait before a picture. */
const settle = (locator: Locator) => locator.page().waitForTimeout(700);

test("U08: Import from cURL opens ready to paste", async ({ app }) => {
  await app.open();
  await app.command("Import from cURL…");
  const dialog = app.page.getByRole("dialog", { name: "Import from cURL" });
  await expect(dialog.getByRole("textbox", { name: "cURL command" })).toBeFocused();
});

test("U08: Import from cURL opened from the tab bar's menu is ready to paste", async ({ app }) => {
  await app.open();
  await app.page.getByText("List people", { exact: true }).dblclick();
  await app.page.getByText("Get person", { exact: true }).dblclick();
  await app.page.getByRole("button", { name: "New request tab" }).click({ button: "right" });
  await app.page.getByRole("menuitem", { name: "New from cURL…" }).click();
  const dialog = app.page.getByRole("dialog", { name: "Import from cURL" });
  await settle(dialog);
  await app.shot("U08-curl");
  await expect(dialog.getByRole("textbox", { name: "cURL command" })).toBeFocused();
});

test("U08: Import from cURL opened from the overlay sidebar is ready to paste", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open();
  await app.page.getByRole("button", { name: /sidebar|collections/i }).first().click();
  await app.page.getByRole("button", { name: "From cURL…" }).click();
  await expect(app.page.getByRole("textbox", { name: "cURL command" })).toBeFocused();
});

test("U08: Import opens on Choose files", async ({ app }) => {
  await app.open();
  await app.command("Import…");
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  await settle(dialog);
  await app.shot("U08");
  await expect(dialog.getByRole("button", { name: "Choose files…" })).toBeFocused();
});

for (const theme of ["dark", "light"] as const) {
  test(`U26: Settings has no filler subtitles (${theme})`, async ({ app }) => {
    await app.open({ theme });
    await app.page.getByRole("button", { name: "Settings and about" }).click();
    const dialog = app.page.getByRole("dialog", { name: "Settings" });
    await settle(dialog);
    await app.shot(`U26-settings-${theme}`);
    await expect(dialog.getByRole("button", { name: "Close" })).toHaveCount(2);
    await expect(dialog.getByText("Manage your REST Runner preferences")).toHaveCount(0);
    await expect(dialog.getByText("Choose how the app looks and behaves.")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await expect(dialog.getByText("Quick access to common actions.")).toHaveCount(0);
    await dialog.getByRole("button", { name: "About & updates" }).click();
    await expect(dialog.getByText("Version and update information.")).toHaveCount(0);
  });

  test(`R28: the environment editor's Done is a button and the production help has its own line (${theme})`, async ({ app }) => {
    await app.open({ theme });
    await app.page.getByRole("button", { name: "Edit environments" }).click();
    const dialog = app.page.getByRole("dialog", { name: "Environments" });
    await settle(dialog);
    await app.shot(`R28-${theme}`);
    expect(await look(dialog.getByRole("button", { name: "Done" }))).toBe(await look(dialog.getByRole("button", { name: "Import…" })));
    const help = await dialog.getByText(/^Asks before a send/).boundingBox();
    const box = await dialog.getByRole("checkbox", { name: /Production environment/ }).boundingBox();
    expect(help!.y).toBeGreaterThanOrEqual(box!.y + box!.height);
  });

  test(`U26: the Import result's Done is a button (${theme})`, async ({ app }) => {
    await app.open({ theme });
    await app.command("Import…");
    const dialog = app.page.getByRole("dialog", { name: "Import" });
    await dialog.getByRole("button", { name: "Paste text…" }).click();
    await dialog.getByRole("textbox", { name: "Pasted text" }).fill("region=eu-demo\n");
    await dialog.getByRole("button", { name: "Add pasted text" }).click();
    await dialog.getByRole("button", { name: "Review" }).click();
    await dialog.getByRole("button", { name: /^Import \d/ }).click();
    await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
    // Done sits where the last click was: move off it, so it is not compared while hovered.
    await app.page.mouse.move(0, 0);
    await settle(dialog);
    await app.shot(`U26-import-${theme}`);
    expect(await look(dialog.getByRole("button", { name: "Done", exact: true }))).toBe(await look(dialog.getByRole("button", { name: "Undo import" })));
  });

  test(`R25-U21: Create request uses the secondary style (${theme})`, async ({ app }) => {
    await app.open({ theme });
    await app.command("Import from cURL…");
    const dialog = app.page.getByRole("dialog", { name: "Import from cURL" });
    await dialog.getByRole("textbox", { name: "cURL command" }).fill("curl 'http://api.example.test/local/people'");
    await expect(dialog.getByRole("button", { name: "Create request" })).toBeEnabled();
    await dialog.getByRole("textbox", { name: "cURL command" }).focus();
    await app.page.mouse.move(0, 0);
    await settle(dialog);
    await app.shot(`R25-U21-${theme}`);
    expect(await look(dialog.getByRole("button", { name: "Create request" }))).toBe(await look(dialog.getByRole("button", { name: "Cancel" })));
  });
}

test("R02-U27: delete has its own column and Undo puts the variable back", async ({ app }) => {
  await app.open({ environments: withSecret });
  await app.page.getByRole("button", { name: "Edit environments" }).click();
  const dialog = app.page.getByRole("dialog", { name: "Environments" });
  await settle(dialog);
  await app.shot("R02-U27");
  const overflow = await dialog.locator(".dlg-scroll").first().evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  const names = () => dialog.locator("[data-row-name]").evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
  const before = await names();
  const value = dialog.getByRole("textbox", { name: "pageSize value" });

  // The × of a plain variable is not under "Show".
  const show = await dialog.getByRole("columnheader", { name: "Show" }).boundingBox();
  const remove = await dialog.getByRole("button", { name: "Remove row 3" }).boundingBox();
  await dialog.getByRole("button", { name: "Remove row 3" }).click();
  await settle(dialog);
  await app.shot("R02-U27-deleted");
  expect(remove!.x).toBeGreaterThanOrEqual(show!.x + show!.width);
  await app.page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(names).toEqual(before);
  await expect(value).toHaveValue("25");
  await expect(app.page.locator(".toast")).toHaveCount(0);

  // A secret comes back with its value.
  await dialog.getByRole("button", { name: "Remove row 2" }).click();
  await expect.poll(names).not.toContain("apiKey");
  await app.page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(names).toEqual(before);
  await dialog.getByRole("button", { name: "Show value of apiKey" }).click();
  await expect(dialog.getByLabel("apiKey value (secret)")).toHaveValue("demo-secret-value");
  await expect(app.page.locator(".toast")).toHaveCount(0);

  // Undo still works after the dialog closed, and keeps what changed since.
  await dialog.getByRole("button", { name: "Remove row 3" }).click();
  // The notice sits over Done, so close from the header.
  await dialog.getByRole("button", { name: "Close" }).click();
  await app.page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await app.stored<Environment[]>("environments"))[0].vars.map((v) => v.key)).toEqual(before);
});

test("R35: the preview masks a bearer token until asked", async ({ app }) => {
  await app.open();
  await app.command("Import from cURL…");
  const dialog = app.page.getByRole("dialog", { name: "Import from cURL" });
  await dialog.getByRole("textbox", { name: "cURL command" }).fill(`curl 'http://api.example.test/local/people' -H 'Authorization: Bearer ${TOKEN}'`);
  const facts = dialog.locator(".curl-facts");
  await expect(facts.getByText("Bearer")).toBeVisible();
  await settle(dialog);
  await app.shot("R35");
  await expect(facts).not.toContainText(TOKEN);
  await dialog.getByRole("button", { name: "Show value of token" }).click();
  await expect(facts).toContainText(TOKEN);
  await dialog.getByRole("button", { name: "Hide value of token" }).click();
  await expect(facts).not.toContainText(TOKEN);
  await dialog.getByRole("button", { name: "Create request" }).click();
  await app.root.getByRole("tab", { name: /^Auth/ }).click();
  await expect(app.root.locator(`input[value="${TOKEN}"]`)).toHaveCount(1);
});
