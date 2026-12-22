import { beforeEach, describe, expect, it } from "vitest";
import { newEnvironment, type Environment } from "../environments";
import { computeImport, defaultChoice, scanText, type ImportChoice } from "../importFlow";
import { importWorkspace, toWorkspaceFile, type Workspace } from "../workspace";
import { cleanTools, loadTools, newTool, TOOLS_KEY } from "./tools";
import { importToolsFile, toToolsFile } from "./toolsFile";
import type { Tool, ToolEnvironment } from "./types";

const staging: Environment = { ...newEnvironment("Staging"), id: "env-staging" };
const locked = (environmentId: string | null): ToolEnvironment => ({ kind: "locked", environmentId });
const follow: ToolEnvironment = { kind: "follow" };
const tool = (id: string, environment: ToolEnvironment): Tool => ({ ...newTool(id), id, settings: { environment, runOnOpen: false, keepHistory: true } });
const stored = (id: string, settings: object) => ({ id, name: id, settings });
const empty: Workspace = { collections: [], environments: [], suites: [], flows: [], tools: [] };
const environments = (tools: Tool[]) => tools.map((t) => t.settings.environment);

describe("tools stored before the lock", () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    globalThis.localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as Storage;
  });

  it("are locked to the environment they had, none included, even one that is gone", () => {
    localStorage.setItem(TOOLS_KEY, JSON.stringify([stored("a", { environmentId: "env-staging" }), stored("b", { environmentId: null }), stored("c", { environmentId: "deleted" }), stored("d", {})]));
    expect(environments(loadTools())).toEqual([locked("env-staging"), locked(null), locked("deleted"), locked(null)]);
  });

  it("keep the new field once they have it", () => {
    const list = [tool("a", follow), tool("b", locked("env-staging")), tool("c", locked(null))];
    expect(environments(cleanTools(JSON.parse(JSON.stringify(list))))).toEqual([follow, locked("env-staging"), locked(null)]);
  });

  it("new tools follow the app", () => {
    expect(newTool().settings.environment).toEqual(follow);
  });
});

describe("imported tools", () => {
  const file = (tools: unknown[]) => JSON.stringify({ app: "rest-runner", kind: "tools", version: 1, tools, requests: [] });
  const incoming = [tool("known", locked("env-staging")), tool("unknown", locked("elsewhere")), tool("none", locked(null)), tool("follows", follow), stored("oldKnown", { environmentId: "env-staging" }), stored("oldUnknown", { environmentId: "elsewhere" }), stored("oldNone", { environmentId: null })];
  const expected = [locked("env-staging"), follow, locked(null), follow, locked("env-staging"), follow, follow];

  it("tools file import never leaves a lock on an environment that is not here, also when replacing", () => {
    const current = { tools: [tool("unknown", locked("env-staging"))], collections: [], environments: [staging] };
    const result = importToolsFile(file(incoming), current);
    const byId = new Map(result.tools.map((t) => [t.id, t.settings.environment]));
    expect(incoming.map((t) => byId.get(t.id))).toEqual(expected);
  });

  it("workspace import applies the same rule, counting the environments the file brings", () => {
    const text = JSON.stringify({ app: "rest-runner", version: 1, environments: [{ ...staging, id: "env-file", name: "From file" }], tools: [tool("a", locked("env-file")), tool("b", locked("elsewhere"))] });
    expect(environments(importWorkspace(text, { ...empty, environments: [staging] }).tools)).toEqual([locked("env-file"), follow]);
  });

  it("an exported file keeps the lock", () => {
    const list = [tool("a", locked("env-staging")), tool("b", locked(null)), tool("c", follow)];
    const here = { ...empty, environments: [staging] };
    expect(environments(importToolsFile(toToolsFile(list, []), here).tools)).toEqual(environments(list));
    expect(environments(importWorkspace(toWorkspaceFile([], [staging], { tools: list }), here).tools)).toEqual(environments(list));
  });

  const dialog = (text: string, current: Workspace, change: (c: ImportChoice) => ImportChoice = (c) => c) =>
    computeImport(current, scanText("f.json", text, "1").items.map((item) => change(defaultChoice(item)))).workspace;

  it("the import dialog keeps a lock that exists here and drops one that does not", () => {
    expect(environments(dialog(file(incoming), { ...empty, environments: [staging] }).tools)).toEqual(expected);
  });

  it("the import dialog locks a tool to the environment chosen for its variables", () => {
    const text = JSON.stringify({ app: "rest-runner", kind: "tools", version: 6, tools: [tool("a", follow)], requests: [], needs: { variables: [{ name: "token", secret: true, usedBy: [] }] } });
    const out = dialog(text, { ...empty, environments: [staging] }, (c) => ({ ...c, setup: { target: { kind: "existing", envId: staging.id }, values: {} } }));
    expect(environments(out.tools)).toEqual([locked(staging.id)]);
  });

  it("a lock follows its environment when the dialog merges or renames it", () => {
    const fromFile = { ...staging, id: "env-file" };
    const text = JSON.stringify({ app: "rest-runner", version: 1, environments: [fromFile], tools: [tool("a", locked("env-file"))] });
    const here = { ...empty, environments: [staging] };
    const merged = dialog(text, here, (c) => (c.item.kind === "environment" ? { ...c, resolution: "merge" } : c));
    expect(environments(merged.tools)).toEqual([locked(staging.id)]);
    const skipped = dialog(text, here, (c) => (c.item.kind === "environment" ? { ...c, checked: false } : c));
    expect(environments(skipped.tools)).toEqual([follow]);
  });
});
