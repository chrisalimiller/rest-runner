import type { Tool } from "../../src/lib/tools/types";
import { expect, test } from "../check";

// T01451: Failed auto-refresh keeps the last good Number value, real trend text, and sparkline without duplicating a point.
test("Number block keeps its previous comparison after a failed auto-refresh", async ({ app, api }) => {
  let step = 0;
  api.on("GET /local/people", () => {
    step += 1;
    if (step === 1) return { status: 200, json: { cpu: 40 } };
    if (step === 2) return { status: 200, json: { cpu: 60 } };
    return { status: 500, json: { error: "down" } };
  });

  const tool: Tool = {
    id: "cpu-dash",
    name: "CPU Dash",
    description: "",
    inputs: [],
    calls: [{ id: "c1", name: "Stats", requestId: "list-people", mappings: {}, write: false }],
    blocks: [{ id: "b1", type: "number", title: "CPU", callId: "c1", row: 0, fields: [{ path: "$.cpu", label: "CPU", format: "number", track: true }] }],
    refresh: { everySeconds: 60 },
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
  };
  await app.page.clock.install();
  await app.open({ section: "tools", tools: [tool], more: { "tool-open": "cpu-dash" } });

  const run = app.root.locator(".tools-layout").getByRole("button", { name: /^Look up/ }).first();
  await run.click();
  await expect(app.root.locator(".tool-number-value").first()).toHaveText("40");

  await app.page.clock.fastForward(1000);
  await run.click();
  await expect(app.root.locator(".tool-number-value").first()).toHaveText("60");
  await expect(app.root.locator(".tool-number-change, .tool-trend").first()).toContainText("+20 (+50%)");

  // Auto-refresh hits 500: kept value stays 60 and comparison stays +20 (+50%), not "No change".
  await app.page.clock.fastForward(61_000);
  await expect.poll(() => step).toBeGreaterThanOrEqual(3);
  await expect(app.root.locator(".tool-number-value").first()).toHaveText("60");
  await expect(app.root.locator(".tool-number-change, .tool-trend").first()).toContainText("+20 (+50%)");
});

// T02805: Pick-a-row table keyboard navigation (ArrowDown, ArrowUp, Home, End, unrelated key).
test("pick-a-row table moves focus with ArrowDown, ArrowUp, Home, End and ignores other keys", async ({ app, api }) => {
  api.on("GET /local/people", { status: 200, json: { devices: [{ model: "One" }, { model: "Two" }, { model: "Three" }] } });
  const tool: Tool = {
    id: "pick-keys",
    name: "Pick keys",
    description: "",
    inputs: [],
    calls: [
      { id: "c1", name: "Devices", requestId: "list-people", mappings: {}, write: false, pickRow: { listPath: "$.devices", labelPath: "$.model" } },
      { id: "c2", name: "Details", requestId: "get-person", mappings: { id: { call: { callId: "c1", path: "$.model" } } }, write: false },
    ],
    blocks: [{ id: "b1", type: "table", title: "Devices", callId: "c1", row: 0, fields: [{ path: "$.model", label: "Model", format: "text" }] }],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
  };
  await app.open({ section: "tools", tools: [tool], more: { "tool-open": "pick-keys" } });
  await app.root.locator(".tools-layout").getByRole("button", { name: /^Look up/ }).first().click();

  const rows = app.root.getByRole("radio");
  await expect(rows).toHaveCount(3);
  await rows.nth(0).focus();
  await app.page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await app.page.keyboard.press("End");
  await expect(rows.nth(2)).toBeFocused();
  await app.page.keyboard.press("ArrowDown");
  await expect(rows.nth(2)).toBeFocused();
  await app.page.keyboard.press("ArrowUp");
  await expect(rows.nth(1)).toBeFocused();
  await app.page.keyboard.press("a");
  await expect(rows.nth(1)).toBeFocused();
  await app.page.keyboard.press("Home");
  await expect(rows.nth(0)).toBeFocused();
});

// T02817, T02818: Independent block shows its answer while another call is still running, and updates when its own answer lands.
test("ToolBoard renders each block's answer as its own call completes without disturbing other blocks", async ({ app, api }) => {
  api.on("GET /local/people", { status: 200, json: { name: "Ada" } });
  api.on("GET /local/people/slow", { status: 200, json: { total: 42 }, delayMs: 400 });

  const tool: Tool = {
    id: "two-calls",
    name: "Two calls",
    description: "",
    inputs: [],
    calls: [
      { id: "c1", name: "Fast", requestId: "list-people", mappings: {}, write: false },
      { id: "c2", name: "Slow", requestId: "get-person", mappings: { id: { fixed: "slow" } }, write: false },
    ],
    blocks: [
      { id: "b1", type: "fields", title: "Fast block", callId: "c1", row: 0, fields: [{ path: "$.name", label: "Name", format: "text" }] },
      { id: "b2", type: "number", title: "Slow block", callId: "c2", row: 0, fields: [{ path: "$.total", label: "Total", format: "number" }] },
    ],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
  };
  await app.open({ section: "tools", tools: [tool], more: { "tool-open": "two-calls" } });
  await app.root.locator(".tools-layout").getByRole("button", { name: /^Look up/ }).first().click();

  await expect(app.root.getByText("Ada")).toBeVisible();
  await expect(app.root.locator(".tool-number-value").first()).toHaveText("42", { timeout: 5000 });
  await expect(app.root.getByText("Ada")).toBeVisible();
});
