import type { Tool, ToolBlock } from "../../src/lib/tools/types";
import { expect, test } from "../check";
import type { Seed } from "../data";

const card = (id: string, extra: Partial<ToolBlock> = {}): ToolBlock => ({ id, type: "fields", title: `Card ${id}`, fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, callId: "person-call", ...extra });
const tool: Tool = {
  id: "person",
  name: "Find a person",
  description: "",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
  calls: [{ id: "person-call", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
  blocks: [card("one")],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};
const seed = (mode: "use" | "build", extra: Seed = {}): Seed => ({ section: "tools", theme: "light", tools: [tool], more: { "tool-open": tool.id, "tools-mode": mode }, ...extra });
const question = /^Look up.*Production/;

for (const from of ["the input", "the button"] as const) {
  test(`holding Enter on ${from} leaves the sample question open and sends nothing`, async ({ app, api }) => {
    await app.page.setViewportSize({ width: 1000, height: 700 });
    await app.open(seed("build", { environment: "production" }));
    const target = from === "the input" ? app.root.getByLabel("Person ID", { exact: true }) : app.root.getByRole("button", { name: /^Look up/ });
    await target.focus();
    const keys = await app.page.context().newCDPSession(app.page);
    const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
    // An even number of presses: without the guard for repeats, the question ends up closed.
    for (let i = 0; i < 20; i++) {
      await keys.send("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", autoRepeat: i > 0, ...enter });
      expect(await app.page.getByRole("dialog", { name: question }).count(), `after ${i + 1} key events`).toBe(1);
    }
    await keys.send("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
    expect(api.calls).toEqual([]);
  });
}

test("leaving the page drops the sample question and keeps the work in Connect", async ({ app, api }) => {
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open(seed("build", { environment: "production" }));
  await app.root.locator('[data-block-id="one"]').press("Enter");
  await app.page.getByRole("region", { name: "Card one settings" }).getByRole("button", { name: "More", exact: true }).click();
  const connect = app.page.getByRole("dialog", { name: "Connect fields block" });
  await connect.getByRole("button", { name: /Fields$/ }).click();
  const path = connect.getByPlaceholder(/type a path/);
  await path.fill("$.unfinished");
  const run = connect.getByRole("button", { name: "Run with sample on Production" });
  await run.press("Enter");
  await expect(app.page.getByRole("dialog", { name: question })).toBeVisible();
  await app.page.keyboard.press("Escape");
  await expect(run).toBeFocused();
  await run.press("Enter");
  await expect(app.page.getByRole("dialog", { name: question })).toBeVisible();
  await app.page.keyboard.press("Control+2");
  await expect(app.root.getByRole("toolbar", { name: "Filter runs" })).toBeVisible();
  await app.page.keyboard.press("Control+1");
  await expect(connect).toBeVisible();
  await expect(app.page.getByRole("dialog", { name: question })).toHaveCount(0);
  await expect(path).toHaveValue("$.unfinished");
  expect(api.calls).toEqual([]);
});

test("the title bar fits at 900 by 600 beside the Windows window buttons", async ({ app }) => {
  await app.page.addInitScript(() => {
    let id = 1;
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
        transformCallback: () => id++,
        invoke: async (command: string) => (command.includes("|is_") ? false : command.endsWith("|listen") ? id++ : null),
      },
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    });
  });
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open(seed("use", { environment: "production", tools: [{ ...tool, name: "Customer account lookup with billing history and devices" }] }));
  await expect(app.root.getByRole("button", { name: "Minimize" })).toBeVisible();
  await expect
    .poll(() =>
      app.root.getByRole("banner").evaluate((bar) => {
        // The empty space between the two sides lies under the centred search; it holds nothing.
        const boxes = [...bar.children].filter((el) => !el.classList.contains("topbar-gap")).map((el) => el.getBoundingClientRect()).filter((box) => box.width > 0);
        return { overflow: bar.scrollWidth - bar.clientWidth, overlaps: boxes.filter((box, i) => i > 0 && box.left < boxes[i - 1].right - 0.5).length };
      }),
    )
    .toEqual({ overflow: 0, overlaps: 0 });
});
