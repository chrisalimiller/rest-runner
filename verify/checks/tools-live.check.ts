import type { Collection } from "../../src/lib/collections";
import type { Tool } from "../../src/lib/tools/types";
import { expect, test } from "../check";
import { API, request, saved } from "../data";

const collections: Collection[] = [
  {
    id: "sub360",
    name: "Subscriber 360",
    items: [
      saved(request("req-sub", "{{baseUrl}}/subscribers/{{subscriberId}}", { name: "Subscriber" })),
      saved(request("req-acc", "{{baseUrl}}/accounts/{{accountId}}", { name: "Account" })),
      saved(request("req-inv", "{{baseUrl}}/accounts/{{accountId}}/invoices", { name: "Invoices" })),
      saved(request("req-suspend", "{{baseUrl}}/subscribers/{{subscriberId}}/suspend", { name: "Suspend", method: "POST" })),
      saved(request("req-text", "{{baseUrl}}/status-text", { name: "Status text" })),
    ],
  },
];

const subscriberTool = (keepHistory = true): Tool => ({
  id: "sub-360",
  name: "Subscriber 360",
  description: "Look up a subscriber and account details.",
  inputs: [{ name: "subscriberId", label: "Subscriber ID", kind: "text", default: "100234" }],
  calls: [
    { id: "c-sub", name: "Subscriber", requestId: "req-sub", mappings: { subscriberId: { input: "subscriberId" } }, write: false },
    { id: "c-acc", name: "Account", requestId: "req-acc", mappings: { accountId: { call: { callId: "c-sub", path: "$.account.id" } } }, write: false },
    { id: "c-inv", name: "Invoices", requestId: "req-inv", mappings: { accountId: { call: { callId: "c-sub", path: "$.account.id" } } }, write: false },
    { id: "c-suspend", name: "Suspend", requestId: "req-suspend", mappings: { subscriberId: { input: "subscriberId" } }, write: true },
  ],
  blocks: [
    {
      id: "b-sub",
      type: "fields",
      title: "Subscriber",
      callId: "c-sub",
      fields: [
        { path: "$.name", label: "Name", format: "text" },
        { path: "$.joined", label: "Customer since", format: "date" },
      ],
      row: 0,
      span: 6,
    },
    {
      id: "b-balance",
      type: "number",
      title: "Balance",
      callId: "c-acc",
      fields: [{ path: "$.amount", label: "Amount", format: "money" }],
      text: "USD",
      row: 0,
      span: 6,
    },
    {
      id: "b-suspend",
      type: "action",
      title: "Suspend",
      callId: "c-suspend",
      fields: [],
      row: 1,
      span: 6,
    },
  ],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory },
});

function stubSubscriberApi(api: { on(call: string, reply: { status?: number; json?: unknown; body?: string; headers?: Record<string, string> }): void }) {
  api.on("GET /local/subscribers/100234", {
    json: {
      id: "100234",
      name: "Demo Subscriber",
      joined: "2021-03-14",
      autoPay: true,
      region: "UK North",
      account: { id: "A-77", plan: "Unlimited", monthly: 55 },
    },
  });
  api.on("GET /local/accounts/A-77", {
    json: { status: "active", amount: 40, currency: "USD", dueDate: "2027-01-04" },
  });
  api.on("GET /local/accounts/A-77/invoices", {
    json: { invoices: [{ number: "INV-1", amount: 40, paid: true }, { number: "INV-2", amount: 40, paid: false }] },
  });
  api.on("POST /local/subscribers/100234/suspend", { status: 200, json: { ok: true } });
}

