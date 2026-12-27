import type { Flow } from "../../src/lib/flows/types";
import { environments, expect, request, saved, test } from "../check";

test("the usage row describes a step value without exposing its literal in text or in a tooltip", async ({ app }) => {
  const literal = "synthetic-case-value-42";
  const flow: Flow = {
    id: "flow", name: "Uses a step value", description: "",
    nodes: [
      { id: "start", type: "start", position: { x: 80, y: 160 } },
      { id: "step", type: "run-request", position: { x: 340, y: 160 }, requestId: "source", retry: { times: 0, delayMs: 0 }, takes: [{ name: "token", value: literal }] },
    ],
    edges: [{ id: "wire", source: "start", sourceHandle: "next", target: "step" }],
  };
  const withSecret = environments.map((e) => ({ ...e, vars: [...e.vars, { id: `${e.id}-test`, key: "token", value: literal, enabled: true, secret: true }] }));
  await app.open({
    collections: [{ id: "requests", name: "Requests", items: [saved(request("source", "{{baseUrl}}/source", { name: "Source request" }))] }],
    environments: withSecret,
    flows: [flow],
    more: { expanded: ["requests"] },
  });
  await app.openItem("Source request");
  const row = app.root.getByRole("region", { name: "Where this request is used" }).getByRole("listitem");
  await expect(row).toContainText("Takes {{token}}");
  expect(await row.innerText()).not.toContain(literal);
  for (const title of await row.locator("[title]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("title")))) {
    expect(title).not.toContain(literal);
  }
});
