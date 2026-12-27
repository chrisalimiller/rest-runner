// The app shell: title bar, top bar, status bar, toasts, shortcuts, contrast and density.
import type { Locator, Page } from "@playwright/test";
import type { Flow } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { assertion, environments, expect, suite, test, testCase, type Seed } from "../check";

/**
 * Makes the page think it runs in the desktop app, so the custom title bar is drawn. Native calls are recorded
 * in `window.__calls`, and `window.__emit` delivers an event the Rust side would send.
 */
async function asDesktop(page: Page, platform: "Win32" | "MacIntel" = "Win32") {
  await page.addInitScript((platform) => {
    const w = window as unknown as Record<string, any>;
    Object.defineProperty(Navigator.prototype, "platform", { get: () => platform });
    const callbacks = new Map<number, (e: unknown) => void>();
    const listeners: { event: string; id: number }[] = [];
    let next = 1;
    w.__calls = [];
    w.__emit = (event: string, payload: unknown) => listeners.filter((l) => l.event === event).forEach((l) => callbacks.get(l.id)?.({ event, id: l.id, payload }));
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback(cb: (e: unknown) => void) {
        callbacks.set(next, cb);
        return next++;
      },
      unregisterCallback() {},
      convertFileSrc: (p: string) => p,
      async invoke(cmd: string, args: any) {
        w.__calls.push(cmd);
        if (cmd === "plugin:event|listen") {
          listeners.push({ event: args.event, id: args.handler });
          return args.handler;
        }
        if (cmd === "secrets_list_envs") return [];
        if (cmd.startsWith("plugin:window|is_")) return false;
        return null;
      },
    };
  }, platform);
}

const many = [...environments, { ...environments[0], id: "sample", name: "Sample" }];
const smoke = suite("smoke", "Smoke checks", [testCase("one", "List people", "{{baseUrl}}/people", [assertion("a", "status", "", "eq", "200")])]);

const SIZES = [
  { width: 900, height: 600 },
  { width: 1280, height: 850 },
];

/** U10: every window button is the thing under the pointer, and no dialog control sits under the buttons. */
async function windowButtonsReachable(page: Page) {
  for (const name of ["Minimize", "Maximize", "Close"]) {
    const reachable = () =>
      page.evaluate((name) => {
        const all = [...document.querySelectorAll<HTMLElement>(`.win-controls button[aria-label="${name}"]`)];
        return all.some((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("button") === b;
        });
      }, name);
    await expect.poll(reachable, { message: `${name} is covered` }).toBe(true);
  }
  const under = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('[aria-modal="true"] button, [aria-modal="true"] input')].map((e) => e.getBoundingClientRect());
    const controls = [...document.querySelectorAll(".win-controls button")].map((e) => e.getBoundingClientRect());
    return boxes.filter((a) => a.width && controls.some((b) => b.width && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)).length;
  });
  expect(under, "dialog controls under the window buttons").toBe(0);
}

/** What opening a dialog needs of the app. */
interface App {
  page: Page;
  root: Locator;
  command(name: string): Promise<void>;
  section(name: "Testing"): Promise<void>;
}

/** Every kind of dialog the check opens, each from wherever the one before left the app. */
function everyDialog(app: App): [string, () => Promise<unknown>][] {
  const { page } = app;
  return [
    ["quick-open", () => page.keyboard.press("Control+k")],
    ["shortcuts", () => app.command("Keyboard shortcuts")],
    ["settings", () => app.root.getByRole("button", { name: "Settings and about" }).click()],
    ["environments", () => app.root.getByRole("button", { name: "Edit environments" }).click()],
    ["curl", () => app.command("Import from cURL…")],
    [
      "run-settings",
      async () => {
        await app.section("Testing");
        await app.root.getByText("Smoke checks", { exact: true }).click();
        await app.root.getByRole("button", { name: /Run settings/ }).click();
      },
    ],
  ];
}

