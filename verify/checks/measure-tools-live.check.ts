// A 1 MB JSON answer in the live editing Answers panel opens in under 300 ms, with folding and filtering.
import type { Collection } from "../../src/lib/collections";
import type { Tool } from "../../src/lib/tools/types";
import { expect, test } from "../measure";
import { environments, request, saved } from "../data";

const collections: Collection[] = [
  {
    id: "big",
    name: "Big",
    items: [saved(request("req-big", "{{baseUrl}}/big", { name: "Big payload" }))],
  },
];

const bigTool: Tool = {
  id: "big-tool",
  name: "Big payload tool",
  description: "",
  inputs: [],
  calls: [{ id: "c-big", name: "Big payload", requestId: "req-big", mappings: {}, write: false }],
  blocks: [{ id: "b-meta", type: "fields", title: "Summary", callId: "c-big", fields: [{ path: "$.meta.region", label: "Region", format: "text" }], row: 0, span: 6 }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

const bigItems = Array.from({ length: 4200 }, (_, i) => ({
  id: `sub-${i}`,
  name: `Subscriber ${i}`,
  region: i === 2500 ? "Target Highland" : "UK North",
  balance: i * 1.5,
  notes: "padding-text-for-one-megabyte-json-response-".repeat(4),
}));
const bigBody = { meta: { total: 4200, region: "EU West" }, items: bigItems };

// Masking is the slow part. Every third secret is a short one.
const secrets = Array.from({ length: 21 }, (_, i) => ({ id: `s${i}`, key: `secret${i}`, value: i % 3 ? `synthetic-secret-value-${i}` : `sec${i}`, enabled: true, secret: true }));
const local = { ...environments[0], vars: [...environments[0].vars, ...secrets] };

test("a 1 MB answer opens in Edit in under 300 ms, and folds and filters cleanly", async ({ app, api, measure }) => {
  test.setTimeout(90_000);
  expect(JSON.stringify(bigBody).length).toBeGreaterThan(1_000_000);
  api.on("GET /local/big", { json: bigBody });

  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", theme: "light", collections, environments: [local], tools: [bigTool], more: { "tool-open": "big-tool", "tools-mode": "use" } });
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByText("EU West")).toBeVisible();

  await measure("open Edit with a 1 MB answer", {
    reset: async () => {
      const done = app.root.getByRole("button", { name: "Save and finish", exact: true });
      if (await done.isVisible()) await done.click();
      await expect(app.root.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    },
    run: () => app.root.getByRole("button", { name: "Edit", exact: true }).click(),
    done: () => document.querySelector('[data-answer-path="$.items"]') !== null,
    count: ".answers-field-li",
    limits: { ms: 300, longTaskMs: 250, elements: 100 },
  });

  // Expand the 4,200-item list -> windowed to 50 items, still fast.
  await app.root.getByRole("button", { name: "Expand items", exact: true }).click();
  await expect(app.root.getByRole("button", { name: /Show 50 more/ })).toBeVisible();

  // Filter finds a nested field inside the 1 MB answer.
  await app.root.getByLabel("Filter answer fields", { exact: true }).fill("region");
  await expect(app.root.locator('[data-answer-path="$.meta.region"]')).toBeVisible();

  // The match sits half way down the list, and the whole answer is searched.
  const filter = app.root.getByLabel("Filter answer fields", { exact: true });
  await measure("type in the filter of a 1 MB answer", {
    reset: async () => {
      await filter.fill("");
      await expect(app.root.locator('[data-answer-path="$.items"]')).toBeVisible();
    },
    run: () => filter.fill("Target Highland"),
    done: () => document.querySelector('[data-answer-path="$.items[2500].region"]') !== null,
    count: ".answers-field-li",
    limits: { ms: 50, longTaskMs: 50, elements: 100 },
  });
});
