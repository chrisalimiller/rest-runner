import { describe, expect, it } from "vitest";
import { listRequests, requestNode, type Collection } from "../collections";
import { newRequest } from "../defaults";
import { toFlowsFile } from "../flows/flowFile";
import { newEdge, newFlow, newNode } from "../flows/flows";
import type { Flow, FlowNode } from "../flows/types";
import { applyToAllClashes, computeImport, defaultChoice, scanText, type ImportChoice, type ImportKind, type Resolution } from "../importFlow";
import { resolveSuites } from "../testing/caseRequest";
import { describeSuitesImport, importSuitesFile, toSuitesFile } from "../testing/suiteFile";
import { newSuite, newTestCase } from "../testing/suites";
import type { SavedCase, SavedSuite } from "../testing/types";
import type { RequestDef } from "../types";
import { newCall, newTool } from "../tools/tools";
import { toToolsFile } from "../tools/toolsFile";
import { toWorkspaceFile, type Workspace } from "../workspace";
import { lookup, recordSends } from "./linkTestHelper";

const req = (id: string, over: Partial<RequestDef> = {}): RequestDef => ({ ...newRequest(), id, name: id, method: "POST", url: `https://a.test/${id}`, bodyMode: "text", body: id, ...over });
const col = (id: string, name: string, requests: RequestDef[]): Collection => ({ id, name, items: requests.map((r) => requestNode(r)) });
const linkedCase = (id: string, requestId: string): SavedCase => {
  const { request: _r, sourceRequestId: _s, ...rest } = newTestCase();
  void _r;
  void _s;
  return { ...rest, id, name: id, assertions: [], request: { kind: "linked", requestId, overrides: {} } };
};
const suiteOf = (id: string, name: string, cases: SavedCase[]): SavedSuite => ({ ...newSuite(name), id, cases });
const flowOf = (id: string, name: string, step: object): Flow => {
  const f = { ...newFlow(name), id };
  const run = { ...newNode("run-request"), ...step } as FlowNode;
  return { ...f, nodes: [...f.nodes, run], edges: [newEdge(f.nodes[0].id, "next", run.id)] };
};
const ws = (w: Partial<Workspace>): Workspace => ({ collections: [], environments: [], suites: [], flows: [], tools: [], ...w });

type Answers = Partial<Record<ImportKind, Resolution | "leave out">>;
const read = (w: Workspace, key = "1", answers: Answers = {}): ImportChoice[] => answer(scanText(`${key}.json`, toWorkspaceFile(w.collections, [], w), key).items.map(defaultChoice), answers);
const answer = (choices: ImportChoice[], answers: Answers) =>
  choices.map((c) => {
    const a = answers[c.item.kind] ?? null;
    return a === "leave out" ? { ...c, checked: false } : { ...c, resolution: a };
  });

async function bodies(w: Workspace, only: "suites" | "flows" = "suites"): Promise<unknown[]> {
  const suites = resolveSuites(w.suites, w.collections);
  const { log } = await recordSends({ suites, flows: only === "flows" ? w.flows : [], tools: [], find: lookup(w.collections) }, {}, undefined, only === "flows");
  return (log as [string, { body?: string }][]).flatMap(([what, x]) => (what === "send" ? [x.body] : []));
}