for (const size of SIZES) {
  test(`U10 pictures at ${size.width}x${size.height}`, async ({ app }) => {
    const { page } = app;
    await asDesktop(page);
    await page.setViewportSize(size);
    await app.open({ suites: [smoke] });
    for (const [name, open] of everyDialog(app)) {
      await open();
      await expect(page.locator('[aria-modal="true"]').last()).toBeVisible();
      await page.waitForTimeout(250);
      await app.shot(`U10-${name}-${size.width}`);
      await page.keyboard.press("Escape");
      await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
    }
  });
}

for (const size of SIZES) {
  test(`U10 window buttons stay usable over dialogs at ${size.width}x${size.height}`, async ({ app }) => {
    const { page } = app;
    await asDesktop(page);
    await page.setViewportSize(size);
    await app.open({ suites: [smoke] });
    for (const [, open] of everyDialog(app)) {
      await open();
      const dialog = page.locator('[aria-modal="true"]').last();
      await expect(dialog).toBeVisible();
      await page.waitForTimeout(250);
      await windowButtonsReachable(page);
      const close = page.getByRole("button", { name: "Close", exact: true }).and(page.locator(".win-controls button")).last();
      await close.click();
      expect(await page.evaluate(() => (window as any).__calls)).toContain("plugin:window|close");
      // Focus stays in the dialog, also after clicking a window button.
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
      await page.keyboard.press("Escape");
      await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
    }
  });
}

test("U29 quick open keeps its field while there is room", async ({ app }) => {
  const { page } = app;
  await asDesktop(page);
  await page.setViewportSize({ width: 1280, height: 850 });
  await app.open({ environments: many });
  const field = app.root.locator(".quick-open-field");
  await app.shot("U29");
  await expect(field.locator(".quick-open-placeholder")).toBeVisible();
  expect((await field.boundingBox())!.width).toBeGreaterThanOrEqual(240);
  // Too narrow for 240px: it shrinks to the magnifier and nothing spills out of the bar.
  await page.setViewportSize({ width: 900, height: 600 });
  const bar = app.root.locator("header.topbar");
  await expect.poll(() => bar.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  const narrow = (await field.boundingBox())!.width;
  expect(narrow < 100 || narrow >= 240, `field is ${narrow}px`).toBe(true);
});

test("U36 the environment picker opens on the current environment", async ({ app }) => {
  const { page } = app;
  await app.open({ environments: many, more: { "active-environment": "sample" } });
  await app.root.locator(".env-picker-btn").click();
  const search = page.getByRole("combobox", { name: "Search environments" });
  await expect(search).toBeFocused();
  await app.shot("U36");
  const active = page.locator(`[id="${await search.getAttribute("aria-activedescendant")}"]`);
  await expect(active).toContainText("Sample");
  await expect(active.locator("svg")).toBeVisible();
  await page.keyboard.press("Enter");
  expect(await app.stored("active-environment")).toBe("sample");
});

const smallTargets = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".topbar button, .status-bar button, .toast button, .env-picker-popover button, .win-controls button")]
      .map((e) => ({ e, r: e.getBoundingClientRect() }))
      // A tenth of slack: a notice is still settling from its 0.96 enter scale.
      .filter(({ r }) => r.width > 0 && (r.width < 23.9 || r.height < 23.9))
      .map(({ e, r }) => `${e.getAttribute("aria-label") ?? e.textContent} ${r.width.toFixed(1)}x${r.height.toFixed(1)}`),
  );

/** Deletes a saved request, which leaves a notice with Undo. */
async function deleteRequest(page: Page, name: string) {
  await page.locator(".library-sidebar").getByText(name, { exact: true }).hover();
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await expect(page.locator(".toast")).toBeVisible();
}

for (const density of ["default", "compact"]) {
  test(`R08 shell click targets are at least 24px, ${density}`, async ({ app }) => {
    const { page } = app;
    await app.open({ more: { density } });
    await deleteRequest(page, "Add person");
    await page.waitForTimeout(400); // the notice has finished moving in
    await app.shot(`R08-U33-${density}`);
    expect(await smallTargets(page)).toEqual([]);
  });
}

