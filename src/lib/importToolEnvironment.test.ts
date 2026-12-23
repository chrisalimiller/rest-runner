import { expect, it } from "vitest";
import { computeImport, defaultChoice, defaultToolSetup, scanText } from "./importFlow";
import { toToolsFile } from "./tools/toolsFile";
import type { Environment } from "./environments";
import type { Tool } from "./tools/types";
import type { Workspace } from "./workspace";

it("keeps the lock when a tool with needs arrives with its environment", () => {
  const prod: Environment = {
    id: "env-prod",
    name: "Production",
    color: "red",
    isProduction: true,
    vars: [{ id: "v1", key: "baseUrl", value: "https://api.example.com", enabled: true }],
  };
  const col = {
    id: "col-1",
    name: "Demo",
    items: [
      {
        kind: "request" as const,
        id: "req-1",
        request: {
          id: "req-1",
          name: "Get",
          method: "GET" as const,
          url: "{{baseUrl}}/status",
          params: [],
          headers: [],
          bodyMode: "none" as const,
          body: "",
          formBody: [],
          auth: { type: "none" as const },
        },
        examples: [],
      },
    ],
  };
  const tool: Tool = {
    id: "t-locked",
    name: "Prod Status",
    description: "",
    inputs: [],
    calls: [{ id: "c1", name: "Get", requestId: "req-1", mappings: {}, write: false }],
    blocks: [],
    settings: { environment: { kind: "locked", environmentId: "env-prod" }, runOnOpen: false, keepHistory: true },
  };

  const toolsJson = toToolsFile([tool], [col], { environments: [prod] });
  const envJson = JSON.stringify({ app: "rest-runner", version: 2, environments: [prod] });

  const emptyWorkspace: Workspace = { collections: [], environments: [], suites: [], flows: [], tools: [] };
  const envScan = scanText("prod.json", envJson, "1:prod.json");
  const toolScan = scanText("tool.json", toolsJson, "2:tool.json");
  const choices = [...envScan.items, ...toolScan.items].map((item) => ({
    ...defaultChoice(item),
    setup: defaultToolSetup(item, emptyWorkspace.environments, null),
  }));

  for (const order of [choices, [...choices].reverse()]) {
    const outcome = computeImport(emptyWorkspace, order);
    const importedTool = outcome.workspace.tools.find((t) => t.id === "t-locked")!;
    expect(outcome.workspace.environments.map((e) => e.name)).toEqual(["Production"]);
    expect(importedTool.settings.environment).toEqual({ kind: "locked", environmentId: "env-prod" });
  }
});

it("says when a tool in a workspace file loses the lock it had", () => {
  const environments = [{ id: "env-prod", name: "Production", vars: [] }];
  const tool: Tool = { id: "t", name: "Status", description: "", inputs: [], calls: [], blocks: [], settings: { environment: { kind: "locked", environmentId: "env-prod" }, runOnOpen: false, keepHistory: true } };
  const text = JSON.stringify({ app: "rest-runner", version: 2, environments, tools: [tool] });
  const here: Workspace = { collections: [], environments: [{ id: "live", name: "Live", vars: [] }], suites: [], flows: [], tools: [] };
  const choices = scanText("w.json", text, "1").items.map(defaultChoice);
  const kept = computeImport(here, choices);
  expect([...kept.unlocked, ...kept.warnings]).toEqual([]);

  const without = computeImport(here, choices.map((c) => (c.item.kind === "environment" ? { ...c, checked: false } : c)));
  expect(without.workspace.tools[0].settings.environment).toEqual({ kind: "follow" });
  expect([...without.unlocked]).toEqual([choices.find((c) => c.item.kind === "tool")!.item.key]);
  expect(without.warnings.join()).toMatch(/"Status" was locked to an environment that is not here, so it follows the app environment/);
});
