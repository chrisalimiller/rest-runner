// Checks for the one-environment review (task_79cd29b1c5ca): what files do to a tool's lock. These pass at the reviewed head.
import { describe, expect, it } from "vitest";
import { newEnvironment, type Environment } from "../environments";
import { computeImport, defaultChoice, defaultToolSetup, NO_SETUP, scanText } from "../importFlow";
import { importWorkspace, toWorkspaceFile, type Workspace } from "../workspace";
import { newTool } from "./tools";
import { importToolsFile, toToolsFile } from "./toolsFile";
import type { Tool, ToolSettings } from "./types";

const env = (id: string): Environment => ({ ...newEnvironment(id), id });
const staging = env("Staging");
const production = env("Production");
const withSettings = (id: string, settings: object): Tool => ({ ...newTool(id), id, settings: { runOnOpen: false, keepHistory: true, ...settings } as ToolSettings });
const locked = (id: string, environmentId: string | null) => withSettings(id, { environment: { kind: "locked", environmentId } });
const tools = [locked("here", "Staging"), locked("missing", "Gone"), locked("none", null), withSettings("follows", { environment: { kind: "follow" } })];
const old = [withSettings("here", { environmentId: "Staging" }), withSettings("missing", { environmentId: "Gone" }), withSettings("none", { environmentId: null })];
const here = (w: Partial<Workspace> = {}): Workspace => ({ collections: [], environments: [staging, production], suites: [], flows: [], tools: [], ...w });
const locks = (list: readonly Tool[]) => Object.fromEntries(list.map((t) => [t.id, t.settings.environment.kind === "follow" ? "follow" : t.settings.environment.environmentId]));
const file = (list: readonly Tool[], environments: Environment[] = []) => toWorkspaceFile([], environments, { tools: [...list] });
const kept = { here: "Staging", missing: "follow", none: null, follows: "follow" };
// In a file from before locks, a tool with no environment follows the app here.
const keptOld = { here: "Staging", missing: "follow", none: "follow" };

describe("tools in files", () => {
  it("a new workspace file", () => expect(locks(importWorkspace(file(tools), here()).tools)).toEqual(kept));
  it("an old workspace file", () => expect(locks(importWorkspace(file(old), here()).tools)).toEqual(keptOld));
  it("a workspace file that brings the environment along", () => expect(locks(importWorkspace(file([locked("missing", "Gone")], [env("Gone")]), here()).tools)).toEqual({ missing: "Gone" }));
  it("a new and an old tools file", () => {
    const none = { tools: [], collections: [], environments: [staging, production] };
    expect(locks(importToolsFile(toToolsFile(tools, [], { environments: [staging] }), none as never).tools)).toEqual(kept);
    expect(locks(importToolsFile(toToolsFile(old, [], { environments: [staging] }), none as never).tools)).toEqual(keptOld);
  });
  it.each([["none chosen", NO_SETUP], ["the default", null]])("the import dialog on a workspace file, %s", (_, setup) => {
    const run = (text: string) => computeImport(here(), scanText("w.json", text, "1").items.map((item) => ({ ...defaultChoice(item), setup: setup ?? defaultToolSetup(item, [staging, production], "Production") }))).workspace.tools;
    expect(locks(run(file(tools)))).toEqual(kept);
    expect(locks(run(file(old)))).toEqual(keptOld);
  });
});
