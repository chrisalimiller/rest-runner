import { describe, expect, it } from "vitest";
import { newCollection, newFolder, requestNode, type Collection } from "../collections";
import { newRequest } from "../defaults";
import { newEdge, newFlow, newNode } from "../flows/flows";
import type { Flow, RunRequestNode } from "../flows/types";
import type { RunSummary } from "../run";
import { newSuite, newTestCase } from "../testing/suites";
import type { SavedCase, SavedSuite } from "../testing/types";
import { newCall, newTool } from "../tools/tools";
import {
  distinctUsedItems,
  formatCaseOverrides,
  formatDeleteUsedWarning,
  formatFollowHint,
  formatUsedBySummary,
  idsRemovedBy,
  usedBy,
  usedByAny,
  type LibrarySlice,
} from "./usedBy";

const req = (id: string, name: string, url = "https://api.example.test/items") => ({ ...newRequest(), id, name, url });

function makeFixture(): { library: LibrarySlice; runs: RunSummary[] } {
  const echo = req("r-echo", "Echo a GET", "{{baseUrl}}/get?name={{name}}");
  const echoEx = req("r-echo-404", "Not found", "{{baseUrl}}/get/404");
  const post = req("r-post", "Echo a POST", "{{baseUrl}}/post");
  const unused = req("r-unused", "Unused", "{{baseUrl}}/unused");

  const colA: Collection = {
    ...newCollection("Echo API"),
    id: "col-a",
    projectId: "p1",
    items: [
      { ...requestNode(echo), examples: [{ id: echoEx.id, name: "Not found", request: echoEx }] },
      requestNode(post),
      requestNode(unused),
    ],
  };

  const c1: SavedCase = { ...newTestCase(), id: "c1", name: "Echo check", request: { kind: "linked", requestId: "r-echo", overrides: {} } };
  const c2: SavedCase = {
    ...newTestCase(),
    id: "c2",
    name: "Echo with header",
    request: { kind: "linked", requestId: "r-echo", overrides: { headers: [{ id: "h1", key: "X-A", value: "1", enabled: true }], method: "POST" } },
  };
  const cEx: SavedCase = { ...newTestCase(), id: "c3", name: "Missing page", request: { kind: "linked", requestId: "r-echo-404", overrides: {} } };

  const suite1: SavedSuite = {
    ...newSuite("Echo checks"),
    id: "s1",
    projectId: "p1",
    data: { name: "rows.csv", text: "name\nAda\nGrace\nAlan" },
    cases: [c1],
  };
  const suite2: SavedSuite = {
    ...newSuite("Cross project checks"),
    id: "s2",
    projectId: "p2",
    cases: [c2, cEx],
  };

  const f = newFlow("Create, then read back");
  f.id = "f1";
  f.projectId = "p2";
  const start = f.nodes[0];
  const step1: RunRequestNode = {
    ...(newNode("run-request") as RunRequestNode),
    id: "n-post",
    requestId: "r-post",
    keeps: [{ id: "k1", name: "name", path: "$.json.name" }],
  };
  const step2: RunRequestNode = {
    ...(newNode("run-request") as RunRequestNode),
    id: "n-get",
    requestId: "r-echo",
    takes: [{ name: "name", value: "{{name}}" }],
    keeps: [{ id: "k2", name: "city", path: "$.args.city" }],
  };
  const stepEx: RunRequestNode = {
    ...(newNode("run-request") as RunRequestNode),
    id: "n-ex",
    requestId: "r-echo-404",
  };
  const flow1: Flow = {
    ...f,
    nodes: [start, step1, step2, stepEx],
    edges: [newEdge(start.id, "next", step1.id), newEdge(step1.id, "passed", step2.id), newEdge(step2.id, "passed", stepEx.id)],
  };

  const tool1 = {
    ...newTool("Lookup echo"),
    id: "t1",
    projectId: "p2",
    calls: [newCall("r-echo", "Echo call", "GET"), newCall("r-echo-404", "404 call", "GET")],
  };

  const runs: RunSummary[] = [
    {
      id: "run-old",
      requestId: "r-echo",
      requestName: "Echo a GET",
      method: "GET",
      urlTemplate: "{{baseUrl}}/get",
      csvName: "people.csv",
      csvId: "csv-1",
      environmentName: "Sample",
      totalRows: 12,
      startedAt: "2026-12-26T10:00:00.000Z",
      finishedAt: "2026-12-26T10:00:05.000Z",
      end: "completed",
      options: { concurrency: 5, delayMs: 0, httpErrorsFail: true, stopOnFailure: false },
      completed: 12,
      passed: 12,
      failed: 0,
    },
    {
      id: "run-new",
      requestId: "r-echo",
      requestName: "Echo a GET",
      method: "GET",
      urlTemplate: "{{baseUrl}}/get",
      csvName: "people.csv",
      csvId: "csv-1",
      environmentName: "Sample",
      totalRows: 12,
      startedAt: "2026-12-27T04:00:00.000Z",
      finishedAt: "2026-12-27T04:00:05.000Z",
      end: "completed",
      options: { concurrency: 5, delayMs: 0, httpErrorsFail: true, stopOnFailure: false },
      completed: 12,
      passed: 11,
      failed: 1,
    },
  ];

  return {
    library: {
      projects: [
        { id: "p1", name: "Sample: Echo API" },
        { id: "p2", name: "Operations" },
      ],
      collections: [colA],
      suites: [suite1, suite2],
      flows: [flow1],
      tools: [tool1],
    },
    runs,
  };
}

