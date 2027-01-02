import { describe, expect, it } from "vitest";
import { newCollection, newFolder, requestNode, type Collection, type RequestNode } from "../collections";
import { newRequest } from "../defaults";
import { newEnvironment, type Environment } from "../environments";
import { computeImport, defaultChoice, defaultToolSetup, NO_SETUP, scanText } from "../importFlow";
import { importWorkspace, toWorkspaceFile, type Workspace } from "../workspace";
import { setCallWrite } from "./builder";
import { assertToolsVersionReadable, describeToolsImport, importToolsFile, requestsUsedBy, toolsFileVersionNeeded, toolsVersionNeeded, toToolsFile } from "./toolsFile";
import { newBlock, newCall, newTool } from "./tools";
import type { BlockField, Tool, ToolSettings, Transform } from "./types";

function setup() {
  const req = { ...newRequest(), id: "req-1", name: "Subscriber" };
  const other = { ...newRequest(), id: "req-2", name: "Unused" };
  const c = newCollection("API");
  const folder = newFolder("Lookups");
  folder.items = [requestNode(req), requestNode(other)];
  c.items = [folder];
  const tool = { ...newTool("Subscriber 360"), calls: [newCall("req-1", "Subscriber"), newCall("req-1", "Subscriber again"), newCall("gone", "Missing")] };
  return { collections: [c], tool, req };
}

describe("tools file", () => {
  it("carries only the saved requests the tools call, once each, with where they sat", () => {
    const { collections, tool } = setup();
    const used = requestsUsedBy([tool], collections);
    expect(used).toHaveLength(1);
    expect(used[0]).toMatchObject({ collectionName: "API", folderPath: ["Lookups"] });
  });

  it("imports into an empty app and puts requests back in the same collection and folder", () => {
    const { collections, tool } = setup();
    const r = importToolsFile(toToolsFile([tool], collections), { tools: [], collections: [], environments: [] });
    expect(r.tools.map((t) => t.name)).toEqual(["Subscriber 360"]);
    expect(r.replacedIds).toEqual([]);
    const folder = r.collections[0].items[0];
    expect(folder.kind === "folder" && (folder.items[0] as RequestNode).id).toBe("req-1");
    expect(describeToolsImport("t.json", r.counts)).toBe("Added 1 tool and 1 request from t.json.");
  });

  it("replaces a tool and a request with the same id, and reports which tools were replaced", () => {
    const { collections, tool } = setup();
    const text = toToolsFile([tool], collections);
    const edited: Collection[] = structuredClone(collections);
    const f = edited[0].items[0];
    if (f.kind === "folder") (f.items[0] as RequestNode).request.name = "Old name";
    const r = importToolsFile(text, { tools: [{ ...tool, name: "Old tool" }], collections: edited, environments: [] });
    expect(r.tools).toHaveLength(1);
    expect(r.tools[0].name).toBe("Subscriber 360");
    expect(r.replacedIds).toEqual([tool.id]);
    expect(r.counts).toEqual({ tools: [0, 1], requests: [0, 1] });
    const g = r.collections[0].items[0];
    expect(g.kind === "folder" && (g.items[0] as RequestNode).request.name).toBe("Subscriber");
  });

  it("supplies missing request defaults when reading a tools file", () => {
    const request = { id: "r", name: "Lookup", url: "https://example.test", method: "GET", headers: [], params: [] };
    const node = { kind: "request", id: "r", request, examples: [{ id: "example", name: "Sample", request }] };
    const text = JSON.stringify({
      app: "rest-runner", kind: "tools", version: 6, tools: [{ id: "t", name: "T", calls: [{ id: "c", requestId: "r" }] }],
      requests: [{ collectionName: "API", folderPath: [], node }],
    });
    const imported = importToolsFile(text, { tools: [], collections: [], environments: [] });
    const item = imported.collections[0].items[0] as RequestNode;
    expect(item.request).toMatchObject({ auth: { type: "none" }, bodyMode: "none", body: "" });
    expect(item.examples[0].request).toMatchObject({ id: "example", auth: { type: "none" }, bodyMode: "none" });
  });

  it("cleans the tools it imports", () => {
    const text = JSON.stringify({ app: "rest-runner", kind: "tools", version: 1, tools: [{ id: "t1", name: 5, calls: "nope", blocks: [{ id: "b", type: "nonsense" }] }, "junk"], requests: [] });
    const r = importToolsFile(text, { tools: [], collections: [], environments: [] });
    expect(r.tools).toHaveLength(1);
    expect(r.tools[0]).toMatchObject({ id: "t1", name: "Tool", calls: [], blocks: [], settings: { keepHistory: true } });
  });

  it("refuses other files and invalid JSON", () => {
    expect(() => importToolsFile("{", { tools: [], collections: [], environments: [] })).toThrow(/not valid JSON/);
    expect(() => importToolsFile(JSON.stringify({ app: "rest-runner", kind: "flows" }), { tools: [], collections: [], environments: [] })).toThrow(/tools file/);
  });
});

