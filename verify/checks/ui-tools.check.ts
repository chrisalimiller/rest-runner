import type { Tool } from "../../src/lib/tools/types";
import { expect, test } from "../check";

const tool: Tool = {
  id: "person",
  name: "Find a person",
  description: "",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
  calls: [{ id: "person-call", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
  blocks: [
    { id: "person-card", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, callId: "person-call" },
    { id: "raw-card", type: "json", title: "Person response", row: 0, callId: "person-call" },
    { id: "empty-card", type: "fields", title: "Unconnected", fields: [], row: 0 },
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
    await expect(run).toHaveClass(/guarded/);
    await expect(run).toHaveText("Run with sample on Production");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(api.calls).toEqual([]);
    await run.click();
    await app.shot(theme === "light" ? "U02-confirm" : "U02-confirm-dark");
    await dialog.getByRole("button", { name: "Run with sample on Production" }).click();
    await expect.poll(() => api.calls).toEqual(["GET /production/people/7"]);
  });
}