test("write calls are never sent while editing, saved lookup sends nothing on Edit, and adding by mouse and keyboard works", async ({ app, api }) => {
  stubSubscriberApi(api);
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", theme: "light", collections, tools: [subscriberTool(true)], more: { "tool-open": "sub-360", "tools-mode": "use" } });

  // 1. Run a lookup first so there is a saved lookup.
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByText("Demo Subscriber")).toBeVisible();
  await expect.poll(() => api.calls).toEqual([
    "GET /local/subscribers/100234",
    "GET /local/accounts/A-77",
    "GET /local/accounts/A-77/invoices",
  ]);
  const callsBeforeEdit = api.calls.length;

  // 2. Press Edit -> starts from the saved lookup and sends NOTHING at all.
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(app.root.getByRole("heading", { name: "Answers you can add" })).toBeVisible();
  await expect(app.root.getByText("From the lookup of 100234. Drag one onto the page.")).toBeVisible();
  await app.page.waitForTimeout(250);
  expect(api.calls.length).toBe(callsBeforeEdit);

  // 3. Select Subscriber block and add `region` by mouse click.
  await app.root.locator('[data-block-id="b-sub"]').click();
  await app.root.locator('[data-answer-call="c-sub"][data-answer-path="$.region"]').click();
  await expect(app.root.locator('[data-block-id="b-sub"]')).toContainText("UK North");

  // The settings panel lies under a dialog, and leaves the screen with its page.
  const panel = app.page.getByRole("region", { name: "Subscriber settings" });
  const onTop = () =>
    panel.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    });
  await expect.poll(onTop).toBe(true);
  await app.page.keyboard.press("Control+k");
  await expect.poll(onTop).toBe(false);
  await app.page.keyboard.press("Escape");
  await app.section("Requests");
  await expect(panel).toHaveCount(0);
  await app.section("Tools");
  await app.root.locator('[data-block-id="b-sub"]').click();

  // 4. Add `autoPay` by keyboard (Enter).
  const autoPayBtn = app.root.locator('[data-answer-call="c-sub"][data-answer-path="$.autoPay"]');
  await autoPayBtn.focus();
  await autoPayBtn.press("Enter");
  await expect(app.root.locator('[data-block-id="b-sub"]')).toContainText("Yes");

  // 5. Add a nested object (`account`) as a block of fields and a list (`invoices`) as a table.
  await app.root.locator('[data-answer-call="c-sub"][data-answer-path="$.account"]').click();
  await expect(app.root.locator('.build-block', { hasText: "Unlimited" })).toBeVisible();
  await app.root.locator('[data-answer-call="c-inv"][data-answer-path="$.invoices"]').click();
  await expect(app.root.getByRole("cell", { name: "INV-1" })).toBeVisible();

  // 6. Press the Action block while editing -> inert, says so, sends 0 write calls!
  const suspendBtn = app.root.locator('[data-block-id="b-suspend"]').getByRole("button", { name: "Suspend", exact: true });
  await expect(suspendBtn).toHaveAttribute("aria-disabled", "true");
  await suspendBtn.click({ force: true });
  await expect(app.root.locator('[data-block-id="b-suspend"]')).toContainText("Actions do not run while editing.");
  await app.page.waitForTimeout(250);
  expect(api.calls.filter((c) => c.startsWith("POST"))).toEqual([]);

  // 7. Save and finish -> persists fields and exits editing, still 0 write calls!
  await app.root.getByRole("button", { name: "Save and finish", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(app.root.getByText("UK North")).toBeVisible();
  await expect(app.root.getByRole("cell", { name: "INV-1" })).toBeVisible();
  expect(api.calls.filter((c) => c.startsWith("POST"))).toEqual([]);
  expect(api.calls.length).toBe(callsBeforeEdit);
});

test("without a saved lookup, Edit asks for input first and sends only reads; no-history tools ask each time", async ({ app, api }) => {
  stubSubscriberApi(api);
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", theme: "light", collections, tools: [subscriberTool(false)], more: { "tool-open": "sub-360", "tools-mode": "use" } });

  // Press Edit with no saved lookup -> sends nothing, asks for input first.
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(app.root.getByText(/No values yet\./)).toBeVisible();
  await app.page.waitForTimeout(250);
  expect(api.calls).toEqual([]);

  // Enter input and press Look up -> sends ONLY the read calls, never POST Suspend.
  await app.root.getByLabel("Subscriber ID", { exact: true }).fill("100234");
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByText("Demo Subscriber")).toBeVisible();
  await expect.poll(() => api.calls).toEqual([
    "GET /local/subscribers/100234",
    "GET /local/accounts/A-77",
    "GET /local/accounts/A-77/invoices",
  ]);
  expect(api.calls.filter((c) => c.startsWith("POST"))).toEqual([]);

  // Finish editing and press Edit again: because keepHistory is false, it asks again without sending.
  await app.root.getByRole("button", { name: "Save and finish", exact: true }).click();
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(app.root.getByText(/No values yet\./)).toBeVisible();
  await app.page.waitForTimeout(200);
  expect(api.calls).toHaveLength(3);
});

