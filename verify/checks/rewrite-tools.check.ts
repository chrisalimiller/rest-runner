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
  await expect(app.root.locator(".tool-spark").first()).toHaveAttribute("aria-label", "Last 2 readings");

  // Auto-refresh hits 500: kept value stays 60 and comparison stays +20 (+50%), not "No change".
  await app.page.clock.fastForward(61_000);
  await expect.poll(() => step).toBeGreaterThanOrEqual(3);
  await expect(app.root.locator(".tool-number-value").first()).toHaveText("60");
  await expect(app.root.locator(".tool-number-change, .tool-trend").first()).toContainText("+20 (+50%)");
  // No second point for the kept answer.
  await expect(app.root.locator(".tool-spark").first()).toHaveAttribute("aria-label", "Last 2 readings");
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
  await app.page.keyboard.press("ArrowUp");
  await expect(rows.nth(0)).toBeFocused();
});

// T02817, T02818: a block shows its own call's answer as it lands, and does not draw again for another call's.
test("ToolBoard draws a block for its own call's answer and not for another's", async ({ app, api }) => {
  api.on("GET /local/people", { status: 200, json: { name: "Ada" } });
  api.on("GET /local/people/slow", { status: 200, json: { total: 42 }, delayMs: 600 });
  api.on("GET /local/people/slower", { status: 200, json: { total: 7 }, delayMs: 2500 });

  // React reports each commit to this hook. A block that was drawn again has a new props object.
  await app.page.addInitScript(() => {
    type Fiber = { tag: number; child: Fiber | null; sibling: Fiber | null; return: Fiber | null; memoizedProps: any };
    const draws = new Map<string, Set<unknown>>();
    const walk = (fiber: Fiber | null) => {
      for (; fiber; fiber = fiber.sibling) {
        const p = fiber.memoizedProps;
        // The function inside a memo (tag 14) that takes what a block card takes.
        if (fiber.return?.tag === 14 && p?.block && p.state && p.findRequest) {
          if (!draws.has(p.block.id)) draws.set(p.block.id, new Set());
          draws.get(p.block.id)!.add(p);
        }
        walk(fiber.child);
      }
    };
    Object.assign(window, {
      blockDraws: (id: string) => draws.get(id)?.size ?? 0,
      __REACT_DEVTOOLS_GLOBAL_HOOK__: {
        supportsFiber: true,
        renderers: new Map(),
        inject: () => 1,
        checkDCE: () => {},
        onCommitFiberRoot: (_: number, root: { current: Fiber }) => walk(root.current),
        onCommitFiberUnmount: () => {},
        onPostCommitFiberRoot: () => {},
      },
    });
  });

  const number = (id: string, callId: string, title: string) => ({ id, type: "number" as const, title, callId, row: 0, fields: [{ path: "$.total", label: "Total", format: "number" as const }] });
  const tool: Tool = {
    id: "three-calls",
    name: "Three calls",
    description: "",
    inputs: [],
    calls: [
      { id: "c1", name: "Fast", requestId: "list-people", mappings: {}, write: false },
      { id: "c2", name: "Slow", requestId: "get-person", mappings: { id: { fixed: "slow" } }, write: false },
      { id: "c3", name: "Slower", requestId: "get-person", mappings: { id: { fixed: "slower" } }, write: false },
    ],
    blocks: [
      { id: "b1", type: "fields", title: "Fast block", callId: "c1", row: 0, fields: [{ path: "$.name", label: "Name", format: "text" }] },
      number("b2", "c2", "Slow block"),
      number("b3", "c3", "Slower block"),
    ],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
  };
  await app.open({ section: "tools", tools: [tool], more: { "tool-open": "three-calls" } });
  await app.root.locator(".tools-layout").getByRole("button", { name: /^Look up/ }).first().click();

  const draws = (id: string) => app.page.evaluate((b) => (window as unknown as { blockDraws: (id: string) => number }).blockDraws(b), id);
  const value = (title: string) => app.root.locator("section").filter({ hasText: title }).locator(".tool-number-value");
  await expect(app.root.getByText("Ada")).toBeVisible();
  const [fast, slow] = [await draws("b1"), await draws("b2")];
  expect(fast).toBeGreaterThan(0);
  await expect(value("Slow block")).toHaveText("42");
  await expect(value("Slower block")).toHaveCount(0);
  expect(await draws("b2")).toBeGreaterThan(slow);
  expect(await draws("b1"), "the fast block, while another call's answer landed").toBe(fast);
  await expect(value("Slower block")).toHaveText("7", { timeout: 10_000 });
  await expect(app.root.getByText("Ada")).toBeVisible();
});