/** Buttons in footers, and primary actions, that the notice lies on top of. */
const coveredByToast = (page: Page) =>
  page.evaluate(() => {
    const toasts = [...document.querySelectorAll(".toast")].map((e) => e.getBoundingClientRect());
    return [...document.querySelectorAll<HTMLElement>(".side-foot button, .curl-foot button, .certs-panel-foot button, .variables-panel-foot button, .unsaved-bar button, .modal-foot button, .dlg-foot button, .dialog-actions button, .send")]
      .filter((e) => {
        const a = e.getBoundingClientRect();
        return a.width > 0 && getComputedStyle(e).visibility !== "hidden" && toasts.some((b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
      })
      .map((e) => e.textContent);
  });

for (const size of SIZES) {
  test(`R10 notices sit bottom left and cover no action at ${size.width}x${size.height}`, async ({ app }) => {
    const { page } = app;
    await page.setViewportSize(size);
    await app.open();
    const showSidebar = async () => {
      if (!(await page.locator(".side-foot").isVisible())) await page.getByRole("button", { name: "Library sidebar" }).click();
      await expect(page.locator(".side-foot")).toBeVisible();
    };
    await showSidebar();
    await deleteRequest(page, "Add person");
    const toast = page.locator(".toast").first();
    await page.waitForTimeout(400);
    await app.shot(`R10-sidebar-${size.width}`);
    await expect.soft.poll(async () => Math.round((await toast.boundingBox())!.x)).toBe(16);
    await expect.soft.poll(() => coveredByToast(page)).toEqual([]);
    await app.sidebar.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("menuitem", { name: "From cURL…" }).click();
    await expect(page.locator(".curl-modal")).toBeVisible();
    await page.waitForTimeout(400);
    await app.shot(`R10-dialog-${size.width}`);
    await expect.soft.poll(() => coveredByToast(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await page.locator("footer").getByRole("button", { name: /^Certificates/ }).click();
    await page.waitForTimeout(400);
    await app.shot(`R10-panel-${size.width}`);
    await expect.poll(() => coveredByToast(page)).toEqual([]);
  });
}

test("R15 Ctrl+, opens Settings, and the shortcut list says so", async ({ app }) => {
  const { page } = app;
  await app.open();
  await app.root.getByRole("textbox", { name: /URL/ }).first().click();
  await page.keyboard.press("Control+Comma");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await page.waitForTimeout(400);
  await app.shot("R15");
  await expect(settings).toBeVisible();
  await settings.getByRole("button", { name: "Keyboard shortcuts" }).click();
  await expect(settings.getByText("Open Settings")).toBeVisible();
  await app.shot("R15-list");
});

test("R16 the Settings button shows a gear", async ({ app }) => {
  await app.open();
  await app.shot("R16");
  await expect(app.root.getByRole("button", { name: "Settings and about" }).locator('svg[data-icon="gear"]')).toBeVisible();
});

test("R17 the macOS menu commands do what the keys do", async ({ app }) => {
  const { page } = app;
  await asDesktop(page, "MacIntel");
  await app.open();
  const emit = (id: string) => page.evaluate((id) => (window as any).__emit("menu-shortcut", id), id);
  await expect.poll(async () => {
    await emit("page-runs");
    return app.stored("page");
  }).toBe("runs");
  await emit("page-library");
  await emit("quick-open");
  await expect(page.getByRole("dialog", { name: "Quick open" })).toBeVisible();
  await emit("quick-open");
  await expect(page.getByRole("dialog", { name: "Quick open" })).toHaveCount(0);
  const tabs = page.getByRole("tab");
  const before = await tabs.count();
  await emit("new-request");
  await expect.poll(() => tabs.count()).toBeGreaterThan(before);
  await emit("settings");
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
});

test("R20 the sidebar toggle does not look like an open page", async ({ app }) => {
  await app.open({ theme: "light" });
  await app.shot("R20-light");
  await app.open();
  const footer = app.page.locator("footer");
  const toggle = footer.getByRole("button", { name: "Library sidebar" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await app.shot("R20");
  const look = (e: Element) => ({ line: getComputedStyle(e, "::before").content, fill: getComputedStyle(e).backgroundColor });
  const pressed = await toggle.evaluate(look);
  const tab = await app.root.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: "Library" }).evaluate(look);
  expect(pressed.line).toBe("none");
  expect(pressed.fill).not.toBe("rgba(0, 0, 0, 0)");
  expect(pressed.fill).not.toBe(tab.fill);
});

/** The contrast of an element's text on everything painted behind it. */
const contrast = (e: Element) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
  const chain: Element[] = [];
  for (let n: Element | null = e; n; n = n.parentElement) chain.unshift(n);
  canvas.fillStyle = "#fff";
  canvas.fillRect(0, 0, 1, 1);
  const paint = (color: string) => {
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  let back = [255, 255, 255];
  for (const n of chain) back = paint(getComputedStyle(n).backgroundColor);
  const front = paint(getComputedStyle(e).color);
  const luminance = (c: number[]) => {
    const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [luminance(front), luminance(back)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
};

test("R31 pictures in dark", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await app.open();
  await app.page.getByText("List people", { exact: true }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.locator(".status-tile .hero-code")).toHaveText("200");
  await app.page.waitForTimeout(400);
  await app.shot("R31-U34-dark");
});

test("R31 a 200 status is readable on its tint in light", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await app.open({ theme: "light" });
  await app.page.getByText("List people", { exact: true }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  const code = app.root.locator(".status-tile .hero-code");
  await expect(code).toHaveText("200");
  await app.page.waitForTimeout(400);
  await app.shot("R31-U34");
  expect(await code.evaluate(contrast)).toBeGreaterThanOrEqual(4.5);
});

test("R33 forced colours keep the window buttons visible, with hover and focus", async ({ app }) => {
  const { page } = app;
  await asDesktop(page);
  await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
  await app.open();
  const buttons = app.root.locator(".win-controls button");
  // What is painted, not the declared colour: forced colours turn an opaque hover fill into the page's own.
  const fill = async (i: number) => (await buttons.nth(i).screenshot({ animations: "disabled" })).toString("base64");
  await buttons.nth(1).hover();
  await page.waitForTimeout(200);
  await app.shot("R33-hover");
  for (let i = 0; i < 3; i++) {
    expect(await buttons.nth(i).locator("svg").evaluate(contrast)).toBeGreaterThanOrEqual(4.5);
    await page.mouse.move(0, 300);
    const rest = await fill(i);
    await buttons.nth(i).hover();
    await expect.poll(() => fill(i), { message: "no hover state" }).not.toBe(rest);
    expect(await buttons.nth(i).evaluate(contrast)).toBeGreaterThanOrEqual(4.5);
  }
  await buttons.nth(0).focus();
  await page.keyboard.press("Tab");
  expect(await buttons.nth(1).evaluate((e) => getComputedStyle(e).outlineStyle)).toBe("solid");
});

test("R34 there is a text step above Comfortable", async ({ app }) => {
  const size = () => app.root.locator(".quick-open-field").evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  await app.open({ more: { density: "comfortable" } });
  const comfortable = await size();
  await app.root.getByRole("button", { name: "Settings and about" }).click();
  await app.shot("R34-setting");
  const larger = app.page.getByRole("radio", { name: "Larger" });
  await larger.click();
  await app.shot("R34-chosen");
  await app.page.keyboard.press("Escape");
  expect(await size()).toBeGreaterThan(comfortable);
  await app.start();
  expect(await size()).toBeGreaterThan(comfortable);
});

for (const theme of ["dark", "light"] as const) {
  test(`R34 more contrast when the system asks for it, ${theme}`, async ({ app }) => {
    const { page } = app;
    await app.open({ theme });
    const faint = page.locator("footer .sb-idle");
    const usual = await faint.evaluate(contrast);
    await page.emulateMedia({ contrast: "more" });
    await app.shot(`R34-contrast-${theme}`);
    expect(await faint.evaluate(contrast)).toBeGreaterThanOrEqual(7);
    expect(await faint.evaluate(contrast)).toBeGreaterThan(usual);
  });
}

/** Text or controls cut off: hidden overflow without an ellipsis, or a button outside the window. */
const clipped = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const name = (e: Element) => `${e.tagName.toLowerCase()}.${[...e.classList].join(".")} "${(e.textContent ?? "").trim().slice(0, 30)}"`;
    for (const e of document.querySelectorAll<HTMLElement>(".topbar *, .root-section:not([hidden]) *, .status-bar *")) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || e.closest(".cm-editor, .sr-only, svg, .react-flow, [aria-hidden='true']")) continue;
      const s = getComputedStyle(e);
      if (s.visibility === "hidden") continue;
      if (e.matches("button") && (r.right > innerWidth + 1 || r.left < -1) && !e.closest("[class*='tabs'], [class*='strip']")) out.push(`outside: ${name(e)}`);
      const hasText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      if (!hasText) continue;
      const cutX = e.scrollWidth > e.clientWidth + 2 && ["hidden", "clip"].includes(s.overflowX) && s.textOverflow !== "ellipsis";
      const cutY = e.scrollHeight > e.clientHeight + 2 && ["hidden", "clip"].includes(s.overflowY);
      if (cutX || cutY) out.push(`cut: ${name(e)}`);
    }
    if (document.documentElement.scrollWidth > innerWidth) out.push("the page scrolls sideways");
    const bar = document.querySelector<HTMLElement>("header.topbar")!;
    if (bar.scrollWidth > bar.clientWidth + 1) out.push("the top bar overflows");
    const foot = document.querySelector<HTMLElement>(".status-bar")!;
    if (foot.scrollWidth > foot.clientWidth + 1) out.push("the status bar overflows");
    return out;
  });

test("R34 nothing clips at 900x600 with the largest text", async ({ app }) => {
  const { page } = app;
  await asDesktop(page);
  await page.setViewportSize({ width: 900, height: 600 });
  const flow: Flow = {
    id: "nightly",
    name: "Nightly checks",
    description: "",
    nodes: [
      { id: "start", type: "start", position: { x: 80, y: 160 } },
      { id: "list", type: "run-request", position: { x: 340, y: 160 }, requestId: "list-people", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    ],
    edges: [{ id: "e", source: "start", sourceHandle: "next", target: "list" }],
  };
  const tool: Tool = {
    id: "person",
    name: "Look up a person",
    description: "",
    inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
    calls: [{ id: "c1", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
    blocks: [{ id: "b1", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, callId: "c1" }],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
  };
  const seed: Seed = {
    environments: many,
    suites: [smoke],
    flows: [flow],
    tools: [tool],
    more: { density: "larger", "flow-open": "nightly", "tool-open": "person", "tools-mode": "use" },
  };
  await app.open(seed);
  for (const section of ["Requests", "Testing", "Flows", "Tools"] as const) {
    await app.section(section);
    if (section === "Testing") await app.root.getByRole("button", { name: /^Smoke checks/ }).first().click();
    await page.waitForTimeout(300);
    await app.shot(`R34-${section.toLowerCase()}-900`);
    expect(await clipped(page), section).toEqual([]);
    // The names of the pages are shown whole: the search gives way first.
    for (const title of await app.root.locator(".page-tab").all()) expect(await title.evaluate((e) => e.scrollWidth - e.clientWidth), `${section}, a page name`).toBeLessThanOrEqual(1);
    // Without this the whole loop would also pass at the Default size.
    await expect(page.locator("html")).toHaveAttribute("data-density", "larger");
  }
});

test("R34 a locked tool with recent lookups still fits the title bar at 900x600", async ({ app, api }) => {
  const { page } = app;
  const tool: Tool = {
    id: "person",
    name: "Look up a person",
    description: "",
    inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
    calls: [{ id: "c1", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
    blocks: [{ id: "b1", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, callId: "c1" }],
    settings: { environment: { kind: "locked", environmentId: many[0].id }, runOnOpen: false, keepHistory: true },
  };
  api.on("GET /local/people/7", { json: { name: "Ada" } });
  await asDesktop(page);
  await page.setViewportSize({ width: 900, height: 600 });
  await app.open({ environments: many, tools: [tool], more: { density: "larger", "tool-open": "person", "tools-mode": "use" } });
  await app.section("Tools");
  await app.root.getByRole("button", { name: /^Look up( on|$)/ }).click();
  await expect(app.root.getByRole("button", { name: "Recent (1)" })).toBeVisible();
  await app.shot("R34-tools-locked-900");
  await expect.poll(() => clipped(page)).toEqual([]);
  for (const title of await app.root.locator(".page-tab").all()) expect(await title.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
});