test("keyboard alone at 900x600 in dark: edit, add a field, move a block, change how it shows, save, with visible focus and accessible names", async ({ app, api }) => {
  stubSubscriberApi(api);
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open({ section: "tools", theme: "dark", collections, tools: [subscriberTool(true)], more: { "tool-open": "sub-360", "tools-mode": "use" } });

  // Run one lookup first via keyboard (focus starts in Subscriber ID input on open).
  await app.page.keyboard.press("Enter");
  await expect(app.root.getByText("Demo Subscriber")).toBeVisible();

  const hasVisibleFocus = () =>
    app.page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return false;
      const style = getComputedStyle(el);
      const hasRing = style.boxShadow !== "none" || (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0);
      const r = el.getBoundingClientRect();
      return hasRing && r.width > 0 && r.height > 0;
    });

  // Helper: Tab forward or backward until the target locator has focus (true keyboard navigation, triggers :focus-visible).
  const tabTo = async (locator: ReturnType<typeof app.page.locator>, maxTabs = 40, reverse = false) => {
    for (let i = 0; i < maxTabs; i++) {
      if (await locator.evaluate((el) => el === document.activeElement)) return;
      await app.page.keyboard.press(reverse ? "Shift+Tab" : "Tab");
    }
    await expect(locator).toBeFocused();
  };

  // 1. Edit via keyboard
  const editBtn = app.root.getByRole("button", { name: "Edit", exact: true });
  await tabTo(editBtn, 30, true);
  expect(await hasVisibleFocus()).toBe(true);
  await app.page.keyboard.press("Enter");
  await expect(app.root.getByRole("heading", { name: "Answers you can add" })).toBeVisible();

  // 2. Add a field by keyboard (Tab to region in Answers panel, press Enter)
  const regionBtn = app.root.locator('[data-answer-call="c-sub"][data-answer-path="$.region"]');
  await tabTo(regionBtn, 40, false);
  expect(await hasVisibleFocus()).toBe(true);
  expect(await regionBtn.getAttribute("aria-label")).toContain("Add region");
  await app.page.keyboard.press("Enter");
  await expect(app.root.getByText("UK North")).toBeVisible();

  // 3. Move a block by keyboard using its grip handle (ArrowLeft)
  const handle = app.root.locator('[data-block-id="b-balance"] .build-handle');
  await tabTo(handle, 60, false);
  expect(await hasVisibleFocus()).toBe(true);
  expect(await handle.getAttribute("aria-label")).toContain("Move Balance");
  const beforePos = await app.root.locator('[data-block-id="b-balance"]').boundingBox();
  await app.page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await app.root.locator('[data-block-id="b-balance"]').boundingBox())!.x).toBeLessThan(beforePos!.x);

  // 4. Select block by keyboard (Shift+Tab to block container -> Enter) -> focus enters BlockInspector -> change "As" format and "Turn red"
  const balanceBlock = app.root.locator('[data-block-id="b-balance"]');
  await tabTo(balanceBlock, 10, true);
  expect(await hasVisibleFocus()).toBe(true);
  await app.page.keyboard.press("Enter");
  const inspector = app.page.getByRole("region", { name: "Balance settings" });
  await expect(inspector).toBeVisible();
  expect(await hasVisibleFocus()).toBe(true);
  const asSelect = inspector.getByLabel("As", { exact: true });
  await tabTo(asSelect, 10, false);
  expect(await hasVisibleFocus()).toBe(true);
  await asSelect.selectOption("number");
  await app.page.keyboard.press("Tab");
  await inspector.getByLabel("Turn red when", { exact: true }).selectOption("lt");
  await app.page.keyboard.press("Tab");
  await app.page.keyboard.type("100");
  await app.page.keyboard.press("Escape");
  await expect(inspector).toHaveCount(0);
  await expect(balanceBlock).toBeFocused();

  // 5. Save and finish by keyboard
  const saveBtn = app.root.getByRole("button", { name: "Save and finish", exact: true });
  await tabTo(saveBtn, 40, true);
  expect(await hasVisibleFocus()).toBe(true);
  await app.page.keyboard.press("Enter");
  await expect(app.root.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(app.root.getByRole("button", { name: "Edit", exact: true })).toBeFocused();
  // Verify the saved format & rule stuck (40 instead of 40.00, tinted critical rule)
  await expect(app.root.locator(".tool-number-value.rule-critical")).toHaveText("40");
});