describe("a workspace file with linked cases", () => {
  const file = ws({ collections: [col("c", "API", [req("r1", { body: "as exported" })])], suites: [suiteOf("s", "Smoke", [linkedCase("k", "r1")])] });

  it.each([
    ["the request is not here", []],
    ["the request here was edited since", [col("c", "API", [req("r1", { body: "edited here" })])]],
  ])("sends what it sent when its collection is left out and %s", async (_, collections) => {
    expect(await bodies(computeImport(ws({ collections }), read(file, "1", { collection: "leave out" })).workspace)).toEqual(["as exported"]);
  });

  it("matches each request here at most once in a merge", async () => {
    const same = { name: "Create user", url: "https://a.test/users" };
    const two = ws({ collections: [col("c", "API", [req("r1", { ...same, body: "admin" }), req("r2", { ...same, body: "guest" })])], suites: [suiteOf("s", "Smoke", [linkedCase("k1", "r1"), linkedCase("k2", "r2")])] });
    const { workspace } = computeImport(ws({ collections: [col("h", "API", [req("h1", { ...same, body: "old" })])] }), read(two, "1", { collection: "merge" }));
    expect(listRequests(workspace.collections).map((e) => [e.request.id, e.request.body])).toEqual([["h1", "admin"], ["r2", "guest"]]);
    expect(await bodies(workspace)).toEqual(["admin", "guest"]);
  });

  it("changes a request by its id in a merge, also when its URL is another one, and the cases here follow", async () => {
    const here = ws({ collections: [col("c", "API", [req("r1")])], suites: [suiteOf("mine", "Mine", [linkedCase("k", "r1")])] });
    const next = ws({ collections: [col("c", "API", [req("r1", { url: "https://a.test/v2/r1", body: "v2" })])] });
    const { workspace, lines } = computeImport(here, read(next, "1", { collection: "merge" }));
    expect(listRequests(workspace.collections)).toHaveLength(1);
    expect(await bodies(workspace)).toEqual(["v2"]);
    expect(lines).toContain("1 test case follows a request that this import changed.");
  });

  it("gives a request a new id when that id is in use in another collection", async () => {
    // r1 was moved to Billing after the export.
    const here = ws({ collections: [col("a", "API", []), col("b", "Billing", [req("r1", { body: "edited here" })])], suites: [suiteOf("mine", "Mine", [linkedCase("k", "r1")])] });
    const { workspace } = computeImport(here, read(ws({ collections: [col("a", "API", [req("r1", { body: "from the file" })])] }), "1", { collection: "replace" }));
    expect(new Set(listRequests(workspace.collections).map((e) => e.request.id)).size).toBe(2);
    expect(listRequests(workspace.collections).map((e) => e.request.body)).toEqual(["from the file", "edited here"]);
    expect(await bodies(workspace)).toEqual(["edited here"]);
  });

  it("keeps what a case here sends when a replaced collection no longer has its request, and says so", async () => {
    const here = ws({ collections: [col("c", "API", [req("r1"), req("r2")])], suites: [suiteOf("mine", "Mine", [linkedCase("k", "r2")])] });
    const { workspace, lines, settled } = computeImport(here, read(ws({ collections: [col("c", "API", [req("r1")])] }), "1", { collection: "replace" }));
    expect(await bodies(workspace)).toEqual(["r2"]);
    expect(settled).toHaveLength(1);
    expect(lines).toContain("1 test case kept its own copy of a request that this import removed.");
  });

  it("says when a case has no request in the file", () => {
    const lost = { ...JSON.parse(toWorkspaceFile(file.collections, [], file)), collections: [] };
    const { workspace, warnings } = computeImport(ws({}), scanText("f.json", JSON.stringify(lost)).items.map(defaultChoice));
    expect(resolveSuites(workspace.suites, [])[0].cases[0].blocked).toBeTruthy();
    expect(warnings).toContain('1 test case in "Smoke" uses a request that is not in the file.');
  });
});

describe("ids", () => {
  it("are kept apart for two files that use the same ones", async () => {
    const one = ws({ collections: [col("c", "API", [req("r1", { body: "from file 1" })])], flows: [flowOf("f1", "Flow 1", { requestId: "r1" })] });
    const two = ws({ collections: [col("c", "API", [req("r1", { body: "from file 2" })])], flows: [flowOf("f2", "Flow 2", { requestId: "r1" })] });
    const { workspace } = computeImport(ws({}), [...read(one, "1"), ...read(two, "2", { collection: "keep-both" })]);
    expect(listRequests(workspace.collections).map((e) => e.request.body)).toEqual(["from file 1", "from file 2"]);
    expect(await bodies(workspace, "flows")).toEqual(["from file 1", "from file 2"]);
  });

  it("of suites are followed by the flows that run them", async () => {
    const at = (body: string) => ({ collections: [col("c", "API", [req("r1", { body })])], suites: [suiteOf("s", "Smoke", [linkedCase("k", "r1")])] });
    const file = ws({ ...at("new"), flows: [flowOf("f", "Nightly", { type: "run-suite", suiteId: "s" })] });
    const { workspace } = computeImport(ws(at("old")), read(file, "1", { collection: "keep-both", suite: "keep-both" }));
    expect(await bodies(workspace, "flows")).toEqual(["new"]);
    expect(await bodies(workspace)).toEqual(["old", "new"]);
  });
});