describe("describeToolsImport wording", () => {
  it("says what changed and names a few replaced tools", () => {
    expect(describeToolsImport("t.json", { tools: [2, 1], requests: [5, 0] }, ["Billing"])).toBe("Added 2 tools and 5 requests; updated 1 tool (Billing) from t.json.");
  });
  it("leaves names out past three", () => {
    expect(describeToolsImport("t.json", { tools: [0, 4], requests: [0, 0] }, ["a", "b", "c", "d"])).toBe("Updated 4 tools from t.json.");
  });
});

describe("expandable rows in a tools file", () => {
  it("keeps the option on load, and only a tool using it makes a version 2 file", () => {
    const { collections, tool } = setup();
    const table = newBlock("table", 0, { callId: tool.calls[0].id, fields: [{ path: "$.a", label: "A", format: "text" }] });
    const plain = { ...tool, blocks: [table] };
    expect(JSON.parse(toToolsFile([plain], collections)).version).toBe(1);
    const withOpt = { ...tool, blocks: [{ ...table, expandable: true }] };
    const file = toToolsFile([withOpt], collections);
    expect(JSON.parse(file).version).toBe(2);
    const r = importToolsFile(file, { tools: [], collections: [], environments: [] });
    expect(r.tools[0].blocks.find((b) => b.id === table.id)?.expandable).toBe(true);
  });
});

describe("hidden table columns in a tools file", () => {
  const withHidden = () => {
    const { collections, tool } = setup();
    const table = newBlock("table", 0, { callId: tool.calls[0].id, fields: [{ path: "$.a", label: "A", format: "text" }, { path: "$.b", label: "B", format: "text", hidden: true }] });
    return { collections, tool: { ...tool, blocks: [table] } };
  };

  it("needs version 5, and only a tool with a hidden column does", () => {
    const { collections, tool } = withHidden();
    const plain = { ...tool, blocks: tool.blocks.map((b) => ({ ...b, fields: b.fields.map(({ hidden: _hidden, ...f }) => f) })) };
    expect(toolsVersionNeeded([plain])).toBe(1);
    expect(toolsVersionNeeded([tool])).toBe(5);
    expect(JSON.parse(toToolsFile([plain], collections)).version).toBe(1);
    expect(JSON.parse(toToolsFile([tool], collections)).version).toBe(5);
  });

  it("round-trips, and ignores the flag outside a table", () => {
    const { collections, tool } = withHidden();
    const file = JSON.parse(toToolsFile([tool], collections));
    expect(importToolsFile(JSON.stringify(file), { tools: [], collections: [], environments: [] }).tools[0].blocks[0].fields.map((f) => f.hidden)).toEqual([undefined, true]);
    file.tools[0].blocks[0].type = "fields";
    expect(importToolsFile(JSON.stringify(file), { tools: [], collections: [], environments: [] }).tools[0].blocks[0].fields.map((f) => f.hidden)).toEqual([undefined, undefined]);
  });
});

describe("auto-refresh in a tools file", () => {
  it("needs version 6, and only a tool that refreshes does", () => {
    const { collections, tool } = setup();
    const refreshing = { ...tool, refresh: { everySeconds: 60 as const } };
    expect(toolsVersionNeeded([tool])).toBe(1);
    expect(toolsVersionNeeded([tool, refreshing])).toBe(6);
    expect(JSON.parse(toToolsFile([tool], collections)).version).toBe(1);
    expect(JSON.parse(toToolsFile([refreshing], collections)).version).toBe(6);
  });
  it("round-trips the setting, and drops a broken one on import", () => {
    const { collections, tool } = setup();
    const file = toToolsFile([{ ...tool, refresh: { everySeconds: 300 } }], collections);
    expect(importToolsFile(file, { tools: [], collections: [], environments: [] }).tools[0].refresh).toEqual({ everySeconds: 300 });
    const broken = JSON.parse(file);
    broken.tools[0].refresh = { everySeconds: 5 };
    expect(importToolsFile(JSON.stringify(broken), { tools: [], collections: [], environments: [] }).tools[0].refresh).toBeUndefined();
  });
});

