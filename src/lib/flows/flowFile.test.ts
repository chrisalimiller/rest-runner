import { describe, expect, it } from "vitest";
import { newCollection, newFolder, requestNode, type Collection, type RequestNode } from "../collections";
import { newRequest } from "../defaults";
import { newSuite, newTestCase } from "../testing/suites";
import { describeImport, importFlowsFile, toFlowsFile, type FlowsFile } from "./flowFile";
import { newEdge, newFlow, newNode } from "./flows";
import type { Flow, FlowNode } from "./types";

function setup() {
  const used = { ...newSuite("Used suite") };
  const unused = { ...newSuite("Other suite") };
  const req = { ...newRequest(), id: "req-1", name: "Health" };
  const other = { ...newRequest(), id: "req-2", name: "Unused" };
  const c = newCollection("API");
  const folder = newFolder("Checks");
  folder.items = [requestNode(req), requestNode(other)];
  c.items = [folder];
  const flow = newFlow("Smoke");
  const runSuite = { ...newNode("run-suite"), suiteId: used.id } as FlowNode;
  const runReq = { ...newNode("run-request"), requestId: req.id } as FlowNode;
  const withSteps: Flow = { ...flow, nodes: [...flow.nodes, runSuite, runReq], edges: [newEdge(flow.nodes[0].id, "next", runSuite.id), newEdge(runSuite.id, "passed", runReq.id)] };
  return { suites: [used, unused], collections: [c], flow: withSteps, req };
}

