// What the live store must not make worse: secrets in files and storage, Undo of an import, and what a flow runs.
import fs from "node:fs";
import type { TestInfo } from "@playwright/test";
import type { Environment } from "../../src/lib/environments";
import type { Flow } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { environments, expect, test, type App } from "../check";

const OLD = "made-up-old-token-7f3a";
const NEW = "made-up-new-token-91bc";

const withToken: Environment[] = environments.map((e) => ({ ...e, vars: [...e.vars, { id: `${e.id}-token`, key: "token", value: e.id === "local" ? OLD : "", enabled: true, secret: true }] }));
const flowOf = (node: object): Flow => ({
  id: "greet",
  name: "Greet people",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "step", position: { x: 340, y: 160 }, retry: { times: 0, delayMs: 0 }, ...node } as unknown as Flow["nodes"][number],
  ],
  edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "step" }],
});
const lookup: Tool = {
  id: "person",
  name: "Find people",
  description: "",
  inputs: [],
  calls: [{ id: "c1", name: "People", requestId: "list-people", mappings: {}, write: false }],
  blocks: [{ id: "b1", type: "fields", title: "People", fields: [{ path: "$.token", label: "Token", format: "text" }], row: 0, callId: "c1" }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
};

/** Gives the secret another value in the Variables panel, as after a token ran out. */
async function changeToken(app: App) {
  await app.command("Toggle Variables panel");
  const panel = app.page.getByLabel("Variables", { exact: true });
  await panel.getByRole("button", { name: "All", exact: true }).click();
  await panel.getByRole("button", { name: /^Edit token/ }).click();
  const value = panel.getByLabel(/^Value of token/);
  await value.fill(NEW);
  await value.press("Enter");
  await expect.poll(async () => JSON.stringify(await app.stored("environments"))).toContain(NEW);
  await app.command("Toggle Variables panel");
}

async function exported(app: App, info: TestInfo, menu: string, item: string) {
  await app.root.getByRole("button", { name: menu }).click();
  const download = app.page.waitForEvent("download");
  await app.page.getByRole("menuitem", { name: item }).click();
  const to = info.outputPath("export.json");
  await (await download).saveAs(to);
  return fs.readFileSync(to, "utf8");
}

test("a token that was replaced since stays out of flow and tool files", async ({ app, api }, info) => {
  api.on("GET /local/people", { json: { token: OLD, people: [] } });
  await app.open({ environments: withToken, flows: [flowOf({ type: "run-request", requestId: "list-people", httpErrorsFail: true })], tools: [lookup], more: { expanded: ["people"], "flow-open": "greet", "tool-open": "person" } });
  await app.root.getByRole("treeitem", { name: /List people/ }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.getByText("200").first()).toBeVisible();
  await app.root.getByRole("treeitem", { name: /List people/ }).hover();
  await app.root.getByRole("button", { name: "Actions for List people" }).click();
  await app.page.getByRole("menuitem", { name: "Add example" }).click();
  await app.page.getByRole("button", { name: "Save example" }).click();
  await expect.poll(async () => JSON.stringify(await app.stored("collections"))).toContain("••••••");
  expect(JSON.stringify(await app.stored("collections"))).not.toContain(OLD);

  await changeToken(app);
  await app.section("Flows");
  const flows = await exported(app, info, "Flow actions", "Export");
  expect(flows).toContain("Example 1");
  expect.soft(flows, "the flow file").not.toContain(OLD);
  await app.section("Tools");
  const tools = await exported(app, info, "Tool actions", "Export tool");
  expect(tools).toContain("Example 1");
  expect.soft(tools, "the tool file").not.toContain(OLD);
});