describe("requests that come along with a suite or a flow", () => {
  const api = col("c", "API", [req("r1"), req("r2"), req("r3")]);
  const here = ws({ collections: [api], suites: [suiteOf("s", "Smoke", [linkedCase("k", "r1")])], flows: [flowOf("f", "Smoke flow", { requestId: "r1" })] });

  it.each([
    ["suites", toSuitesFile(here.suites, here.collections)],
    ["flows", toFlowsFile(here.flows, here.suites, here.collections)],
  ])("never replace the collection they were in (%s file)", (_, text) => {
    const choices = scanText("f.json", text).items.map(defaultChoice);
    expect(choices.map((c) => c.item.kind)).not.toContain("collection");
    const { workspace } = computeImport(here, applyToAllClashes(choices, computeImport(here, choices).clashes, "replace"));
    expect(listRequests(workspace.collections).map((e) => e.request.id)).toEqual(["r1", "r2", "r3"]);
  });

  it("do not change a request here for a case, which keeps its own version", async () => {
    const mine = ws({ collections: [col("c", "API", [req("r1", { body: "edited here" })])], suites: [suiteOf("mine", "Mine", [linkedCase("k", "r1")])] });
    const text = toSuitesFile(here.suites, here.collections);
    const result = importSuitesFile(text, mine);
    const { suites, collections } = result;
    expect(collections).toEqual(mine.collections);
    expect(await bodies({ ...mine, suites, collections })).toEqual(["edited here", "r1"]);
    expect(describeSuitesImport("f.json", result)).toBe("Imported f.json: 1 added, 0 updated. Left 1 request here as it is. The test cases keep what is different.");
    const { lines } = computeImport(mine, scanText("f.json", text).items.map(defaultChoice));
    expect(lines).toEqual(['Added suite "Smoke".', 'Left 1 request here as it is. The test cases from "f.json" keep what is different.']);
  });

  it("are named in the summary only when they were added or differ in what is sent", () => {
    const text = toSuitesFile([suiteOf("s", "Smoke", [linkedCase("k", "r1"), linkedCase("l", "r2")])], here.collections);
    const after = (collections: Collection[]) => describeSuitesImport("f.json", importSuitesFile(text, { suites: [], collections }));
    expect(after([])).toBe("Imported f.json: 1 added, 0 updated. Added 2 requests that came with it.");
    expect(after([col("c", "API", [req("r1", { name: "Renamed" }), req("r2")])])).toBe("Imported f.json: 1 added, 0 updated.");
    expect(after([col("c", "API", [req("r1", { body: "x" }), req("r2", { body: "y" })])])).toBe("Imported f.json: 1 added, 0 updated. Left 2 requests here as they are. The test cases keep what is different.");
  });

  const edited = ws({ ...here, collections: [col("c", "API", [req("r1", { body: "edited here" })])] });
  const flows = scanText("f.json", toFlowsFile(here.flows, [], here.collections)).items.map(defaultChoice);
  it.each<[string, Workspace, ImportChoice[]]>([
    ["is kept beside the one here", edited, answer(flows, { flow: "keep-both" })],
    ["is new here", ws({ ...edited, flows: [flowOf("mine", "Mine", { requestId: "r1" })] }), flows],
  ])("do not change a request here for a flow that %s", async (_, mine, choices) => {
    const { workspace, lines } = computeImport(mine, choices);
    expect(await bodies(workspace, "flows")).toEqual(["edited here", "r1"]);
    expect(await bodies(workspace)).toEqual(["edited here"]);
    expect(lines).toContain('Added 1 request that came with "f.json".');
  });

  it("are not added again for a flow that is kept beside the one here when they send the same", async () => {
    const { workspace } = computeImport(here, answer(flows, { flow: "keep-both" }));
    expect(workspace.collections).toEqual(here.collections);
    expect(await bodies(workspace, "flows")).toEqual(["r1", "r1"]);
  });

  it("change the one here for a flow that is replaced, and the summary says so", async () => {
    const { workspace, lines } = computeImport(edited, answer(flows, { flow: "replace" }));
    expect(await bodies(workspace, "flows")).toEqual(["r1"]);
    expect(lines).toEqual(expect.arrayContaining(['Updated 1 request that came with "f.json".', "1 test case follows a request that this import changed."]));
  });

  it("do not change the one here when one flow of a file is replaced and another that sends the same one is kept beside", async () => {
    const second = flowOf("f2", "Second", { requestId: "r1" });
    const mine = ws({ ...edited, flows: [...edited.flows, second] });
    const choices = scanText("f.json", toFlowsFile([...here.flows, second], [], here.collections)).items.map(defaultChoice);
    const { workspace, lines } = computeImport(mine, choices.map((c, i) => ({ ...c, resolution: i === 0 ? "replace" : "keep-both" })));
    expect(workspace.flows.map((f) => f.name)).toEqual(["Smoke flow", "Second", "Second (2)"]);
    expect(await bodies(workspace, "flows")).toEqual(["r1", "edited here", "r1"]);
    expect(await bodies(workspace)).toEqual(["edited here"]);
    expect(lines).toContain('Added 1 request that came with "f.json".');
  });

  it.each([["flow", "tool"], ["tool", "flow"]])("are sent by a flow that is replaced and a tool from another file that is kept beside (%s first)", async (first) => {
    const tool = { ...newTool("Finder"), id: "t", calls: [newCall("r1", "Read")] };
    const mine = ws({ ...edited, tools: [tool] });
    const tools = answer(scanText("t.json", toToolsFile([tool], here.collections), "t").items.map(defaultChoice), { tool: "keep-both" });
    const replaced = answer(scanText("f.json", toFlowsFile(here.flows, [], here.collections), "f").items.map(defaultChoice), { flow: "replace" });
    const { workspace } = computeImport(mine, first === "flow" ? [...replaced, ...tools] : [...tools, ...replaced]);
    expect(await bodies(workspace, "flows")).toEqual(["r1"]);
    const find = lookup(workspace.collections);
    // With the tool first, "Replace" changes the request here, as it does alone.
    const here1 = first === "flow" ? "edited here" : "r1";
    expect(workspace.tools.map((t) => [t.name, find(t.calls[0].requestId)?.body])).toEqual([["Finder", here1], ["Finder (2)", "r1"]]);
    expect(await bodies(workspace)).toEqual([here1]);
  });

  it("stay out when the item they came with is left out", () => {
    const choices = scanText("f.json", toFlowsFile(here.flows, [], here.collections)).items.map((i) => ({ ...defaultChoice(i), checked: false }));
    expect(computeImport(ws({}), choices).workspace.collections).toEqual([]);
  });
});

