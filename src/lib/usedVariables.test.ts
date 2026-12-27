import { describe, expect, it } from "vitest";
import { newRequest } from "./defaults";
import type { FlowItems } from "./flows/items";
import { newEdge, newFlow, newNode } from "./flows/flows";
import type { Flow, FlowNode } from "./flows/types";
import { newSuite } from "./testing/suites";
import type { Assertion, TestCase } from "./testing/types";
import { casePlaceholders, flowPlaceholders, suitePlaceholders } from "./usedVariables";

const assertion = (expected: string): Assertion => ({ id: "a", enabled: true, source: "body", property: "", op: "contains", expected });
const testCase = (url: string, expected: string[] = [], enabled = true): TestCase => ({
  id: url,
  name: url,
  enabled,
  request: { ...newRequest(), url },
  preScript: "",
  postScript: "",
  assertions: expected.map(assertion),
});

describe("casePlaceholders", () => {
  it("finds names in the request and in assertions", () => {
    expect(casePlaceholders(testCase("{{base}}/x", ["{{name}}", "{{base}}"]))).toEqual(["base", "name"]);
  });
});

describe("suitePlaceholders", () => {
  it("skips disabled cases", () => {
    const suite = { ...newSuite(), cases: [testCase("{{a}}"), testCase("{{b}}", [], false)] };
    expect(suitePlaceholders(suite)).toEqual(["a"]);
  });
});

describe("flowPlaceholders", () => {
  it("reads requests, cases, set-var values and if conditions", () => {
    const suite = { ...newSuite(), id: "s1", cases: [testCase("{{fromCase}}")] };
    const items: FlowItems = {
      suites: [suite],
      requests: [],
      findRequest: (id) => (id === "r1" ? { ...newRequest(), url: "{{fromRequest}}" } : null),
    };
    const flow = newFlow();
    const runRequest = { ...newNode("run-request"), requestId: "r1" };
    const runCase = { ...newNode("run-case"), suiteId: "s1", caseId: testCase("{{fromCase}}").id };
    const setVar = { ...newNode("set-var"), name: "x", value: "{{fromSet}}" };
    const cond = { ...newNode("if"), condition: { source: "variable" as const, property: "x", op: "eq" as const, expected: "{{fromIf}}" } };
    flow.nodes.push(runRequest, runCase, setVar, cond);
    expect(flowPlaceholders(flow, items).sort()).toEqual(["fromCase", "fromIf", "fromRequest", "fromSet"]);
  });

  it("includes take templates and excludes names supplied by keeps or a step's own takes", () => {
    const items: FlowItems = {
      suites: [],
      requests: [],
      findRequest: (id) =>
        id === "r1"
          ? { ...newRequest(), url: "{{base}}/post" }
          : id === "r2"
            ? { ...newRequest(), url: "{{base}}/get?name={{name}}&q={{city}}" }
            : null,
    };
    const flow = newFlow();
    const s1 = { ...newNode("run-request"), type: "run-request" as const, requestId: "r1", retry: { times: 0, delayMs: 0 }, keeps: [{ id: "k1", path: "$.city", name: "city" }] };
    const s2 = { ...newNode("run-request"), type: "run-request" as const, requestId: "r2", retry: { times: 0, delayMs: 0 }, takes: [{ name: "name", value: "{{envName}}" }] };
    flow.nodes.push(s1, s2);
    flow.edges.push(newEdge(s1.id, "passed", s2.id));
    expect(flowPlaceholders(flow, items).sort()).toEqual(["base", "envName"]);
  });
});

describe("flowPlaceholders and where a name is kept", () => {
  const items: FlowItems = {
    suites: [],
    requests: [],
    findRequest: (id) => (id === "use" ? { ...newRequest(), url: "{{token}}" } : { ...newRequest(), url: "x" }),
  };
  const use = { ...newNode("run-request"), id: "u", requestId: "use" } as FlowNode;
  const keep = { ...newNode("run-request"), id: "k", requestId: "other", keeps: [{ id: "1", name: "token", path: "$.t" }] } as FlowNode;
  const loop = { ...newNode("loop"), id: "L" } as FlowNode;
  const par = { ...newNode("parallel"), id: "P" } as FlowNode;
  const used = (nodes: FlowNode[], wires: [string, "next" | "passed" | "row" | "done" | "branches", string][]) => {
    const flow: Flow = { ...newFlow(), nodes, edges: wires.map(([a, h, b]) => newEdge(a, h, b)) };
    return flowPlaceholders(flow, items);
  };

  it("hides it when the keeping step can run first", () => {
    expect(used([keep, use], [["k", "passed", "u"]])).toEqual([]);
    // Later in the row, so it has run by the second row.
    expect(used([loop, use, keep], [["L", "row", "u"], ["u", "passed", "k"]])).toEqual([]);
    // In a loop, used after its rows.
    expect(used([loop, keep, use], [["L", "row", "k"], ["L", "done", "u"]])).toEqual([]);
  });

  it("lists it when the keeping step cannot run first", () => {
    expect(used([use, keep], [["u", "passed", "k"]])).toEqual(["token"]);
    expect(used([par, use, keep], [["P", "branches", "u"], ["P", "branches", "k"]])).toEqual(["token"]);
    expect(used([use, keep], [])).toEqual(["token"]);
    // Its own keep does not fill its first run.
    const own = { ...keep, requestId: "use" } as FlowNode;
    expect(used([loop, own], [["L", "row", "k"]])).toEqual(["token"]);
  });
});
