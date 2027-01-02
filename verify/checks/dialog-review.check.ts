// Faults found in the review of the shadcn dialogs and controls. Notices inside a dialog are in ui-dialogs.
import type { Flow } from "../../src/lib/flows/types";
import { expect, suite, test, testCase, type App } from "../check";

const at = { x: 0, y: 0 };
const waits: Flow = {
  id: "waits",
  name: "Made up waits",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "w0", type: "wait", position: { x: 340, y: 160 }, ms: 3000 },
    { id: "w1", type: "wait", position: { x: 600, y: 160 }, ms: 2000 },
  ],
  edges: [
    { id: "e0", source: "start", sourceHandle: "next", target: "w0" },
    { id: "e1", source: "w0", sourceHandle: "next", target: "w1" },
  ],
};
const loop: Flow = {
  id: "loop",
  name: "Made up loop",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "lp", type: "loop", position: at, data: { name: "cities.csv", text: `name\n${Array.from({ length: 200 }, (_, i) => `City ${i}`).join("\n")}` } },
  ],
  edges: [{ id: "e0", source: "start", sourceHandle: "next", target: "lp" }],
};
const checks = suite("s", "People checks", [testCase("a", "Ada is found", "{{baseUrl}}/people/1", [])]);

test("Undo keys leave the flow alone while a dialog is open", async ({ app }) => {
  await app.open({ section: "flows", flows: [waits], more: { "flow-open": "waits", "flow-views": {} } });
  const steps = app.root.locator("[data-step-number]");
  await app.root.locator('[data-step-number="2"]').focus();
  await app.page.keyboard.press("Delete");
  await expect(steps).toHaveCount(1);
  await app.command("Settings");
  const dialog = app.page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Close" }).first().focus();
  await app.page.keyboard.press("Control+z");
  await app.page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(steps).toHaveCount(1);
});

test("a dialog is hidden with its page, and back with it", async ({ app }) => {
  await app.open({ suites: [checks] });
  await app.openItem("People checks");
  await app.root.getByRole("button", { name: /Run settings/ }).click();
  const sheet = app.page.getByRole("dialog", { name: "Run settings and data" });
  await expect(sheet).toBeVisible();
  await app.page.keyboard.press("Control+2");
  await expect(sheet).toHaveCount(0);
  await expect(app.page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /^Runs/ })).toHaveAttribute("aria-current", "page");
  await app.goTo("Library");
  await expect(sheet).toBeVisible();
});

test("Escape in Quick open and in a dialog gives focus back to where it was", async ({ app }) => {
  await app.open();
  await app.page.getByText("List people", { exact: true }).first().click();
  const url = app.root.getByRole("textbox", { name: "URL", exact: true });
  await url.focus();
  await app.page.keyboard.press("Control+k");
  await expect(app.page.getByRole("dialog", { name: "Quick open" })).toBeVisible();
  await app.page.keyboard.press("Escape");
  await expect(url).toBeFocused();

  const edit = app.page.getByRole("button", { name: "Edit environments" });
  await edit.focus();
  await app.page.keyboard.press("Enter");
  await expect(app.page.getByRole("dialog", { name: "Environments" })).toBeVisible();
  await app.page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
});

test("the authentication fields are named by their labels", async ({ app }) => {
  await app.open();
  await app.page.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("tab", { name: /^Auth/ }).click();
  const auth = app.root.locator(".auth");
  await auth.getByRole("combobox", { name: "Type" }).click();
  await app.page.getByRole("option", { name: "Basic auth" }).click();
  await auth.getByText("Username", { exact: true }).click();
  await expect(auth.getByRole("textbox", { name: "Username" })).toBeFocused();
  await expect(auth.getByLabel("Password", { exact: true })).toHaveCount(1);
  await auth.getByRole("combobox", { name: "Type" }).click();
  await app.page.getByRole("option", { name: "API key" }).click();
  await expect(auth.getByRole("textbox", { name: "Key" })).toBeVisible();
  await expect(auth.getByRole("textbox", { name: "Value" })).toBeVisible();
  await expect(auth.getByRole("combobox", { name: "Add to" })).toBeVisible();
});

test("the rows of the loop picker keep the height it scrolls by", async ({ app }) => {
  await app.open({ section: "flows", flows: [loop], more: { "flow-open": "loop" } });
  await app.root.locator('.react-flow__node[data-id="lp"]').click();
  const row = app.page.locator(".row-picker-table tbody tr:not(.rp-spacer)").first();
  await expect(row).toBeVisible();
  expect(await row.evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(30);
});

test("the earlier sends are chosen with the keyboard", async ({ app, api }) => {
  api.on("GET /local/people", { json: ["first"] });
  await app.open();
  await app.page.getByText("List people", { exact: true }).first().click();
  const send = app.root.getByRole("button", { name: /^Send/ });
  await send.click();
  await expect(app.root.getByText("first").first()).toBeVisible();
  api.on("GET /local/people", { json: ["second"] });
  await send.click();
  await expect(app.root.getByText("second").first()).toBeVisible();
  const earlier = app.root.getByRole("combobox", { name: "Earlier sends of this request" });
  await earlier.focus();
  await app.page.keyboard.press("Enter");
  await expect(app.page.getByRole("option")).toHaveCount(2);
  await app.page.keyboard.press("ArrowDown");
  await app.page.keyboard.press("Enter");
  await expect(app.root.getByText("first").first()).toBeVisible();
});

/** Makes the page think it runs in the desktop app on Windows, so the window buttons are drawn. */
async function asWindowsDesktop(app: App) {
  await app.page.addInitScript(() => {
    const w = window as unknown as Record<string, any>;
    Object.defineProperty(Navigator.prototype, "platform", { get: () => "Win32" });
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => 1,
      unregisterCallback() {},
      invoke: async (cmd: string) => (cmd === "secrets_list_envs" ? [] : cmd.startsWith("plugin:window|is_") ? false : null),
    };
  });
}

test("the window buttons stay reachable over every kind of dialog", async ({ app }) => {
  await asWindowsDesktop(app);
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open({ suites: [checks] });
  const reachable = () =>
    app.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".dialog-titlebar .win-controls button")].filter((b) => {
        const r = b.getBoundingClientRect();
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("button") === b;
      }).length,
    );
  const check = async (name: string) => {
    const dialog = app.page.getByRole("dialog", { name });
    await expect(dialog).toBeVisible();
    await expect.poll(reachable, { message: name }).toBe(3);
    // Using them leaves the dialog open, and no part of it lies under their strip.
    await app.page.locator(".dialog-titlebar button[aria-label=Minimize]").click();
    await expect(dialog).toBeVisible();
    await expect.poll(async () => (await dialog.boundingBox())!.y, { message: name }).toBeGreaterThanOrEqual(43);
    await app.page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  };
  await app.page.getByRole("button", { name: "Edit environments" }).click();
  await check("Environments");
  await app.command("Settings");
  await check("Settings");
  await app.openItem("People checks");
  await app.root.getByRole("button", { name: /Run settings/ }).click();
  await check("Run settings and data");
});
