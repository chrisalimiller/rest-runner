import type { Locator } from "@playwright/test";
import type { Flow } from "../../src/lib/flows/types";
import { expect, request, saved, test } from "../check";

// Both fail on main and here: a request the server got is called not run or not sent after Stop.
const csv = (ids: string[]) => ({ name: "orders.csv", mimeType: "text/csv", buffer: Buffer.from(["id", ...ids].join("\n")) });
const text = async (part: Locator) => (await part.innerText()).replace(/\s+/g, " ");
const slow = { json: {}, delayMs: 4000 };

test("the row picker does not offer rows the server already got as not yet run", async ({ app, api }) => {
  api.on("POST /local/orders/1", { json: {} });
  for (const n of [2, 3, 4]) api.on(`POST /local/orders/${n}`, slow);
  await app.open({
    collections: [{ id: "c", name: "Orders", items: [saved(request("o", "{{baseUrl}}/orders/{{id}}", { name: "Create order", method: "POST", bodyMode: "json", body: "{}" }))] }],
    more: { "batch-options": { concurrency: 3, delayMs: 0, stopOnFailure: false, httpErrorsFail: true } },
  });
  await app.page.getByText("Create order", { exact: true }).click();
  await app.command("Run with CSV");
  const file = app.root.locator(".batch input[type=file]");
  await file.setInputFiles(csv(["1", "2", "3", "4", "5", "6"]));
  await app.root.getByRole("button", { name: "Run 6 requests" }).click();
  await expect.poll(() => api.calls.length).toBe(4);
  await expect(app.root.locator(".results-scroll tbody tr")).toHaveCount(1);
  await app.root.locator(".batch-send").click();
  await expect(app.root.getByRole("button", { name: "Open in run explorer" })).toBeVisible();
  for (const n of [2, 3, 4, 5, 6]) api.on(`POST /local/orders/${n}`, { json: {} });
  await file.setInputFiles(csv(["1", "2", "3", "4", "5", "6"]));
  const line = app.root.locator(".row-picker-tools").filter({ hasText: "Last run" });
  await expect(line).toBeVisible();
  await app.shot("picker-after-stop");
  const says = await text(line);
  await app.root.getByRole("button", { name: "Select rows not yet run" }).click();
  await app.root.locator(".batch-send").click();
  await expect(app.root.getByText("Finished").first()).toBeVisible();
  const twice = [...new Set(api.calls)].filter((c) => api.calls.filter((x) => x === c).length > 1);
  console.log(`PICKER ${test.info().project.name} says: ${says} | sent twice: ${twice.join(", ")}`);
  expect(twice).toEqual([]);
});

const flow: Flow = {
  id: "f", name: "Order", description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "post", type: "run-request", position: { x: 340, y: 160 }, requestId: "o", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
  ],
  edges: [{ id: "e", source: "start", sourceHandle: "next", target: "post" }],
};

test("a stopped flow does not say its request was not sent when the server got it", async ({ app, api }) => {
  api.on("POST /local/orders", slow);
  await app.open({
    section: "flows", flows: [flow], more: { "flow-open": "f" },
    collections: [{ id: "c", name: "Orders", items: [saved(request("o", "{{baseUrl}}/orders", { name: "Create order", method: "POST", bodyMode: "json", body: "{}" }))] }],
  });
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect.poll(() => api.calls.length).toBe(1);
  await app.root.getByRole("button", { name: /^Stop/ }).first().click();
  await expect(app.root.getByRole("button", { name: "Run", exact: true })).toBeVisible();
  await app.shot("flow-stopped");
  await app.root.getByRole("button", { name: /report/i }).first().click();
  await app.root.getByText("Create order").first().click();
  await app.shot("flow-report");
  const said = await app.root.getByText("The request was not sent.").count();
  console.log(`FLOW ${test.info().project.name} server got ${api.calls.length} | "The request was not sent." shown ${said} time(s)`);
  expect(said).toBe(0);
});