describe("pagination in a tools file", () => {
  const paged = { kind: "cursor", cursorPath: "$.next", param: "after", itemsPath: "$.data", maxPages: 5 } as const;
  it("needs version 5, and only a tool that uses it does", () => {
    const { collections, tool } = setup();
    expect(toolsVersionNeeded([tool])).toBe(1);
    const withPaging = { ...tool, calls: tool.calls.map((c, i) => (i === 0 ? { ...c, paginate: paged } : c)) };
    expect(toolsVersionNeeded([withPaging])).toBe(5);
    expect(JSON.parse(toToolsFile([tool], collections)).version).toBe(1);
    expect(JSON.parse(toToolsFile([withPaging], collections)).version).toBe(5);
  });
  it("round-trips the setting, and drops a broken one on import", () => {
    const { collections, tool } = setup();
    const withPaging = { ...tool, calls: tool.calls.map((c, i) => (i === 0 ? { ...c, paginate: paged } : c)) };
    const file = toToolsFile([withPaging], collections);
    expect(importToolsFile(file, { tools: [], collections: [], environments: [] }).tools[0].calls[0].paginate).toEqual(paged);
    const broken = JSON.parse(file);
    broken.tools[0].calls[0].paginate = { kind: "cursor", param: "after", itemsPath: "$.data" };
    expect(importToolsFile(JSON.stringify(broken), { tools: [], collections: [], environments: [] }).tools[0].calls[0].paginate).toBeUndefined();
  });
});

describe("list transforms in a tools file", () => {
  const steps: Transform[] = [
    { kind: "where", path: "$.status", op: "gte", value: "2" },
    { kind: "group", by: "$.region", aggregates: [{ name: "n", fn: "count" }] },
  ];
  const withTransforms = () => {
    const { collections, tool } = setup();
    const list = { id: "l", name: "Orders", path: "$.orders", labelPath: "", choose: { kind: "none" as const }, transforms: [...steps] };
    return { collections, tool, withSteps: { ...tool, calls: tool.calls.map((c, i) => (i === 0 ? { ...c, lists: [list] } : c)) } };
  };

  it("needs version 5, and a list with no steps does not", () => {
    const { collections, tool, withSteps } = withTransforms();
    const plain = { ...withSteps, calls: withSteps.calls.map((c) => ({ ...c, lists: c.lists?.map(({ transforms: _t, ...l }) => l) })) };
    const empty = { ...withSteps, calls: withSteps.calls.map((c) => ({ ...c, lists: c.lists?.map((l) => ({ ...l, transforms: [] })) })) };
    expect(toolsVersionNeeded([tool])).toBe(1);
    expect(toolsVersionNeeded([plain])).toBe(2);
    expect(toolsVersionNeeded([empty])).toBe(2);
    expect(toolsVersionNeeded([withSteps])).toBe(5);
    expect(JSON.parse(toToolsFile([withSteps], collections)).version).toBe(5);
  });

  it("round-trips the steps, and drops a broken one on import", () => {
    const { collections, withSteps } = withTransforms();
    const file = toToolsFile([withSteps], collections);
    expect(importToolsFile(file, { tools: [], collections: [], environments: [] }).tools[0].calls[0].lists?.[0].transforms).toEqual(steps);
    const broken = JSON.parse(file);
    broken.tools[0].calls[0].lists[0].transforms[0].op = "bogus";
    expect(importToolsFile(JSON.stringify(broken), { tools: [], collections: [], environments: [] }).tools[0].calls[0].lists?.[0].transforms).toEqual([steps[1]]);
  });

  it("refuses a file from a newer version", () => {
    expect(() => importToolsFile(JSON.stringify({ app: "rest-runner", kind: "tools", version: 8, tools: [], requests: [] }), { tools: [], collections: [], environments: [] })).toThrow(/newer/);
  });
});