test("Discard with Undo restores unsaved edits and returns to editing", async ({ app, api }) => {
  stubSubscriberApi(api);
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", theme: "light", collections, tools: [subscriberTool(true)], more: { "tool-open": "sub-360", "tools-mode": "use" } });
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByText("Demo Subscriber")).toBeVisible();

  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.locator('[data-answer-call="c-sub"][data-answer-path="$.region"]').click();
  await expect(app.root.getByText("UK North")).toBeVisible();

  await app.root.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(app.root.getByText("UK North")).toHaveCount(0);

  // Undo restores the discarded draft and re-opens editing.
  await app.page.locator(".toast").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(app.root.getByRole("heading", { name: "Answers you can add" })).toBeVisible();
  await expect(app.root.getByText("UK North")).toBeVisible();
});

test("edge states: failed call, non-JSON answer, missing field, deleted request, and tool made from a request", async ({ app, api }) => {
  api.on("GET /local/subscribers/100234", { json: { name: "Demo Subscriber" } }); // `joined` removed!
  api.on("GET /local/accounts/A-77", { status: 500, json: { error: "Account service down" } });
  api.on("GET /local/status-text", { body: "ALL SYSTEMS OK", headers: { "content-type": "text/plain" } });

  const edgeTool: Tool = {
    id: "edge-tool",
    name: "Edge cases",
    description: "",
    inputs: [],
    calls: [
      { id: "c-sub", name: "Subscriber", requestId: "req-sub", mappings: { subscriberId: { fixed: "100234" } }, write: false },
      { id: "c-acc", name: "Account", requestId: "req-acc", mappings: { accountId: { fixed: "A-77" } }, write: false },
      { id: "c-txt", name: "Status text", requestId: "req-text", mappings: {}, write: false },
      { id: "c-gone", name: "Deleted call", requestId: "req-deleted-id", mappings: {}, write: false },
    ],
    blocks: [
      {
        id: "b-sub",
        type: "fields",
        title: "Subscriber",
        callId: "c-sub",
        fields: [
          { path: "$.name", label: "Name", format: "text" },
          { path: "$.joined", label: "Joined", format: "date" },
        ],
        row: 0,
        span: 6,
      },
    ],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
  };

  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", theme: "light", collections, tools: [edgeTool], more: { "tool-open": "edge-tool", "tools-mode": "build" } });

  // No values yet state
  await expect(app.root.getByText(/No values yet\./)).toBeVisible();
  // Deleted request state
  await expect(app.root.getByText("This request was deleted from the library.")).toBeVisible();

  // Look up to load failed, non-JSON, and missing-field states
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByText("Returned 500")).toBeVisible();
  await expect(app.root.getByText("This answer is not JSON")).toBeVisible();
  await expect(app.root.getByText("not in this answer")).toBeVisible();

  // Can add a Text block from the non-JSON prompt
  await app.root.getByRole("button", { name: "Add Text block", exact: true }).click();
  await expect(app.root.getByText("ALL SYSTEMS OK")).toBeVisible();

  // Can remove the missing field from the Answers panel
  await app.root.getByRole("button", { name: /Remove missing field Joined/ }).click();
  await expect(app.root.getByText("not in this answer")).toHaveCount(0);

  // Tool made from a request that needs inputs asks for them on the page (without sending)
  const beforeCalls = api.calls.length;
  await app.sidebar.getByText("Subscriber", { exact: true }).click({ button: "right" });
  await app.page.getByRole("menuitem", { name: "Make a tool from this request" }).click();
  await expect(app.root.getByText(/Type Subscriber id, then press Look up/i)).toBeVisible();
  await app.page.waitForTimeout(200);
  expect(api.calls.length).toBe(beforeCalls);
});

