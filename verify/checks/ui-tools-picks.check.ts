// Picking a row in Tools, on production. Every case also passes on main (--base da99151), apart from the question before a sample run.
import type { Tool, ToolBlock, ToolCall } from "../../src/lib/tools/types";
import { expect, test } from "../check";
import type { Seed } from "../data";

const list: ToolCall = { id: "list-call", name: "List", requestId: "list-people", mappings: {}, write: false, lists: [{ id: "people", name: "People", path: "$.people", labelPath: "$.name", choose: { kind: "ask" } }] };
const card: ToolBlock = { id: "detail-card", type: "fields", title: "Details", fields: [{ path: "$.role", label: "Role", format: "text" }], row: 0, span: 6, callId: "detail-call" };
const settings: Tool["settings"] = { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false };
const byList: Tool = {
  id: "by-list",
  name: "Pick a person",
  description: "",
  inputs: [],
  calls: [list, { id: "detail-call", name: "Detail", requestId: "get-person", mappings: { id: { call: { callId: "list-call", path: "$.id", list: { listId: "people" } } } }, write: false }],
  blocks: [{ id: "people-table", type: "table", title: "People", callId: "list-call", listId: "people", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 6 }, card],
  settings,
};
/** The older kind: the call itself asks for a row. */
const byRow: Tool = {
  ...byList,
  id: "by-row",
  calls: [{ id: "list-call", name: "List", requestId: "list-people", mappings: {}, write: false, pickRow: { listPath: "$.people", labelPath: "$.name" } }, { id: "detail-call", name: "Detail", requestId: "get-person", mappings: { id: { call: { callId: "list-call", path: "$.id" } } }, write: false }],
  blocks: [{ id: "people-table", type: "table", title: "People", callId: "list-call", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 6 }, card],
};
const seed = (tool: Tool, mode: "use" | "build", environment: "local" | "production"): Seed => ({ section: "tools", theme: "light", environment, tools: [tool], more: { "tool-open": tool.id, "tools-mode": mode } });
const answers = (api: { on(call: string, reply: { json: unknown }): void }) => {
  for (const env of ["local", "production"]) {
    api.on(`GET /${env}/people`, { json: { people: [{ id: "1", name: "Ada" }, { id: "2", name: "Grace" }] } });
    api.on(`GET /${env}/people/1`, { json: { role: `Engineer on ${env}` } });
    api.on(`GET /${env}/people/2`, { json: { role: `Admiral on ${env}` } });
  }
};

for (const [kind, tool] of [["a list item", byList], ["a row", byRow]] as const) {
  test(`Build: picking ${kind} finishes a run on production, and another pick sends nothing`, async ({ app, api }) => {
    answers(api);
    await app.page.setViewportSize({ width: 1280, height: 850 });
    await app.open(seed(tool, "build", "production"));
    await app.root.getByRole("button", { name: /^Run with sample/ }).click();
    const question = app.page.getByRole("dialog", { name: /on Production\?$/ });
    const rows = app.root.getByRole("radio", { name: /Ada|Grace/ });
    await expect.poll(async () => (await question.isVisible()) || (await rows.count()) > 0).toBe(true);
    if (await question.isVisible()) await question.getByRole("button", { name: "Run with sample on Production" }).click();
    await expect(app.root.getByText("Pick a row. The calls that need it are waiting.")).toBeVisible();
    expect(api.calls).toEqual(["GET /production/people"]);
    await rows.filter({ hasText: "Ada" }).click();
    await expect(app.root.getByText("Engineer on production")).toBeVisible();
    expect(api.calls).toEqual(["GET /production/people", "GET /production/people/1"]);
    await expect(question).toHaveCount(0);
    // The run is over. Build does not run the reading calls again for another row.
    await expect(rows.filter({ hasText: "Grace" })).toHaveAttribute("aria-disabled", "true");
    await rows.filter({ hasText: "Grace" }).dispatchEvent("click");
    await app.page.waitForTimeout(400);
    expect(api.calls).toEqual(["GET /production/people", "GET /production/people/1"]);
  });

  test(`Build: picking ${kind} stays on the environment the run started on`, async ({ app, api }) => {
    answers(api);
    await app.page.setViewportSize({ width: 1280, height: 850 });
    await app.open(seed(tool, "build", "local"));
    await app.root.getByRole("button", { name: /^Run with sample/ }).click();
    await expect(app.root.getByText("Pick a row. The calls that need it are waiting.")).toBeVisible();
    await app.command("Environment: Production");
    await app.root.getByRole("radio", { name: /Ada/ }).click();
    await expect(app.root.getByText("Engineer on local")).toBeVisible();
    expect(api.calls).toEqual(["GET /local/people", "GET /local/people/1"]);
  });

  test(`Use: another pick of ${kind} on production sends the reading call without a question`, async ({ app, api }) => {
    answers(api);
    await app.page.setViewportSize({ width: 1280, height: 850 });
    await app.open(seed(tool, "use", "production"));
    await app.root.getByRole("button", { name: /^Look up/ }).click();
    await app.root.getByRole("radio", { name: /Ada/ }).click();
    await expect(app.root.getByText("Engineer on production")).toBeVisible();
    await app.root.getByRole("radio", { name: /Grace/ }).click();
    await expect(app.root.getByText("Admiral on production")).toBeVisible();
    await expect(app.page.getByRole("dialog")).toHaveCount(0);
    expect(api.calls).toEqual(["GET /production/people", "GET /production/people/1", "GET /production/people/2"]);
  });
}

test("Use: Retry on a call and on an item on production send without a question", async ({ app, api }) => {
  api.on("GET /production/people", { json: { people: [{ id: "1", name: "Ada" }, { id: "2", name: "Grace" }] } });
  api.on("GET /production/people/1", { status: 500, json: { error: "down" } });
  api.on("GET /production/people/2", { json: { role: "Admiral" } });
  api.on("GET /production/people/3", { status: 500, json: { error: "down" } });
  const each: Tool = {
    ...byList,
    id: "each",
    calls: [
      { ...list, lists: [{ ...list.lists![0], choose: { kind: "none" } }] },
      { id: "detail-call", name: "Detail", requestId: "get-person", mappings: { id: { call: { callId: "list-call", path: "$.id", list: { listId: "people", item: { kind: "each" } } } } }, write: false },
      { id: "one-call", name: "One", requestId: "get-person", mappings: { id: { fixed: "3" } }, write: false },
    ],
    blocks: [card, { ...card, id: "one-card", title: "One person", callId: "one-call" }],
  };
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open(seed(each, "use", "production"));
  await app.root.getByRole("button", { name: /^Look up/ }).click();
  await expect.poll(() => api.calls.length).toBe(4);
  const sent = [...api.calls];
  await app.root.locator(".tool-each").getByRole("button", { name: "Retry", exact: true }).click();
  await expect.poll(() => api.calls).toEqual([...sent, "GET /production/people/1"]);
  await app.root.locator(".tool-problem-actions").getByRole("button", { name: "Retry", exact: true }).click();
  await expect.poll(() => api.calls).toEqual([...sent, "GET /production/people/1", "GET /production/people/3"]);
  await expect(app.page.getByRole("dialog")).toHaveCount(0);
});