describe("colour rules and the newer formats in a tools file", () => {
  const withField = (field: Partial<BlockField>, type: "fields" | "table" | "number" = "fields") => {
    const { collections, tool } = setup();
    const block = newBlock(type, 0, { callId: tool.calls[0].id, fields: [{ path: "$.a", label: "A", format: "text", ...field }] });
    return { collections, tool: { ...tool, blocks: [block] } };
  };

  it("needs version 6 for a rule or a newer format, and a plain tool does not", () => {
    expect(toolsVersionNeeded([withField({}).tool])).toBe(1);
    expect(toolsVersionNeeded([withField({ rules: [{ when: { op: "empty" }, tone: "muted" }] }).tool])).toBe(6);
    for (const format of ["percent", "bytes", "duration", "relative", "link"] as const) expect(toolsVersionNeeded([withField({ format }).tool])).toBe(6);
    expect(toolsVersionNeeded([withField({ format: "money" }).tool])).toBe(1);
  });

  it("an empty list of rules is not a use of them", () => {
    expect(toolsVersionNeeded([withField({ rules: [] }).tool])).toBe(1);
  });

  it("needs version 6 for history or an alert, and a field that does not keep one does not", () => {
    expect(toolsVersionNeeded([withField({ track: true }, "number").tool])).toBe(6);
    expect(toolsVersionNeeded([withField({ track: true, alert: true }, "table").tool])).toBe(6);
    expect(toolsVersionNeeded([withField({ alert: true }).tool])).toBe(6);
    expect(toolsVersionNeeded([withField({ format: "number" }, "number").tool])).toBe(1);
  });

  it("history and alerts survive a write and read of the file", () => {
    const { collections, tool } = withField({ format: "number", track: true, alert: true, rules: [{ when: { op: "gt", value: "9" }, tone: "critical" }] }, "number");
    const file = JSON.parse(toToolsFile([tool], collections));
    expect(file.version).toBe(6);
    expect(importToolsFile(JSON.stringify(file), { tools: [], collections: [], environments: [] }).tools[0].blocks[0].fields[0]).toMatchObject({ track: true, alert: true });
  });

  it("a newer format inside a Fields block's own table counts", () => {
    const rows = { listId: "l", item: { kind: "rows" as const, columns: [{ path: "size", label: "Size", format: "bytes" as const }] } };
    expect(toolsVersionNeeded([withField({ list: rows }).tool])).toBe(6);
  });

  it("wins over the other versions and over GraphQL's 4", () => {
    const { collections, tool } = withField({ format: "percent" });
    const paged = { ...tool, calls: tool.calls.map((c, i) => (i === 0 ? { ...c, paginate: { kind: "cursor" as const, cursorPath: "$.n", param: "after", itemsPath: "$.d" } } : c)) };
    expect(toolsVersionNeeded([paged])).toBe(6);
    const graphql = [{ collectionName: "API", folderPath: [], node: { kind: "request", id: "g", bodyMode: "graphql" } }] as never;
    expect(toolsFileVersionNeeded([tool], graphql)).toBe(6);
    expect(JSON.parse(toToolsFile([tool], collections)).version).toBe(6);
  });

  it("is written to the file, read back by this app, and refused by an older one", () => {
    const { collections, tool } = withField({ format: "bytes", rules: [{ when: { op: "gt", value: "5" }, tone: "critical" }] });
    const file = JSON.parse(toToolsFile([tool], collections));
    expect(file.version).toBe(6);
    expect(importToolsFile(JSON.stringify(file), { tools: [], collections: [], environments: [] }).tools[0].blocks[0].fields[0]).toMatchObject({ format: "bytes", rules: [{ when: { op: "gt", value: "5" }, tone: "critical" }] });
    expect(() => assertToolsVersionReadable(6)).not.toThrow();
    expect(() => assertToolsVersionReadable(7)).not.toThrow();
    expect(() => assertToolsVersionReadable(8)).toThrow("This file needs a newer REST Runner.");
  });
});