describe("the version a file says", () => {
  const collections = [col("c", "API", [req("r1")])];
  const link = suiteOf("s", "Smoke", [linkedCase("k", "r1")]);
  const own = suiteOf("s", "Smoke", [{ ...linkedCase("k", "-"), request: { kind: "own", request: req("r1") } }]);
  const flow = flowOf("f", "F", { type: "run-suite", suiteId: "s" });
  const file = (text: string) => JSON.parse(text) as { version: number; suites: { cases: { request: RequestDef }[] }[] };

  it("is new only with a linked case", () => {
    expect([toWorkspaceFile(collections, [], { suites: [link] }), toSuitesFile([link], collections), toFlowsFile([flow], [link], collections)].map((t) => file(t).version)).toEqual([8, 3, 5]);
    expect([toWorkspaceFile(collections, [], { suites: [own] }), toSuitesFile([own], collections), toFlowsFile([flow], [own], collections)].map((t) => file(t).version)).toEqual([4, 1, 1]);
  });

  it("goes with cases in the form that 0.3.10 reads", () => {
    for (const text of [toWorkspaceFile(collections, [], { suites: [own] }), toSuitesFile([own], collections), toFlowsFile([flow], [own], collections)]) {
      // 0.3.10 drops a case whose request has no URL.
      expect(file(text).suites[0].cases[0].request.url).toBe("https://a.test/r1");
    }
  });
});

it("an environment keeps the production mark from its file, and the summary says so", () => {
  const environment = { id: "e", name: "Live", color: "red" as const, isProduction: true, vars: [] };
  const choices = scanText("f.json", toWorkspaceFile([], [environment, { ...environment, id: "t", name: "Test", isProduction: false }])).items.map(defaultChoice);
  const { workspace, lines } = computeImport(ws({}), choices);
  expect(workspace.environments.map((e) => e.isProduction)).toEqual([true, false]);
  expect(lines.filter((l) => l.includes("production mark"))).toEqual(['"Live" keeps its production mark from the file.']);
});
