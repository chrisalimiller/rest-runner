import { describe, expect, it } from "vitest";
import { newRequest } from "../../defaults";
import type { RequestDef } from "../../types";
import { newNode } from "../flows";
import type { FlowItems } from "../items";
import type { Flow, FlowNode, FlowStep, RunRequestNode } from "../types";
import {
  adjacentMovePlace,
  describeStep,
  describeStepInputs,
  flattenStepOrder,
  formatResponseBody,
  formatSentLine,
  keptValueFromStep,
  parseDurationMs,
  planSingleStepSend,
  readSteps,
  resolveFlowView,
  resolveSuggestion,
  validateNodeUpdate,
} from "./index";

function req(id: string, url: string, extra?: Partial<RequestDef>): RequestDef {
  return { ...newRequest(), id, name: `Req ${id}`, url, ...extra };
}

function makeFlow(nodes: FlowNode[], edges: Flow["edges"]): Flow {
  return { id: "f1", name: "Test flow", description: "", nodes, edges };
}

describe("view preference resolution", () => {
  it("opens editable flows on Steps by default, crossing flows on Map, and honors remembered/session choices", () => {
    expect(resolveFlowView("f1", null, true, false, null)).toBe("steps");
    expect(resolveFlowView("f1", null, true, false, "map")).toBe("map");
    expect(resolveFlowView("f1", null, false, false, "steps")).toBe("map");
    expect(resolveFlowView("f1", "steps", false, false, "map")).toBe("steps");
    expect(resolveFlowView("f1", null, true, true, "steps")).toBe("map");
  });
});

describe("retry sentence wording", () => {
  it("renders retry as a line under its step matching plan 9.1", () => {
    const node: RunRequestNode = {
      ...(newNode("run-request") as RunRequestNode),
      id: "r1",
      requestId: "a",
      retry: { times: 3, delayMs: 5000 },
    };
    const items: FlowItems = { suites: [], requests: [], findRequest: () => req("a", "https://example.test/a") };
    const text = describeStep(node, items, 2).details[0].parts.map((p) => p.text).join("");
    expect(text).toBe("If it fails, wait 5 s and try again, up to 3 times");

    const noDelay = describeStep({ ...node, retry: { times: 2, delayMs: 0 } }, items, 2).details[0].parts.map((p) => p.text).join("");
    expect(noDelay).toBe("If it fails, try again, up to 2 times");
  });
});

describe("single-step send and input tracing", () => {
  const r1 = req("post-city", "https://example.test/post", { name: "Echo a POST", method: "POST" });
  const r2 = req("get-city", "https://example.test/get?name={{name}}&region={{region}}", { name: "Echo a GET" });
  const items: FlowItems = {
    suites: [],
    requests: [
      { id: r1.id, path: ["Echo"], request: r1, isExample: false },
      { id: r2.id, path: ["Echo"], request: r2, isExample: false },
    ],
    findRequest: (id) => (id === r1.id ? r1 : id === r2.id ? r2 : null),
  };
  const step1: RunRequestNode = {
    ...(newNode("run-request") as RunRequestNode),
    id: "s1",
    requestId: r1.id,
    keeps: [{ id: "k1", path: "json.city", name: "name" }],
  };
  const step2: RunRequestNode = {
    ...(newNode("run-request") as RunRequestNode),
    id: "s2",
    requestId: r2.id,
    takes: [{ name: "name", value: "{{name}}" }],
  };
  const flow = makeFlow(
    [{ id: "start", type: "start", position: { x: 0, y: 0 } }, step1, step2],
    [
      { id: "e1", source: "start", sourceHandle: "next", target: "s1" },
      { id: "e2", source: "s1", sourceHandle: "passed", target: "s2" },
    ],
  );
  const read = readSteps(flow);
  const numbers = read.editable ? read.numbers : new Map<string, number>();

  it("reports exact missing values when no run has populated them yet", () => {
    const plan = planSingleStepSend(step2, flow, items, { region: "UK" }, [], numbers);
    expect(plan.ok).toBe(false);
    if (!plan.ok) {
      expect(plan.missing).toEqual(["name"]);
      expect(plan.why).toContain("{{name}}");
    }
  });

  it("resolves values from the last run and attributes them to their source step", () => {
    const runSteps: FlowStep[] = [
      {
        index: 1,
        nodeId: "s1",
        nodeType: "run-request",
        label: "Echo a POST",
        status: "passed",
        startedAt: "2026-12-27T00:00:00Z",
        durationMs: 120,
        varsBefore: {},
        varsAfter: { name: "London" },
        notes: [],
      },
      {
        index: 2,
        nodeId: "s2",
        nodeType: "run-request",
        label: "Echo a GET",
        status: "passed",
        startedAt: "2026-12-27T00:00:01Z",
        durationMs: 29,
        varsBefore: { name: "London" },
        varsAfter: { name: "London" },
        notes: [],
      },
    ];
    const inputs = describeStepInputs(step2, flow, items, { region: "UK" }, runSteps, numbers);
    expect(inputs).toEqual([
      { name: "name", value: "London", source: "from step 1", missing: false },
      { name: "region", value: "UK", source: "from environment", missing: false },
    ]);
    const plan = planSingleStepSend(step2, flow, items, { region: "UK" }, runSteps, numbers);
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.vars).toEqual({ name: "London" });
    }
    expect(keptValueFromStep(runSteps[0], "name")).toEqual({ found: true, value: "London" });
  });

  it("masks secrets in sent line and response body", () => {
    const mask = (s: string) => s.replaceAll("secret-token", "••••••");
    const outcome = {
      ok: true as const,
      request: { method: "GET" as const, url: "https://example.test/get?k=secret-token", headers: [] },
      sentAt: "2026-12-27T00:00:00Z",
      response: { status: 200, statusText: "OK", headers: [], body: '{"token":"secret-token"}', sizeBytes: 24, durationMs: 12 },
    };
    expect(formatSentLine(outcome, mask)).toBe("GET /get?k=••••••");
    expect(formatResponseBody(outcome, mask)).toContain('"token": "••••••"');
  });
});