void API;

test("a field is dragged onto a block and onto Drop here, and calls are added, moved and removed in the list", async ({ app, api }) => {
  stubSubscriberApi(api);
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", theme: "light", collections, tools: [subscriberTool(true)], more: { "tool-open": "sub-360", "tools-mode": "use" } });
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByText("Demo Subscriber")).toBeVisible();
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();

  // Onto the block under the pointer, with no block selected.
  const sub = app.root.locator('[data-block-id="b-sub"]');
  await app.root.locator('[data-answer-call="c-sub"][data-answer-path="$.region"]').dragTo(sub);
  await expect(sub).toContainText("UK North");

  // Onto "Drop here": a block of its own.
  const blocks = await app.root.locator(".build-block").count();
  await app.root.locator('[data-answer-call="c-acc"][data-answer-path="$.currency"]').dragTo(app.root.locator("[data-drop-here]"));
  await expect(app.root.locator(".build-block")).toHaveCount(blocks + 1);
  await expect(app.root.locator(".build-block").last()).toContainText("USD");

  const names = app.root.locator(".answers-call-name");
  await expect(names).toHaveText(["Subscriber", "Account", "Invoices", "Suspend"]);
  await app.root.getByRole("button", { name: "Add another request" }).click();
  await app.page.getByRole("dialog").getByText("Status text").click();
  await app.page.keyboard.press("Escape");
  await expect(names).toHaveText(["Subscriber", "Account", "Invoices", "Suspend", "Status text"]);
  const act = async (item: string) => {
    await app.root.getByRole("button", { name: "Call actions: Status text" }).click();
    await app.page.getByRole("menuitem", { name: item }).click();
  };
  await act("Move up");
  await expect(names).toHaveText(["Subscriber", "Account", "Invoices", "Status text", "Suspend"]);
  await act("Remove call");
  await expect(names).toHaveText(["Subscriber", "Account", "Invoices", "Suspend"]);
});

