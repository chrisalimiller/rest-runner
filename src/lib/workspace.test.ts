import { describe, expect, it } from "vitest";
import { savedSuite } from "./testing/savedTestHelper";
import { listRequests, newCollection, requestNode } from "./collections";
import { newRequest } from "./defaults";
import { environmentVars, newEnvironment, type Environment } from "./environments";
import sample from "../assets/sample-workspace.json";
import { toFlowsFile } from "./flows/flowFile";
import { newFlow, newNode } from "./flows/flows";
import type { FlowNode } from "./flows/types";
import { newBlock, newCall, newTool } from "./tools/tools";
import { toToolsFile } from "./tools/toolsFile";
import { toSuitesFile } from "./testing/suiteFile";
import { newSuite, newTestCase } from "./testing/suites";
import { IMPORTED_COLLECTION_NAME, describeWorkspaceImport, importWorkspace, importWorkspaceFile, toWorkspaceFile } from "./workspace";

describe("environmentVars", () => {
  it("uses enabled rows with a name", () => {
    const env = newEnvironment("Dev");
    env.vars = [
      { id: "1", key: " baseUrl ", value: "https://dev", enabled: true },
      { id: "2", key: "token", value: "t", enabled: false },
      { id: "3", key: "", value: "x", enabled: true },
    ];
    expect(environmentVars(env)).toEqual({ baseUrl: "https://dev" });
    expect(environmentVars(null)).toEqual({});
  });
});

describe("workspace export and import", () => {
  it("round-trips collections and merges by id", () => {
    const a = { ...newRequest(), name: "A" };
    const b = { ...newRequest(), name: "B" };
    const col = { ...newCollection("API"), items: [requestNode(a), requestNode(b)] };
    const other = newCollection("Other");
    const dev = newEnvironment("Dev");
    const text = toWorkspaceFile([col], [dev]);
    const result = importWorkspaceFile(text, [{ ...col, name: "old" }, other], []);
    expect(result.collections.map((c) => c.name)).toEqual(["API", "Other"]);
    expect(listRequests(result.collections).map((r) => r.request.name)).toEqual(["A", "B"]);
    expect(result.environments.map((e) => e.name)).toEqual(["Dev"]);
    expect([result.added, result.replaced]).toEqual([1, 1]);
  });

  it("imports version 1 files", () => {
    const a = { ...newRequest(), name: "A" };
    const b = { ...newRequest(), name: "B" };
    const col = { ...newCollection("Mine"), items: [requestNode({ ...a, name: "old A" })] };
    const text = JSON.stringify({ app: "rest-runner", version: 1, savedRequests: [a, b], environments: [] });
    const result = importWorkspaceFile(text, [col], []);
    expect(result.collections.map((c) => c.name)).toEqual(["Mine", IMPORTED_COLLECTION_NAME]);
    expect(listRequests(result.collections).map((r) => `${r.collectionName}:${r.request.name}`)).toEqual([
      "Mine:A",
      `${IMPORTED_COLLECTION_NAME}:B`,
    ]);
    expect([result.added, result.replaced]).toEqual([1, 1]);
  });

  it("rejects other files", () => {
    expect(() => importWorkspaceFile("not json", [], [])).toThrow(/not valid JSON/);
    expect(() => importWorkspaceFile('{"hello":1}', [], [])).toThrow(/not a REST Runner/);
  });

  it("skips malformed entries", () => {
    const text = JSON.stringify({ app: "rest-runner", version: 1, savedRequests: [{ id: 1 }, newRequest()], environments: [{ name: "x" }] });
    const r = importWorkspaceFile(text, [], []);
    expect(listRequests(r.collections)).toHaveLength(1);
    expect(r.environments).toHaveLength(0);
    const v2 = JSON.stringify({ app: "rest-runner", version: 2, collections: [{ id: "c", name: "C", items: [{ kind: "request", request: { id: 2 } }, { kind: "folder", id: "f", name: "F", items: [] }] }] });
    const r2 = importWorkspaceFile(v2, [], []);
    expect(r2.collections[0].items).toHaveLength(1);
  });
});