describe("step actions and draft validation", () => {
  it("parses human durations and rejects invalid text", () => {
    expect(parseDurationMs("5 s")).toBe(5000);
    expect(parseDurationMs("250 ms")).toBe(250);
    expect(parseDurationMs("2 min")).toBe(120_000);
    expect(parseDurationMs("500")).toBeNull();
    expect(parseDurationMs("0")).toBe(0);
    expect(parseDurationMs("")).toBeNull();
    expect(parseDurationMs("-5 s")).toBeNull();
    expect(parseDurationMs("abc")).toBeNull();
  });

  it("flattens steps and calculates adjacent move places accurately", () => {
    const flow = makeFlow(
      [
        { id: "start", type: "start", position: { x: 0, y: 0 } },
        { id: "w1", type: "wait", position: { x: 100, y: 0 }, ms: 100 },
        { id: "w2", type: "wait", position: { x: 200, y: 0 }, ms: 200 },
        { id: "w3", type: "wait", position: { x: 300, y: 0 }, ms: 300 },
      ],
      [
        { id: "e1", source: "start", sourceHandle: "next", target: "w1" },
        { id: "e2", source: "w1", sourceHandle: "next", target: "w2" },
        { id: "e3", source: "w2", sourceHandle: "next", target: "w3" },
      ],
    );
    const read = readSteps(flow);
    expect(read.editable).toBe(true);
    if (!read.editable) return;
    const order = flattenStepOrder(read.steps);
    expect(order.map((e) => e.nodeId)).toEqual(["w1", "w2", "w3"]);
    expect(adjacentMovePlace(order[0], "up")).toBeNull();
    expect(adjacentMovePlace(order[0], "down")).toEqual({ kind: "after", nodeId: "w2" });
    expect(adjacentMovePlace(order[1], "up")).toEqual({ kind: "first" });
    expect(adjacentMovePlace(order[2], "up")).toEqual({ kind: "after", nodeId: "w1" });
    expect(adjacentMovePlace(order[2], "down")).toBeNull();
  });

  it("refuses half-finished invalid node edits and accepts valid ones", () => {
    const setVar: FlowNode = { id: "v1", type: "set-var", position: { x: 100, y: 0 }, name: "token", value: "abc" };
    const flow = makeFlow(
      [{ id: "start", type: "start", position: { x: 0, y: 0 } }, setVar],
      [{ id: "e1", source: "start", sourceHandle: "next", target: "v1" }],
    );
    const items = { suites: [], findRequest: () => null };
    const bad = validateNodeUpdate(flow, { ...setVar, name: "" }, items);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.why).toContain("variable name");
    const good = validateNodeUpdate(flow, { ...setVar, name: "nextToken" }, items);
    expect(good.ok).toBe(true);
  });

  it("routes set-var, loop, and run-case suggestions to inline prompts while committing requests directly", () => {
    expect(resolveSuggestion({ kind: "step", type: "set-var", label: "Set variable" }, { kind: "first" }, false)).toEqual({
      kind: "prompt",
      type: "set-var",
    });
    expect(resolveSuggestion({ kind: "step", type: "loop", label: "Repeat for each row of a CSV" }, { kind: "first" }, false)).toEqual({
      kind: "prompt",
      type: "loop",
    });
    const reqRes = resolveSuggestion(
      { kind: "request", label: "Echo", requestId: "r1", method: "GET", takes: [{ name: "city", value: "{{city}}" }] },
      { kind: "first" },
      false,
    );
    expect(reqRes.kind).toBe("edit");
  });
});