describe("flows file", () => {
  it("carries only the suites and saved requests the flows run, with where each request sat", () => {
    const { suites, collections, flow } = setup();
    const used = JSON.parse(toFlowsFile([flow], suites, collections)) as FlowsFile;
    expect(used.suites.map((s) => s.name)).toEqual(["Used suite"]);
    expect(used.requests).toHaveLength(1);
    expect(used.requests[0]).toMatchObject({ collectionName: "API", folderPath: ["Checks"] });
    expect(used.requests[0].node.request.name).toBe("Health");
  });

  it("imports into an empty app, putting requests back in the same collection and folder", () => {
    const { suites, collections, flow } = setup();
    const text = toFlowsFile([flow], suites, collections);
    const result = importFlowsFile(text, { flows: [], suites: [], collections: [] });
    expect(result.flows.map((f) => f.name)).toEqual(["Smoke"]);
    expect(result.suites.map((s) => s.name)).toEqual(["Used suite"]);
    expect(result.collections[0].name).toBe("API");
    const folder = result.collections[0].items[0];
    expect(folder.kind === "folder" && folder.name).toBe("Checks");
    expect(folder.kind === "folder" && (folder.items[0] as RequestNode).id).toBe("req-1");
    expect(describeImport("flows.json", result)).toBe("Imported flows.json: flows: 1 added, 0 updated; suites: 1 added, 0 updated; saved requests: 1 added, 0 updated. Imported schedules are off; review and enable them in each flow.");
  });

  it("replaces items with the same id instead of adding copies", () => {
    const { suites, collections, flow, req } = setup();
    const renamed: Collection[] = structuredClone(collections);
    const node = (renamed[0].items[0] as { items: RequestNode[] }).items[0];
    node.request = { ...node.request, name: "Health v2" };
    const text = toFlowsFile([{ ...flow, name: "Smoke v2" }], suites, renamed);
    const result = importFlowsFile(text, { flows: [flow], suites, collections });
    expect(result.flows).toHaveLength(1);
    expect(result.flows[0].name).toBe("Smoke v2");
    expect(result.suites).toHaveLength(2);
    const items = (result.collections[0].items[0] as { items: RequestNode[] }).items;
    expect(items).toHaveLength(2);
    expect(items.find((i) => i.id === req.id)?.request.name).toBe("Health v2");
    expect(result.counts).toEqual({ flows: [0, 1], suites: [0, 1], requests: [0, 1] });
  });

  it("says when a request stays as it is and a test case in the file links to an older version of it", () => {
    const { suites, collections, flow, req } = setup();
    const linked = { ...suites[0], cases: [{ ...newTestCase(), request: { kind: "linked" as const, requestId: req.id, overrides: {} } }] };
    // A request that a step sends is updated, so only the suite may use this one.
    const onlySuite = { ...flow, nodes: flow.nodes.filter((n) => n.type !== "run-request"), edges: flow.edges.slice(0, 1) };
    const text = toFlowsFile([onlySuite], [linked], collections);
    const here = structuredClone(collections);
    const node = (here[0].items[0] as { items: RequestNode[] }).items[0];
    node.request = { ...node.request, url: "https://api.test/v2" };
    const same = importFlowsFile(text, { flows: [], suites: [], collections });
    expect(same.kept).toBe(0);
    const result = importFlowsFile(text, { flows: [], suites: [], collections: here });
    expect(result.kept).toBe(1);
    expect(describeImport("f.json", result)).toContain("Left 1 request here as it is. The test cases keep what is different. Imported schedules");
  });

  it("rejects files that are not flows files", () => {
    expect(() => importFlowsFile("nope", { flows: [], suites: [], collections: [] })).toThrow(/not valid JSON/);
    expect(() => importFlowsFile('{"app":"rest-runner","kind":"suites"}', { flows: [], suites: [], collections: [] })).toThrow(/not a REST Runner flows file/);
  });
  it("writes version 1 for a plain Loop and version 3 only when it uses the new settings", () => {
    const base = newFlow("L");
    const plain = { ...newNode("loop"), data: { name: "a.csv", text: "id\n1\n2" } } as FlowNode;
    const version = (n: FlowNode) => JSON.parse(toFlowsFile([{ ...base, nodes: [...base.nodes, n] }], [], [])).version;
    expect(version(plain)).toBe(1);
    expect(version({ ...plain, data: { ...(plain as { data: object }).data, stopOnFail: true } } as FlowNode)).toBe(3);
    expect(version({ ...plain, data: { ...(plain as { data: object }).data, rows: [[0, 0]] } } as FlowNode)).toBe(3);
    // An End row step also needs the newer format.
    expect(version(newNode("end-row"))).toBe(3);
  });

  it("writes version 5 when a Run request step uses keeps or takes, and round-trips them", () => {
    const { collections, req } = setup();
    const base = newFlow("Values");
    const step: FlowNode = {
      ...newNode("run-request"),
      type: "run-request",
      requestId: req.id,
      retry: { times: 0, delayMs: 0 },
      keeps: [{ id: "k1", path: "$.json.city", name: "city" }],
      takes: [{ name: "name", value: "{{city}}" }],
    };
    const withValues: Flow = { ...base, nodes: [...base.nodes, step], edges: [newEdge(base.nodes[0].id, "next", step.id)] };
    const text = toFlowsFile([withValues], [], collections);
    expect(JSON.parse(text).version).toBe(5);
    const imported = importFlowsFile(text, { flows: [], suites: [], collections: [] });
    const importedStep = imported.flows[0].nodes.find((n) => n.type === "run-request");
    expect(importedStep && importedStep.type === "run-request" && importedStep.keeps).toEqual([{ id: "k1", path: "$.json.city", name: "city" }]);
    expect(importedStep && importedStep.type === "run-request" && importedStep.takes).toEqual([{ name: "name", value: "{{city}}" }]);
  });

  it("keeps valid Loop settings on import and drops invalid ones", () => {
    const base = newFlow("L");
    const bad = { ...newNode("loop"), data: { name: "a.csv", text: "id\n1", rows: "x", delayMs: -5, stopOnFail: "yes" } } as unknown as FlowNode;
    const good = { ...newNode("loop"), data: { name: "a.csv", text: "id\n1\n2", rows: [[1, 1]], delayMs: 250, stopOnFail: true } } as FlowNode;
    const file = JSON.stringify({ app: "rest-runner", kind: "flows", version: 3, flows: [{ ...base, nodes: [...base.nodes, bad, good] }], suites: [], requests: [] });
    const out = importFlowsFile(file, { flows: [], suites: [], collections: [] });
    const loops = out.flows[0].nodes.filter((n) => n.type === "loop");
    expect((loops[0] as { data: object }).data).toEqual({ name: "a.csv", text: "id\n1" });
    expect((loops[1] as { data: object }).data).toEqual({ name: "a.csv", text: "id\n1\n2", rows: [[1, 1]], delayMs: 250, stopOnFail: true });
  });
});


it("disables imported schedules even on replacement, but preserves trusted reloads", async () => {
  const { cleanFlows } = await import("./flows");
  const { importWorkspace } = await import("../workspace");
  const flow = newFlow("Scheduled");
  const schedule = newNode("schedule");
  const incoming = { ...flow, nodes: [schedule, { ...schedule, id: "omitted", enabled: undefined }] };
  const current = { flows: [flow], suites: [], collections: [], environments: [], tools: [] };
  expect(cleanFlows([incoming])[0].nodes.map(n => n.type === "schedule" && n.enabled)).toEqual([true, true]);
  for (const kind of ["flows", "workspace"]) {
    const result = importWorkspace(JSON.stringify({ app: "rest-runner", kind, flows: [incoming] }), current);
    expect(result.flows[0].nodes.map(n => n.type === "schedule" && n.enabled)).toEqual([false, false]);
  }
});