describe("secrets in a workspace file", () => {
  const withSecret = (): Environment => ({
    ...newEnvironment("Dev"),
    vars: [
      { id: "a", key: "baseUrl", value: "https://dev", enabled: true },
      { id: "b", key: "token", value: "s3cret", enabled: true, secret: true },
    ],
  });

  it("leaves secret values out by default but keeps the flag", () => {
    const text = toWorkspaceFile([], [withSecret()]);
    expect(text).not.toContain("s3cret");
    const vars = (JSON.parse(text) as { environments: Environment[] }).environments[0].vars;
    expect(vars[1]).toMatchObject({ key: "token", value: "", secret: true });
    expect(vars[0].value).toBe("https://dev");
  });

  it("includes them when asked", () => {
    expect(toWorkspaceFile([], [withSecret()], { includeSecrets: true })).toContain("s3cret");
  });

  it("importing a file without secrets keeps the values already here", () => {
    const mine = withSecret();
    const result = importWorkspaceFile(toWorkspaceFile([], [mine]), [], [mine]);
    expect(result.environments[0].vars[1].value).toBe("s3cret");
  });

  it("a teammate gets the empty secret to fill in", () => {
    const result = importWorkspaceFile(toWorkspaceFile([], [withSecret()]), [], []);
    expect(result.environments[0].vars[1]).toMatchObject({ value: "", secret: true });
  });

  it("older environments load with nothing secret", () => {
    const old = { app: "rest-runner", version: 2, collections: [], environments: [{ id: "e", name: "Dev", vars: [{ id: "1", key: "k", value: "v", enabled: true }] }] };
    const result = importWorkspaceFile(JSON.stringify(old), [], []);
    expect(result.environments[0].vars[0].secret).toBeUndefined();
  });
});

