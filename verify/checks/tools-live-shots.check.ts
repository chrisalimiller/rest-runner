// Before/after pictures for PR 10 (live tools): use, editing, block selected, adding a table, no saved lookup, failed call.
// Compatible with both the old Build mode (--base) and the new live editing page.
import type { Page } from "@playwright/test";
import type { Collection } from "../../src/lib/collections";
import type { Tool } from "../../src/lib/tools/types";
import { expect, test } from "../check";
import { request, saved } from "../data";

const collections: Collection[] = [
  {
    id: "sub360",
    name: "Subscriber 360",
    items: [
      saved(request("req-sub", "{{baseUrl}}/subscribers/{{subscriberId}}", { name: "Subscriber" })),
      saved(request("req-acc", "{{baseUrl}}/accounts/{{accountId}}", { name: "Account" })),
      saved(request("req-usage", "{{baseUrl}}/accounts/{{accountId}}/usage", { name: "Usage" })),
      saved(request("req-inv", "{{baseUrl}}/accounts/{{accountId}}/invoices", { name: "Invoices" })),
      saved(request("req-suspend", "{{baseUrl}}/subscribers/{{subscriberId}}/suspend", { name: "Suspend", method: "POST" })),
    ],
  },
];

const makeTool = (keepHistory = true): Tool => ({
  id: "sub-360",
  name: "Subscriber 360",
  description: "Look up a subscriber and account details.",
  inputs: [{ name: "subscriberId", label: "Subscriber ID", kind: "text", default: "100234" }],
  calls: [
    { id: "c-sub", name: "Subscriber", requestId: "req-sub", mappings: { subscriberId: { input: "subscriberId" } }, write: false },
    { id: "c-acc", name: "Account", requestId: "req-acc", mappings: { accountId: { call: { callId: "c-sub", path: "$.account.id" } } }, write: false },
    { id: "c-usage", name: "Usage", requestId: "req-usage", mappings: { accountId: { call: { callId: "c-sub", path: "$.account.id" } } }, write: false },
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
        { path: "$.autoPay", label: "Auto-pay", format: "yes-no" },
      ],
      row: 0,
      span: 4,
    },
    {
      id: "b-status",
      type: "status",
      title: "Account status",
      callId: "c-acc",
      fields: [{ path: "$.status", label: "Status", format: "text" }],
      text: "active = green\nsuspended = red",
      row: 0,
      span: 4,
    },
    {
      id: "b-balance",
      type: "number",
      title: "Balance",
      callId: "c-acc",
      fields: [{ path: "$.amount", label: "Amount", format: "money", rules: [{ when: { op: "lt", value: "0" }, tone: "critical" }] }],
      text: "USD",
      row: 0,
      span: 4,
    },
    {
      id: "b-usage",
      type: "number",
      title: "Data used",
      callId: "c-usage",
      fields: [{ path: "$.usedGb", label: "Used", format: "number" }],
      text: "GB",
      row: 1,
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

function stubOk(api: { on(call: string, reply: { status?: number; json?: unknown }): void }) {
  api.on("GET /local/subscribers/100234", {
    json: { id: "100234", name: "Demo Subscriber", joined: "2021-03-14", autoPay: true, region: "UK North", account: { id: "A-77" } },
  });
  api.on("GET /local/accounts/A-77", {
    json: { status: "active", amount: 40, currency: "USD", dueDate: "2027-01-04" },
  });
  api.on("GET /local/accounts/A-77/usage", {
    json: { usedGb: 12.5, limitGb: 50 },
  });
  api.on("GET /local/accounts/A-77/invoices", {
    json: { invoices: [{ number: "INV-1", amount: 40, paid: true }, { number: "INV-2", amount: 40, paid: false }] },
  });
}

async function settleAnimations(page: Page) {
  await page.evaluate(async () => {
    const anims = document.getAnimations().filter((a) => a.playState === "running");
    await Promise.allSettled(anims.map((a) => a.finished));
  });
  await page.waitForTimeout(150);
}

const sizes = [
  { tag: "1280", width: 1280, height: 820 },
  { tag: "900", width: 900, height: 600 },
] as const;

for (const theme of ["light", "dark"] as const) {
  for (const size of sizes) {
    const suffix = `${theme}-${size.tag}`;

    test(`pictures: use, editing, selected and table (${suffix})`, async ({ app, api }) => {
      stubOk(api);
      await app.page.setViewportSize(size);
      await app.open({ section: "tools", theme, collections, tools: [makeTool(true)], more: { "tool-open": "sub-360", "tools-mode": "use" } });
      await app.root.getByRole("button", { name: "Look up", exact: true }).click();
      await expect(app.root.getByText("Demo Subscriber")).toBeVisible();
      await expect(app.root.getByText("12.5")).toBeVisible();
      await settleAnimations(app.page);
      await app.shot(`use-${suffix}`);

      const oldBuildRadio = app.root.getByRole("radio", { name: "Build" });
      const isOld = (await oldBuildRadio.count()) > 0;
      if (isOld) {
        await oldBuildRadio.click();
        await app.root.getByRole("button", { name: "Run with sample", exact: true }).click();
        if (size.height === 600) await app.root.getByRole("tab", { name: "Page" }).click();
        await expect(app.root.getByText("Demo Subscriber")).toBeVisible();
        await settleAnimations(app.page);
        await app.shot(`editing-${suffix}`);

        await app.root.locator('[data-block-id="b-balance"]').click();
        await settleAnimations(app.page);
        await app.shot(`selected-${suffix}`);

        const closeConnect = app.page.getByRole("dialog").getByRole("button", { name: "Close", exact: true });
        if (await closeConnect.isVisible()) await closeConnect.click();
        await app.root.getByRole("button", { name: "Add block", exact: true }).click();
        await app.page.getByRole("option", { name: /^Table/ }).click();
        await settleAnimations(app.page);
        await app.shot(`table-${suffix}`);
      } else {
        await app.root.getByRole("button", { name: "Edit", exact: true }).click();
        await expect(app.root.getByRole("heading", { name: "Answers you can add" })).toBeVisible();
        await settleAnimations(app.page);
        await app.shot(`editing-${suffix}`);

        await app.root.locator('[data-block-id="b-balance"]').click();
        await expect(app.page.getByRole("region", { name: "Balance settings" })).toBeVisible();
        await settleAnimations(app.page);
        await app.shot(`selected-${suffix}`);

        await app.page.getByRole("region", { name: "Balance settings" }).getByRole("button", { name: "Close block settings" }).click();
        await app.root.locator('[data-answer-call="c-inv"][data-answer-path="$.invoices"]').click();
        await expect(app.root.getByRole("cell", { name: "INV-1" })).toBeVisible();
        await app.root.locator('[data-block="table"]').scrollIntoViewIfNeeded();
        await settleAnimations(app.page);
        await app.shot(`table-${suffix}`);
      }
    });

    test(`pictures: no saved lookup and failed call (${suffix})`, async ({ app, api }) => {
      api.on("GET /local/subscribers/100234", {
        json: { id: "100234", name: "Demo Subscriber", joined: "2021-03-14", autoPay: true, account: { id: "A-77" } },
      });
      api.on("GET /local/accounts/A-77", { status: 500, json: { error: "Account service unavailable" } });
      api.on("GET /local/accounts/A-77/usage", { json: { usedGb: 12.5, limitGb: 50 } });
      api.on("GET /local/accounts/A-77/invoices", { json: { invoices: [] } });

      await app.page.setViewportSize(size);
      await app.open({ section: "tools", theme, collections, tools: [makeTool(false)], more: { "tool-open": "sub-360", "tools-mode": "build" } });
      await settleAnimations(app.page);
      await app.shot(`no-lookup-${suffix}`);

      const runBtn = app.root.getByRole("button", { name: /^(Look up|Run with sample)$/ }).first();
      await runBtn.click();
      const pageTab = app.root.getByRole("tab", { name: "Page" });
      if ((await pageTab.count()) > 0 && (await pageTab.isVisible())) await pageTab.click();
      await expect(app.root.getByText("500").first()).toBeVisible();
      await settleAnimations(app.page);
      await app.shot(`failed-call-${suffix}`);
    });
  }
}