describe("usedBy", () => {
  it("lists runs over a CSV file, but not those of the request's own rows", () => {
    const { library, runs } = makeFixture();
    expect(usedBy(library, "r-echo", { csvRuns: runs.map((r) => ({ ...r, ofSheet: true as const })) }).csvRuns).toEqual([]);
    expect(usedBy(library, "r-echo", { csvRuns: runs }).csvRuns).toHaveLength(1);
  });

  it("finds direct cases, flow steps with takes and keeps, tool calls, and newest CSV runs across projects", () => {
    const { library, runs } = makeFixture();
    const res = usedBy(library, "r-echo", { csvRuns: runs });

    expect(res.counts).toEqual({ suites: 2, cases: 2, flows: 1, steps: 1, tools: 1, calls: 1, csvRuns: 1 });
    expect(res.hasLiveUses).toBe(true);
    expect(formatUsedBySummary(res.counts)).toBe("Used by 2 suites, 1 flow, 1 tool");

    expect(res.cases[0]).toMatchObject({
      suiteId: "s1",
      suiteName: "Echo checks",
      projectName: "Sample: Echo API",
      caseNumber: 1,
      csvRows: 3,
      overrides: [],
    });
    expect(formatCaseOverrides(res.cases[0].overrides)).toBe("Overrides nothing.");

    expect(res.cases[1]).toMatchObject({
      suiteId: "s2",
      projectName: "Operations",
      caseNumber: 1,
      csvRows: 0,
      overrides: ["method", "headers"],
    });
    expect(formatCaseOverrides(res.cases[1].overrides)).toBe("Overrides method, headers.");

    expect(res.flowSteps[0]).toMatchObject({
      flowId: "f1",
      projectName: "Operations",
      nodeId: "n-get",
      stepNumber: 2,
      takes: [{ name: "name", from: "Echo a POST" }],
      keeps: [{ name: "city", path: "args.city" }],
    });

    expect(res.toolCalls[0]).toMatchObject({
      toolId: "t1",
      toolName: "Lookup echo",
      projectName: "Operations",
      callName: "Echo call",
      write: false,
    });

    // Only the newest run for people.csv (csv-1) is kept.
    expect(res.csvRuns).toHaveLength(1);
    expect(res.csvRuns[0]).toMatchObject({ runId: "run-new", csvName: "people.csv", failed: 1, totalRows: 12 });
  });

  it("supports examples as direct sources and viaExample on their parent request", () => {
    const { library } = makeFixture();
    const onExample = usedBy(library, "r-echo-404");
    expect(onExample.counts).toMatchObject({ suites: 1, cases: 1, flows: 1, steps: 1, tools: 1, calls: 1 });
    expect(onExample.cases[0].viaExample).toBeUndefined();

    const withExamples = usedBy(library, "r-echo", { includeExamples: true });
    expect(withExamples.cases.filter((c) => c.viaExample?.id === "r-echo-404")).toHaveLength(1);
    expect(withExamples.flowSteps.filter((f) => f.viaExample?.id === "r-echo-404")).toHaveLength(1);
    expect(withExamples.toolCalls.filter((t) => t.viaExample?.id === "r-echo-404")).toHaveLength(1);
  });

  it("keeps the newest use of each CSV name even if the rows match a different file", () => {
    const { library, runs } = makeFixture();
    const other = { ...runs[1], id: "run-other", csvName: "customers.csv", startedAt: "2026-12-27T05:00:00.000Z" };
    expect(usedBy(library, "r-echo", { csvRuns: [...runs, other] }).csvRuns.map((run) => run.runId)).toEqual(["run-other", "run-new"]);
  });

  it("finds implicit flow takes when an earlier step keeps a variable read by the request", () => {
    const { library } = makeFixture();
    const f = library.flows[0];
    const withoutExplicitTakes: Flow = {
      ...f,
      nodes: f.nodes.map((n) => (n.id === "n-get" ? { ...n, takes: undefined } : n)),
    };
    const res = usedBy({ ...library, flows: [withoutExplicitTakes] }, "r-echo");
    expect(res.flowSteps[0].takes).toEqual([{ name: "name", from: "Echo a POST" }]);
  });

  it("numbers uses in the same nested order as After step in a readable flow", () => {
    const { library } = makeFixture();
    const flow = library.flows[0];
    const [start, first, used, alternative] = flow.nodes;
    const branch = { ...newNode("if"), id: "if" };
    const branching: Flow = {
      ...flow,
      nodes: [start, branch, first, used, alternative],
      edges: [newEdge(start.id, "next", branch.id), newEdge(branch.id, "true", first.id), newEdge(first.id, "passed", used.id), newEdge(branch.id, "false", alternative.id)],
    };
    expect(usedBy({ ...library, flows: [branching] }, "r-echo").flowSteps[0].stepNumber).toBe(3);
  });

  it("does not attribute a step value to a producer on a different branch", () => {
    const { library } = makeFixture();
    const flow = library.flows[0];
    const [start, producer, consumer] = flow.nodes;
    const branch = { ...newNode("if"), id: "if" };
    const branching: Flow = {
      ...flow,
      nodes: [start, branch, producer, consumer],
      edges: [newEdge(start.id, "next", branch.id), newEdge(branch.id, "true", producer.id), newEdge(branch.id, "false", consumer.id)],
    };
    expect(usedBy({ ...library, flows: [branching] }, "r-echo").flowSteps[0].takes).toEqual([{ name: "name" }]);
  });

  it("returns empty uses for an unused request", () => {
    const { library, runs } = makeFixture();
    const res = usedBy(library, "r-unused", { csvRuns: runs });
    expect(res.items).toEqual([]);
    expect(res.hasLiveUses).toBe(false);
    expect(formatUsedBySummary(res.counts)).toBe("");
    expect(formatFollowHint(res.counts)).toBe("");
  });

  it("combines uses for idsRemovedBy and produces consistent delete wording", () => {
    const { library } = makeFixture();
    const ids = idsRemovedBy(library.collections, "r-echo");
    expect(ids).toEqual(["r-echo", "r-echo-404"]);
    const combined = usedByAny(library, ids);
    expect(combined.counts).toMatchObject({ suites: 2, cases: 3, flows: 1, steps: 2, tools: 1, calls: 2 });
    expect(distinctUsedItems(combined).map((x) => `${x.kind}:${x.id}`)).toEqual(["suite:s1", "suite:s2", "flow:f1", "tool:t1"]);
    const warning = formatDeleteUsedWarning(combined);
    expect(warning).toContain("Used by 2 suites, 1 flow, 1 tool.");
    expect(warning).toContain("3 test cases keep their own copy.");
    expect(warning).toContain("the flow steps and the tool calls will need another request.");
  });

  it("names each kind left without its request", () => {
    const one = { suites: 0, cases: 0, flows: 1, steps: 1, tools: 0, calls: 0, csvRuns: 0 };
    const uses = { ...usedByAny(makeFixture().library, []), counts: one };
    expect(formatDeleteUsedWarning(uses)).toContain("the flow step will need another request.");
    expect(formatDeleteUsedWarning({ ...uses, counts: { ...one, tools: 1, calls: 1 } })).toContain("the flow step and the tool call will need another request.");
  });

  it("formats follow hints with proper singular and plural", () => {
    expect(formatFollowHint({ suites: 1, flows: 1, tools: 0, csvRuns: 1 })).toBe("Edit it here and the suite and flow follow.");
    expect(formatFollowHint({ suites: 1, flows: 0, tools: 0, csvRuns: 0 })).toBe("Edit it here and the suite follows.");
    expect(formatFollowHint({ suites: 2, flows: 0, tools: 0, csvRuns: 0 })).toBe("Edit it here and the suites follow.");
    expect(formatFollowHint({ suites: 1, flows: 1, tools: 1, csvRuns: 0 })).toBe("Edit it here and the suite, flow and tool follow.");
    expect(formatFollowHint({ suites: 0, flows: 0, tools: 0, csvRuns: 2 })).toBe("Newest CSV runs of this request.");
  });

  it("covers folders and collections in idsRemovedBy", () => {
    const c = newCollection("C");
    const folder = newFolder("F");
    const r = requestNode(req("a", "A"));
    r.examples = [{ id: "a1", name: "Ex", request: req("a1", "Ex") }];
    folder.items = [r];
    c.items = [folder];
    expect(idsRemovedBy([c], folder.id)).toEqual(["a", "a1"]);
    expect(idsRemovedBy([c], c.id)).toEqual(["a", "a1"]);
  });
});