describe("combined workspace file", () => {
  const empty = { collections: [], environments: [], suites: [], flows: [], tools: [] };

  it("round-trips collections, environments, suites and flows", () => {
    const col = { ...newCollection("API"), items: [requestNode({ ...newRequest(), name: "A" })] };
    const suite = savedSuite({ ...newSuite("Checks"), cases: [newTestCase()] });
    const flow = { ...newFlow("Nightly") };
    const text = toWorkspaceFile([col], [newEnvironment("Dev")], { suites: [suite], flows: [flow] });
    expect(JSON.parse(text)).toMatchObject({ kind: "workspace", version: 4 });
    const r = importWorkspace(text, empty);
    expect(r.collections.map((c) => c.name)).toEqual(["API"]);
    expect(r.environments.map((e) => e.name)).toEqual(["Dev"]);
    expect(r.suites.map((s) => s.name)).toEqual(["Checks"]);
    expect(r.flows.map((f) => f.name)).toEqual(["Nightly"]);
    expect(r.counts).toMatchObject({ suites: [1, 0], flows: [1, 0], environments: [1, 0] });
    const again = importWorkspace(text, r);
    expect(again.counts).toMatchObject({ suites: [0, 1], flows: [0, 1], environments: [0, 1] });
    expect(again.flows).toHaveLength(1);
  });

  it("carries tools, restores them on import, replaces by id, and leaves old files without tools alone", () => {
    const req = { ...newRequest(), id: "r1", name: "A" };
    const col = { ...newCollection("API"), items: [requestNode(req)] };
    const tool = { ...newTool("Lookup"), calls: [newCall("r1", "A")] };
    const text = toWorkspaceFile([col], [], { tools: [tool] });
    expect(JSON.parse(text).tools).toHaveLength(1);
    const r = importWorkspace(text, empty);
    expect(r.tools.map((t) => t.name)).toEqual(["Lookup"]);
    expect(r.counts.tools).toEqual([1, 0]);
    expect(describeWorkspaceImport("a.json", r.counts)).toContain("tools: 1 added");
    const again = importWorkspace(text, r);
    expect(again.counts.tools).toEqual([0, 1]);
    expect(again.tools).toHaveLength(1);
    // A workspace without tools keeps the tools already here.
    const old = importWorkspace(toWorkspaceFile([col], []), r);
    expect(old.tools).toHaveLength(1);
    // Malformed tools are cleaned, not trusted.
    const bad = importWorkspace(JSON.stringify({ app: "rest-runner", kind: "workspace", collections: [], tools: [{ id: "x", calls: 3 }, 7] }), empty);
    expect(bad.tools[0]).toMatchObject({ id: "x", calls: [], blocks: [] });
  });

  it("imports a tools file through the workspace importer, with its saved requests", () => {
    const req = { ...newRequest(), id: "r1", name: "A" };
    const col = { ...newCollection("API"), items: [requestNode(req)] };
    const text = toToolsFile([{ ...newTool("Lookup"), calls: [newCall("r1", "A")] }], [col]);
    const r = importWorkspace(text, empty);
    expect(r.tools).toHaveLength(1);
    expect(r.counts.requests).toEqual([1, 0]);
    expect(r.collections[0].name).toBe("API");
  });

  it("marks tools that need a newer tools format, and refuses a mark this app does not know", () => {
    const call = { ...newCall("r1", "A"), id: "c1", lists: [{ id: "L", name: "Items", path: "$.items", labelPath: "", choose: { kind: "none" as const } }] };
    const field = { path: "$", label: "Items", format: "text" as const, list: { listId: "L", item: { kind: "rows" as const, columns: [{ path: "$.n", label: "N", format: "text" as const }] } } };
    const rows = { ...newTool("T"), calls: [call], blocks: [newBlock("fields", 0, { id: "b", callId: "c1", fields: [field] })] };
    expect(JSON.parse(toWorkspaceFile([], [], { tools: [rows] })).toolsVersion).toBe(3);
    expect(JSON.parse(toWorkspaceFile([], [], { tools: [newTool("Plain")] }))).not.toHaveProperty("toolsVersion");
    const back = importWorkspace(toWorkspaceFile([], [], { tools: [rows] }), empty);
    expect(back.tools[0].blocks[0].fields[0].list?.item?.kind).toBe("rows");
    const future = JSON.stringify({ app: "rest-runner", kind: "workspace", version: 4, toolsVersion: 8, collections: [], tools: [rows] });
    expect(() => importWorkspace(future, empty)).toThrow(/newer REST Runner/);
    const futureTools = JSON.stringify({ app: "rest-runner", kind: "tools", version: 8, tools: [rows], requests: [] });
    expect(() => importWorkspace(futureTools, empty)).toThrow(/newer REST Runner/);
  });

  it("still imports version 2 files, and suites and flows files", () => {
    const col = { ...newCollection("Old"), items: [requestNode(newRequest())] };
    const v2 = JSON.stringify({ app: "rest-runner", version: 2, collections: [col], environments: [] });
    expect(importWorkspace(v2, empty).collections.map((c) => c.name)).toEqual(["Old"]);
    const suite = newSuite("S");
    const suites = importWorkspace(toSuitesFile([suite], []), empty);
    expect(suites.suites.map((s) => s.name)).toEqual(["S"]);
    const flows = importWorkspace(toFlowsFile([newFlow("F")], [], []), empty);
    expect(flows.flows.map((f) => f.name)).toEqual(["F"]);
    expect(() => importWorkspace('{"x":1}', empty)).toThrow(/not a REST Runner/);
    expect(() => importWorkspace('{"app":"rest-runner","version":3}', empty)).toThrow(/nothing|no collections/);
  });

  it("describes what changed", () => {
    expect(describeWorkspaceImport("a.json", { collections: [1, 0], environments: [0, 0], suites: [0, 2], flows: [0, 0], tools: [0, 0], requests: [0, 0] })).toBe(
      "Imported a.json: collections: 1 added; suites: 2 updated.",
    );
    expect(describeWorkspaceImport("a.json", { collections: [0, 0], environments: [0, 0], suites: [0, 0], flows: [0, 0], tools: [0, 0], requests: [0, 0] })).toBe("Imported a.json: nothing new.");
  });

  it("ships a sample workspace that imports cleanly and keeps its flow wired", () => {
    const r = importWorkspace(JSON.stringify(sample), empty);
    expect(listRequests(r.collections)).toHaveLength(3);
    expect(r.suites[0].cases).toHaveLength(2);
    expect(r.suites[0].data?.text).toContain("Ada");
    expect(r.flows[0].nodes).toHaveLength(3);
    expect(r.flows[0].edges).toHaveLength(2);
    expect(r.environments[0].vars.find((v) => v.key === "baseUrl")?.value).toMatch(/^https:\/\//);
    expect(JSON.stringify(sample)).not.toMatch(/naap|secret/i);
  });
});

describe("workspace files with kept and set values", () => {
  it("are version 8, so an app that would drop them refuses the file", () => {
    const flow = newFlow("Values");
    const step = { ...newNode("run-request"), keeps: [{ id: "k", name: "city", path: "$.city" }] } as FlowNode;
    const file = (nodes: FlowNode[]) => JSON.parse(toWorkspaceFile([], [], { flows: [{ ...flow, nodes }] })) as { version: number };
    expect(file([step]).version).toBe(8);
    expect(file([{ ...newNode("run-request"), takes: [{ name: "a", value: "b" }] } as FlowNode]).version).toBe(8);
    expect(file([newNode("run-request")]).version).toBe(4);
  });
});