for (const size of [
  { width: 900, height: 600 },
  { width: 1280, height: 820 },
]) {
  test(`after adding a table at the end at ${size.width}x${size.height}, the list and the page scroll on their own and the header stays`, async ({ app, api }) => {
    stubSubscriberApi(api);
    await app.page.setViewportSize(size);
    await app.open({ section: "tools", theme: "light", collections, tools: [subscriberTool(true)], more: { "tool-open": "sub-360", "tools-mode": "use" } });
    await app.root.getByRole("button", { name: "Look up", exact: true }).click();
    await expect(app.root.getByText("Demo Subscriber")).toBeVisible();
    await app.root.getByRole("button", { name: "Edit", exact: true }).click();

    // A narrow pane shows the list and the page as two tabs.
    const tabs = app.root.getByRole("tablist", { name: "Editing panels" });
    const show = async (name: "Answers" | "Page") => {
      if (await tabs.count()) await tabs.getByRole("tab", { name }).click();
    };
    await show("Answers");
    await app.root.locator('[data-answer-call="c-inv"][data-answer-path="$.invoices"]').click();
    await show("Page");
    const table = app.root.locator(".build-block").last();
    await expect(table).toContainText("INV-1");
    await table.evaluate((el) => el.scrollIntoView({ block: "center" }));

    const measure = () =>
      app.root.locator(".tool-live-shell").evaluate((shell) => {
        const box = (selector: string) => shell.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
        const s = shell.getBoundingClientRect();
        const strip = shell.querySelector(".tool-edit-tabs")?.getBoundingClientRect();
        let scrolled = 0;
        for (let el: Element | null = shell; el; el = el.parentElement) scrolled += el.scrollTop;
        return { top: strip ? strip.bottom : s.top, bottom: s.bottom, scrolled, box: { list: box(".answers-panel"), head: box(".tool-use-head"), page: box(".build-page-scroll") } };
      });

    // The page: its header is in place and the rest of the height is its own scroller, holding the table.
    const onPage = await measure();
    expect(onPage.scrolled).toBe(0);
    expect(onPage.box.head.top).toBeGreaterThanOrEqual(onPage.top - 1);
    expect(Math.abs(onPage.box.page.bottom - onPage.bottom)).toBeLessThanOrEqual(1);
    const scroller = await app.root.locator(".build-page-scroll").evaluate((el) => ({ over: el.scrollHeight - el.clientHeight, style: getComputedStyle(el).overflowY }));
    expect(scroller.style).toBe("auto");
    expect(scroller.over).toBeGreaterThan(0);
    const inside = (await table.boundingBox())!;
    expect(inside.y).toBeLessThan(onPage.bottom);
    expect(inside.y + inside.height).toBeGreaterThan(onPage.box.page.top);

    // The new block's settings panel is open, and lies on the page, not on the header's buttons.
    // Polled: the panel pops in.
    await expect.poll(async () => (await app.page.locator(".block-inspector").boundingBox())!.y).toBeGreaterThanOrEqual(onPage.box.page.top - 1);
    await app.root.getByRole("button", { name: "Look up", exact: true }).click({ trial: true });

    // The list: from the top of the shell to its bottom, whatever the page is scrolled to.
    await show("Answers");
    const onList = await measure();
    expect(onList.scrolled).toBe(0);
    expect(Math.abs(onList.box.list.top - onList.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(onList.box.list.bottom - onList.bottom)).toBeLessThanOrEqual(1);
    await expect(app.root.getByRole("heading", { name: "Answers you can add" })).toBeInViewport();
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`Answers and Page are keyboard-accessible with Variables docked in ${theme}`, async ({ app, api }) => {
    stubSubscriberApi(api);
    await app.page.setViewportSize({ width: 1100, height: 600 });
    await app.open({ section: "tools", theme, collections, tools: [subscriberTool()], more: { "tool-open": "sub-360" } });
    await app.root.getByRole("button", { name: "Look up", exact: true }).click();
    await expect(app.root.getByText("Demo Subscriber")).toBeVisible();
    await app.page.getByRole("button", { name: "Variables", exact: true }).click();
    await app.root.getByRole("button", { name: "Edit", exact: true }).click();

    const strip = app.root.getByRole("tablist", { name: "Editing panels" });
    const pageTab = strip.getByRole("tab", { name: "Page" });
    const answersTab = strip.getByRole("tab", { name: "Answers" });
    const list = app.root.locator(".answers-panel");
    const page = app.root.locator(".build-page-scroll");
    const block = app.root.locator('[data-block-id="b-sub"]');
    const inspector = app.page.getByRole("region", { name: "Subscriber settings" });
    await expect(pageTab).toHaveAttribute("aria-selected", "true");
    await block.press("Enter");
    await expect(inspector.getByRole("textbox", { name: "Block title" })).toBeFocused();
    await pageTab.press("ArrowLeft");
    await expect(answersTab).toBeFocused();
    await expect(answersTab).toHaveAttribute("aria-selected", "true");
    await expect(page).toBeHidden();
    await expect(inspector).toBeHidden();
    await expect(app.root.getByRole("tabpanel", { name: "Answers", exact: true })).toBeVisible();
    await expect(list.getByRole("heading", { name: "Answers you can add" })).toBeInViewport();
    await app.shot(`narrow-answers-${theme}-1100`);

    const region = list.locator('[data-answer-call="c-sub"][data-answer-path="$.region"]');
    await region.press("Enter");
    await expect(pageTab).toHaveAttribute("aria-selected", "true");
    await expect(list).toBeHidden();
    await expect(block).toContainText("UK North");
    await expect(block).toBeFocused();
    await expect(inspector).toBeVisible();
    await expect.poll(async () => {
      const bounds = await inspector.boundingBox();
      const scroll = await page.boundingBox();
      return !!bounds && !!scroll && bounds.y >= scroll.y - 1 && bounds.x + bounds.width <= scroll.x + scroll.width + 1;
    }).toBe(true);
    await app.shot(`narrow-page-${theme}-1100`);
    await app.root.getByRole("button", { name: "Save and finish" }).click();
    expect(api.calls).toHaveLength(3);
  });
}