describe("response paths (@status, @duration, @header.x) in a tools file", () => {
  const first = (tool: ReturnType<typeof setup>["tool"], change: (c: ReturnType<typeof newCall>) => Partial<ReturnType<typeof newCall>>) => ({ ...tool, calls: tool.calls.map((c, i) => (i === 0 ? { ...c, ...change(c) } : c)) });
  const list = (labelPath: string) => ({ id: "l", name: "Orders", path: "$.orders", labelPath, choose: { kind: "none" as const } });

  it("need version 5 wherever the tool holds one: a field, a mapping, a label path or a pagination path", () => {
    const { tool } = setup();
    const field = { ...tool, blocks: [newBlock("fields", 0, { callId: tool.calls[0].id, fields: [{ path: "@duration", label: "", format: "number" as const }] })] };
    const mapping = first(tool, () => ({ mappings: { id: { call: { callId: "x", path: "@header.x-request-id" } } } }));
    const label = first(tool, () => ({ lists: [list("@status")] }));
    const pick = first(tool, () => ({ pickRow: { listPath: "$.rows", labelPath: "@status" } }));
    const nextLink = first(tool, () => ({ paginate: { kind: "next-link", path: "@header.link", itemsPath: "$" } }));
    const cursor = first(tool, () => ({ paginate: { kind: "cursor", cursorPath: "@header.x-next", param: "after", itemsPath: "$.data" } }));
    for (const t of [field, mapping, label, pick, nextLink, cursor]) expect(toolsVersionNeeded([t])).toBe(5);
  });

  it("are the only paths that do: a JSON key such as @id or $.a.@status does not", () => {
    const { tool } = setup();
    const field = (path: string) => ({ ...tool, blocks: [newBlock("fields", 0, { callId: tool.calls[0].id, fields: [{ path, label: "", format: "text" as const }] })] });
    expect(toolsVersionNeeded([field("$.name")])).toBe(1);
    expect(toolsVersionNeeded([field("@id")])).toBe(1);
    expect(toolsVersionNeeded([field("$.a.@status")])).toBe(1);
    expect(toolsVersionNeeded([field("@status")])).toBe(5);
  });

  it("are written to the file as version 5", () => {
    const { collections, tool } = setup();
    const gated = first(tool, () => ({ mappings: { id: { call: { callId: "x", path: "@status" } } } }));
    expect(JSON.parse(toToolsFile([gated], collections)).version).toBe(5);
  });
});

describe("answer reuse (cacheSeconds) in a tools file", () => {
  const withCache = (cacheSeconds: unknown, write = false) => {
    const tool = newTool("Cached");
    return { ...tool, calls: [{ ...newCall("r1", "Get"), id: "c1", write, cacheSeconds: cacheSeconds as number }] };
  };

  it("needs version 7 only when a call reuses answers, and the setting survives a round trip", () => {
    const plain = newTool("Plain");
    expect(toolsVersionNeeded([plain])).toBe(1);
    expect(toolsVersionNeeded([withCache(30)])).toBe(7);
    expect(toolsFileVersionNeeded([withCache(30)], [], { samples: [{ toolId: "t", takenAt: "", inputs: {}, results: [] }] })).toBe(7);
    const file = JSON.parse(toToolsFile([withCache(30)], []));
    expect(file.version).toBe(7);
    expect(importToolsFile(JSON.stringify(file), { tools: [], collections: [], environments: [] }).tools[0].calls[0].cacheSeconds).toBe(30);
  });

  it("drops cacheSeconds on a write call and on values that are not whole seconds from 1 to a day", () => {
    const read = (tool: ReturnType<typeof withCache>) => importToolsFile(JSON.stringify({ app: "rest-runner", kind: "tools", version: 7, tools: [tool], requests: [] }), { tools: [], collections: [], environments: [] }).tools[0].calls[0];
    expect(read(withCache(30, true))).not.toHaveProperty("cacheSeconds");
    for (const bad of [0, -5, 1.5, "30", 86401, null]) expect(read(withCache(bad))).not.toHaveProperty("cacheSeconds");
    expect(read(withCache(86400)).cacheSeconds).toBe(86400);
  });

  it("exports a call that becomes a write without its former reuse time", () => {
    const write = setCallWrite(withCache(30), "c1", true);
    const file = JSON.parse(toToolsFile([write], []));
    expect(file.tools[0].calls[0]).toMatchObject({ write: true });
    expect(file.tools[0].calls[0]).not.toHaveProperty("cacheSeconds");
    expect(file.version).toBe(1);
  });

  it("a workspace file records tools version 7 and still reads a version 6 one", () => {
    const text = toWorkspaceFile([], [], { tools: [withCache(30)] });
    expect(JSON.parse(text).toolsVersion).toBe(7);
    const back = importWorkspace(text, { collections: [], environments: [], suites: [], flows: [], tools: [] });
    expect(back.tools[0].calls[0].cacheSeconds).toBe(30);
    const v6 = JSON.stringify({ ...JSON.parse(text), toolsVersion: 6, tools: [newTool("Old")] });
    expect(() => importWorkspace(v6, { collections: [], environments: [], suites: [], flows: [], tools: [] })).not.toThrow();
    expect(() => importWorkspace(JSON.stringify({ ...JSON.parse(text), toolsVersion: 8 }), { collections: [], environments: [], suites: [], flows: [], tools: [] })).toThrow(/newer/);
  });
});

describe("tool environment locks in files", () => {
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
