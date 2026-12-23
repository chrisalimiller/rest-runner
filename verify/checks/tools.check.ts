import type { Tool } from "../../src/lib/tools/types";
import { expect, test } from "../check";

const tool: Tool = {
  id: "person",
  name: "Find a person",
  description: "",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
  calls: [{ id: "c1", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
  blocks: [{ id: "b1", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, callId: "c1" }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

test("looks up a value and shows it in its block", async ({ app, api }) => {
  api.on("GET /local/people/42", { json: { name: "Grace Example" } });
  await app.open({ section: "tools", tools: [tool], more: { "tool-open": "person", "tools-mode": "use" } });
  await app.root.getByLabel("Person ID").fill("42");
  await app.root.getByRole("button", { name: /^Look up/ }).click();
  await expect(app.root.getByText("Grace Example").first()).toBeVisible();
  expect(api.calls).toEqual(["GET /local/people/42"]);
  await app.shot("answer");
});
