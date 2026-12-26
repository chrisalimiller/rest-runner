import type { Page } from "@playwright/test";
import type { Tool } from "../../src/lib/tools/types";
import { expect, test } from "../check";
import type { Seed } from "../data";

const tool: Tool = {
  id: "person",
  name: "Find a person",
  description: "",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
  calls: [{ id: "person-call", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
  blocks: [
    { id: "person-card", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 4, callId: "person-call" },
    { id: "raw-card", type: "json", title: "Person response", fields: [], row: 0, span: 4, callId: "person-call" },
    { id: "empty-card", type: "fields", title: "Unconnected", fields: [], row: 0, span: 4 },
  ],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
};

const build = { "tool-open": tool.id, "tools-mode": "build" };
const use = { "tool-open": tool.id, "tools-mode": "use" };

for (const theme of ["light", "dark"] as const) {
  test(`asks before sending sample values to production in ${theme}`, async ({ app, api }) => {
    await app.page.setViewportSize({ width: 900, height: 600 });
    api.on("GET /production/people/7", { json: { name: "Ada Example" } });
    await app.open({ section: "tools", environment: "production", theme, tools: [tool], more: { ...build, "confirm-production": true } });
    const run = app.root.getByRole("button", { name: /^Run with sample/ });
    const dialog = app.page.getByRole("dialog", { name: /^Run with sample.*Production/ });
    await app.shot(theme === "light" ? "U02" : "U02-dark");
    await run.click();
    await expect.poll(async () => (await dialog.isVisible()) || api.calls.length > 0).toBe(true);
    expect(api.calls).toEqual([]);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(run).toHaveClass(/guarded/);
    await expect(run).toHaveText("Run with sample on Production");
    await expect(run).toHaveAttribute("style", /--guard: var\(--danger\)/);
    await expect(run).toHaveCSS("border-top-color", await run.evaluate((el) => getComputedStyle(el).color));
    expect(api.calls).toEqual([]);
    await run.click();
    await app.shot(theme === "light" ? "U02-confirm" : "U02-confirm-dark");
    await dialog.getByRole("button", { name: "Run with sample on Production" }).click();
    await expect.poll(() => api.calls).toEqual(["GET /production/people/7"]);
  });
}

test("the production setting can turn the sample question off", async ({ app, api }) => {
  api.on("GET /production/people/7", { json: { name: "Ada Example" } });
  await app.open({ section: "tools", environment: "production", tools: [tool], more: { ...build, "confirm-production": false } });
  const run = app.root.getByRole("button", { name: "Run with sample on Production" });
  await expect(run).toHaveClass(/guarded/);
  await run.click();
  await expect.poll(() => api.calls).toEqual(["GET /production/people/7"]);
});

test("Connect asks before keyboard activation sends a sample to the locked environment", async ({ app, api }) => {
  const locked: Tool = { ...tool, settings: { ...tool.settings, environment: { kind: "locked", environmentId: "production" } } };
  await app.page.setViewportSize({ width: 1280, height: 850 });
  api.on("GET /production/people/7", { json: { name: "Ada Example" } });
  await app.open({ section: "tools", environment: "local", tools: [locked], more: build });
  await app.root.getByRole("button", { name: "Connect Person", exact: true }).click();
  const connect = app.page.getByRole("dialog", { name: "Connect fields block" });
  await connect.getByRole("button", { name: /Fields$/ }).click();
  const run = connect.getByRole("button", { name: /^Run with sample/ });
  await run.press("Enter");
  const confirm = app.page.getByRole("dialog", { name: /^Run with sample.*Production/ });
  await expect.poll(async () => (await confirm.isVisible()) || api.calls.length > 0).toBe(true);
  expect(api.calls).toEqual([]);
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await app.page.keyboard.press("Tab");
  await expect(confirm.getByRole("button", { name: "Run with sample on Production" })).toBeFocused();
  await app.page.keyboard.press("Enter");
  await expect.poll(() => api.calls).toEqual(["GET /production/people/7"]);
  await expect(connect).toBeVisible();
});

async function openTools(app: { page: Page; open(seed: Seed): Promise<void> }, mode = use, fixture = tool) {
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open({ section: "tools", theme: "light", tools: [fixture], more: mode });
}

test("narrow result cards wrap without clipping titles or buttons", async ({ app, api }) => {
  api.on("GET /local/people/7", { status: 404, json: { error: "Person not found" } });
  await openTools(app, use, {
    ...tool,
    blocks: tool.blocks.map((block) => block.id === "person-card" ? { ...block, title: "Person profile and status" } : block),
    calls: [...tool.calls, {
      id: "person-details",
      name: "Person details",
      requestId: "get-person",
      mappings: { id: { call: { callId: "person-call", path: "$.managerId" } } },
      write: false,
    }],
  });
  await app.page.getByRole("button", { name: "Variables", exact: true }).click();
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  const card = app.root.locator(".tool-block[data-block=fields]").first();
  const narrow = app.root.locator(".tool-row .tool-cell");
  await expect(card.locator(".tool-error-body")).toBeVisible();
  await expect(card.getByRole("button", { name: "Run lookup again" })).toBeVisible();
  await app.shot("U01");
  const widths = await narrow.evaluateAll((cells) => cells.map((el) => el.getBoundingClientRect().width));
  expect(Math.min(...widths)).toBeGreaterThanOrEqual(220);
  const fits = await card.evaluate((el) => {
    const title = el.querySelector(".tool-block-title");
    const heading = el.querySelector(".tool-block-head");
    const buttons = [...el.querySelectorAll(".tool-problem-actions button")];
    if (!title || !heading || buttons.length !== 2) return false;
    const bounds = el.getBoundingClientRect();
    const titleRange = document.createRange();
    titleRange.selectNodeContents(title);
    const text = titleRange.getBoundingClientRect();
    const siblings = [...heading.children].filter((child) => child !== title);
    return siblings.every((child) => {
      const box = child.getBoundingClientRect();
      return box.top >= text.bottom || box.left >= text.right || box.bottom <= text.top;
    }) && buttons.every((button) => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const label = range.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return box.right <= bounds.right && box.bottom <= bounds.bottom && label.height <= box.height && label.left >= box.left && label.right <= box.right;
    });
  });
  expect(fits).toBe(true);
});

for (const theme of ["light", "dark"] as const) {
  test(`HTTP error cards show their status once in ${theme}`, async ({ app, api }) => {
    api.on("GET /local/people/7", { status: 404, json: { error: "Person not found" } });
    await app.page.setViewportSize({ width: 1280, height: 850 });
    await app.open({ section: "tools", theme, tools: [tool], more: use });
    await app.root.getByRole("button", { name: "Look up", exact: true }).click();
    const cards = app.root.locator(".tool-data.state-http-error");
    await expect(cards).toHaveCount(2);
    await app.shot(theme === "light" ? "U31" : "U31-dark");
    for (const card of await cards.all()) {
      await expect(card.locator(".tool-block-status")).toHaveText(/^\d+(?:\.\d+)? ms$/);
      await expect(card.locator(".tool-problem-text")).toContainText("404");
      await expect(card.locator(".tool-error-body")).toContainText("Person not found");
    }
  });
}

test("Calls names the environment source once", async ({ app }) => {
  await openTools(app, build);
  await app.shot("R23-U20");
  await expect(app.root.locator(".call-chip").filter({ hasText: "baseUrl" })).toHaveText(/^baseUrl\s+environment$/);
  await expect(app.root.locator(".call-chip").filter({ hasText: "baseUrl" }).getByRole("img", { name: "←" })).toBeVisible();
});

test("Connect stays quiet until needed and can be reached by keyboard", async ({ app }) => {
  await openTools(app, build);
  const connected = app.root.getByRole("button", { name: "Connect Person", exact: true });
  const unconnected = app.root.getByRole("button", { name: "Connect Unconnected", exact: true });
  await expect(connected).toBeAttached();
  await app.shot("U30");
  await expect(connected).toHaveCSS("opacity", "0");
  await expect(unconnected).toHaveCSS("opacity", "1");
  const block = app.root.locator('[data-block-id="person-card"]');
  await block.hover();
  await expect(connected).toHaveCSS("opacity", "1");
  await app.page.mouse.move(0, 0);
  await block.focus();
  await app.page.keyboard.press("Tab");
  await app.page.keyboard.press("Tab");
  await expect(connected).toBeFocused();
  await expect(connected).toHaveCSS("opacity", "1");
  await connected.press("Enter");
  await expect(app.page.getByRole("dialog", { name: /^Connect/ })).toBeVisible();
  await app.page.keyboard.press("Escape");
  await app.root.getByRole("heading", { name: tool.name, exact: true }).click();
  await expect(connected).toHaveCSS("opacity", "1");
});

test("one compact tool switcher opens another tool at 900 by 600", async ({ app }) => {
  const other = { ...tool, id: "customer", name: "Find a customer" };
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open({ section: "tools", theme: "light", tools: [tool, other], more: use });
  const switcher = app.root.getByTitle("Switch tools");
  await expect(switcher).toBeVisible();
  await app.shot("R32-U17");
  await expect(app.root.getByRole("combobox", { name: "Tool", exact: true })).toHaveCount(0);
  const toolbar = await app.root.getByRole("banner").boundingBox();
  const pane = await app.root.locator(".tool-pane").boundingBox();
  expect(pane?.y).toBe((toolbar?.y ?? 0) + (toolbar?.height ?? 0));
  expect((await switcher.boundingBox())?.width).toBeGreaterThanOrEqual(76);
  await switcher.click();
  const choices = app.page.getByRole("dialog", { name: "Tools", exact: true });
  await choices.getByRole("button", { name: other.name, exact: true }).click();
  await expect(app.root.getByRole("heading", { name: other.name, exact: true })).toBeVisible();
  await app.root.getByRole("button", { name: "Recent", exact: true }).click();
  await expect(app.root.getByRole("group", { name: "Recent lookups", exact: true })).toBeVisible();
});

test("sidebar action hit areas reach 24 by 24 without touching adjacent targets", async ({ app }) => {
  await openTools(app);
  const sidebar = app.root.getByRole("navigation", { name: "Tools and recent lookups" });
  const actions = sidebar.locator(".sidebar-actions button");
  const first = await actions.first().boundingBox();
  if (!first) throw new Error("Missing sidebar actions");
  await app.page.mouse.move(first.x + first.width / 2, first.y + first.height / 2 - 11.5);
  await app.shot("R08-U33");
  const targets = await actions.evaluateAll((buttons) => buttons.map((button) => {
    const box = button.getBoundingClientRect();
    const style = getComputedStyle(button, "::after");
    const insets = [style.top, style.right, style.bottom, style.left].map((value) => parseFloat(value) || 0);
    const x = box.x + insets[3];
    const y = box.y + insets[0];
    const width = box.width - insets[1] - insets[3];
    const height = box.height - insets[0] - insets[2];
    const captures = [0.5, width - 0.5].every((dx) => [0.5, height - 0.5].every((dy) => button.contains(document.elementFromPoint(x + dx, y + dy))));
    return { x, y, width, height, captures };
  }));
  expect(targets).toHaveLength(4);
  for (const [i, target] of targets.entries()) {
    expect(target.width).toBeGreaterThanOrEqual(24);
    expect(target.height).toBeGreaterThanOrEqual(24);
    expect(target.captures).toBe(true);
    const next = targets[i + 1];
    if (next) expect(target.x + target.width).toBeLessThanOrEqual(next.x);
  }
});

test("Open request truncates inside a narrow Build error card", async ({ app, api }) => {
  api.on("GET /local/people/7", { status: 404, json: { error: "Person not found" } });
  await openTools(app, build, tool);
  await app.page.getByRole("button", { name: "Variables", exact: true }).click();
  await app.root.getByRole("button", { name: "Run with sample", exact: true }).click();
  const card = app.root.locator(".tool-block[data-block=fields]").first();
  const openBtn = card.getByRole("button", { name: "Open request", exact: true });
  await expect(openBtn).toBeVisible();
  const layout = await card.evaluate((el) => {
    const btn = [...el.querySelectorAll(".tool-problem-actions button")].find((b) => b.textContent?.trim() === "Open request");
    if (!btn) return null;
    const cardBox = el.getBoundingClientRect();
    const btnBox = btn.getBoundingClientRect();
    const style = getComputedStyle(btn);
    return {
      overflowsRight: btnBox.right > cardBox.right + 0.5,
      textOverflow: style.textOverflow,
      title: btn.getAttribute("title"),
    };
  });
  expect(layout).not.toBeNull();
  expect(layout!.overflowsRight).toBe(false);
  expect(layout!.textOverflow).toBe("ellipsis");
  expect(layout!.title).toBe("Open request");
});

test("compact tool switcher names locked environments", async ({ app }) => {
  const locked: Tool = { ...tool, id: "locked-tool", name: "Locked lookup", settings: { ...tool.settings, environment: { kind: "locked", environmentId: "production" } } };
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open({ section: "tools", theme: "light", tools: [tool, locked], more: use });
  await app.root.getByTitle("Switch tools").click();
  const choices = app.page.getByRole("dialog", { name: "Tools", exact: true });
  await expect(choices.getByRole("button", { name: /Locked lookup.*Production/ })).toBeVisible();
});

test("Retry on a failed Build card asks before sending to production", async ({ app, api }) => {
  api.on("GET /production/people/7", { status: 404, json: { error: "Person not found" } });
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open({ section: "tools", environment: "production", theme: "light", tools: [tool], more: { ...build, "confirm-production": true } });
  await app.root.getByRole("button", { name: /^Run with sample/ }).click();
  const dialog = app.page.getByRole("dialog", { name: /^Run with sample.*Production/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Run with sample on Production" }).click();
  const retryBtn = app.root.locator(".tool-block[data-block=fields]").first().getByRole("button", { name: "Retry", exact: true });
  await expect(retryBtn).toBeVisible();
  expect(api.calls).toEqual(["GET /production/people/7"]);
  await retryBtn.click();
  await expect.poll(async () => (await dialog.isVisible()) || api.calls.length > 1).toBe(true);
  expect(api.calls).toEqual(["GET /production/people/7"]);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(api.calls).toEqual(["GET /production/people/7"]);
  await retryBtn.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Run with sample on Production" }).click();
  await expect.poll(() => api.calls).toEqual(["GET /production/people/7", "GET /production/people/7"]);
});

test("Retry on one failed item in a Build table cell asks before sending to production", async ({ app, api }) => {
  const perItemTool: Tool = {
    id: "people-roles",
    name: "People roles",
    description: "",
    inputs: [],
    calls: [
      {
        id: "list-call",
        name: "List",
        requestId: "list-people",
        mappings: {},
        write: false,
        lists: [{ id: "people", name: "People", path: "$.people", labelPath: "$.name", choose: { kind: "none" } }],
      },
      {
        id: "detail-call",
        name: "Detail",
        requestId: "get-person",
        mappings: { id: { call: { callId: "list-call", path: "$.id", list: { listId: "people", item: { kind: "each" } } } } },
        write: false,
      },
    ],
    blocks: [
      {
        id: "people-table",
        type: "table",
        title: "People",
        callId: "list-call",
        listId: "people",
        fields: [
          { path: "$.name", label: "Name", format: "text" },
          { path: "$.role", label: "Role", format: "text", callId: "detail-call" },
        ],
        row: 0,
        span: 12,
      },
    ],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
  };
  api.on("GET /production/people", { json: { people: [{ id: "1", name: "Ada" }, { id: "2", name: "Grace" }] } });
  api.on("GET /production/people/1", { json: { role: "Engineer" } });
  api.on("GET /production/people/2", { status: 500, json: { error: "down" } });
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open({ section: "tools", environment: "production", theme: "light", tools: [perItemTool], more: { "tool-open": perItemTool.id, "tools-mode": "build", "confirm-production": true } });
  await app.root.getByRole("button", { name: /^Run with sample/ }).click();
  const dialog = app.page.getByRole("dialog", { name: /^Run with sample.*Production/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Run with sample on Production" }).click();
  const retryBtn = app.root.locator(".tool-item-failed").getByRole("button", { name: "Retry", exact: true });
  await expect(retryBtn).toBeVisible();
  await expect.poll(() => api.calls.length).toBe(3);
  const initialCalls = [...api.calls];
  await retryBtn.click();
  await expect.poll(async () => (await dialog.isVisible()) || api.calls.length > 3).toBe(true);
  expect(api.calls).toEqual(initialCalls);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(api.calls).toEqual(initialCalls);
  await retryBtn.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Run with sample on Production" }).click();
  await expect.poll(() => api.calls).toEqual([...initialCalls, "GET /production/people/2"]);
});
