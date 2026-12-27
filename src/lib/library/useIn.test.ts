import { describe, expect, it } from "vitest";
import { newRequest } from "../defaults";
import { newEdge, newFlow, newNode } from "../flows/flows";
import type { Flow, RunRequestNode } from "../flows/types";
import { validateFlow } from "../flows/validate";
import { newSuite } from "../testing/suites";
import { newTool } from "../tools/tools";
import {
  addRequestToFlow,
  addRequestToSuite,
  addRequestToTool,
  createFlowWithRequest,
  createSuiteWithRequest,
  createToolWithRequest,
  flowPlaces,
  readableFlowSteps,
  removeAddedCall,
  removeAddedCase,
  removeAddedFlowStep,
} from "./useIn";

const req = (id: string, name: string) => ({ ...newRequest(), id, name, url: "https://api.example.test/users/{{id}}" });

describe("readableFlowSteps and addRequestToFlow", () => {
  it("reads an empty flow as readable and wires Start -> new step", () => {
    const empty = newFlow("Empty");
    const plan = readableFlowSteps(empty);
    expect(plan).toEqual({ readable: true, steps: [], end: { first: true } });

    const { flow, node } = addRequestToFlow(empty, "r1")!;
    expect(flow.nodes).toHaveLength(2);
    expect(flow.edges).toEqual([expect.objectContaining({ source: empty.nodes[0].id, sourceHandle: "next", target: node.id })]);
    expect(readableFlowSteps(flow).readable).toBe(true);
    expect(removeAddedFlowStep(flow, node.id).nodes).toHaveLength(1);
    expect(removeAddedFlowStep(flow, node.id).edges).toEqual([]);
  });

  it("inserts after a chosen step and rewires cleanly, and Undo restores original wires", () => {
    const base = newFlow("Linear");
    const s = base.nodes[0];
    const n1: RunRequestNode = { ...(newNode("run-request", { x: 340, y: 160 }) as RunRequestNode), id: "n1", requestId: "r1" };
    const n2: RunRequestNode = { ...(newNode("run-request", { x: 640, y: 160 }) as RunRequestNode), id: "n2", requestId: "r2" };
    const flow: Flow = {
      ...base,
      nodes: [s, n1, n2],
      edges: [newEdge(s.id, "next", "n1"), newEdge("n1", "passed", "n2")],
    };

    const plan = readableFlowSteps(flow, [], (id) => (id === "r1" ? req("r1", "First") : req("r2", "Second")));
    expect(plan.readable).toBe(true);
    if (plan.readable) {
      expect(plan.steps.map((x) => [x.stepNumber, x.nodeId, x.label])).toEqual([
        [1, "n1", "First"],
        [2, "n2", "Second"],
      ]);
      expect(plan.end).toEqual({ after: "n2" });
    }

    const { flow: inserted, node } = addRequestToFlow(flow, "r3", { after: "n1" })!;
    expect(inserted.edges.map((e) => `${e.source}:${e.sourceHandle}->${e.target}`)).toEqual([
      `${s.id}:next->n1`,
      `n1:passed->${node.id}`,
      `${node.id}:passed->n2`,
    ]);
    expect(readableFlowSteps(inserted).readable).toBe(true);
    expect(validateFlow(inserted, [], (id) => req(id, id)).filter((p) => p.level === "error")).toEqual([]);

    const undone = removeAddedFlowStep(inserted, node.id);
    expect(undone.nodes.map((n) => n.id)).toEqual([s.id, "n1", "n2"]);
    expect(undone.edges.map((e) => `${e.source}:${e.sourceHandle}->${e.target}`)).toEqual([
      `${s.id}:next->n1`,
      "n1:passed->n2",
    ]);
  });

  it("detects crossing branches as unreadable, offers no end, and adds only after a step", () => {
    const base = newFlow("Crossing");
    const s = base.nodes[0];
    const x: RunRequestNode = { ...(newNode("run-request", { x: 300, y: 160 }) as RunRequestNode), id: "x", requestId: "r1" };
    const cond = { ...newNode("if", { x: 560, y: 100 }), id: "cond" };
    const a: RunRequestNode = { ...(newNode("run-request", { x: 820, y: 100 }) as RunRequestNode), id: "a", requestId: "r1" };
    const c: RunRequestNode = { ...(newNode("run-request", { x: 1080, y: 160 }) as RunRequestNode), id: "c", requestId: "r1" };
    // X passed -> If; If true -> A -> C; If false -> C; X failed -> A (crossing!)
    const flow: Flow = {
      ...base,
      nodes: [s, x, cond, a, c],
      edges: [
        newEdge(s.id, "next", "x"),
        newEdge("x", "passed", "cond"),
        newEdge("cond", "true", "a"),
        newEdge("a", "passed", "c"),
        newEdge("cond", "false", "c"),
        newEdge("x", "failed", "a"),
      ],
    };

    expect(readableFlowSteps(flow)).toEqual({ readable: false });

    expect(flowPlaces(flow).end).toBeNull();
    expect(addRequestToFlow(flow, "r2")).toBeNull();
    const after = flowPlaces(flow).steps.map((x) => x.nodeId);
    expect(after).toEqual(["x", "a", "c"]);
    for (const id of after) {
      const { flow: next, node } = addRequestToFlow(flow, "r2", { after: id })!;
      expect(next.edges.some((e) => e.target === node.id && e.source === id)).toBe(true);
    }
  });

  it("handles nested If and Parallel with Join as readable", () => {
    const base = newFlow("Structured");
    const s = base.nodes[0];
    const par = { ...newNode("parallel"), id: "par" };
    const a: RunRequestNode = { ...(newNode("run-request") as RunRequestNode), id: "a", requestId: "r1" };
    const b: RunRequestNode = { ...(newNode("run-request") as RunRequestNode), id: "b", requestId: "r1" };
    const join = { ...newNode("join"), id: "join" };
    const flow: Flow = {
      ...base,
      nodes: [s, par, a, b, join],
      edges: [
        newEdge(s.id, "next", "par"),
        newEdge("par", "branches", "a"),
        newEdge("par", "branches", "b"),
        newEdge("a", "passed", "join"),
        newEdge("b", "passed", "join"),
      ],
    };
    const plan = readableFlowSteps(flow);
    expect(plan.readable).toBe(true);
    if (plan.readable) {
      expect(plan.end).toEqual({ after: "join" });
    }
    const { flow: appended, node } = addRequestToFlow(flow, "r2")!;
    expect(appended.edges.some((e) => e.source === "join" && e.target === node.id)).toBe(true);
    expect(readableFlowSteps(appended).readable).toBe(true);
  });

  const run = (id: string): RunRequestNode => ({ ...(newNode("run-request") as RunRequestNode), id, requestId: id });
  const made = (nodes: Flow["nodes"], edges: (start: string) => Flow["edges"]): Flow => {
    const base = newFlow("Ends");
    return { ...base, nodes: [base.nodes[0], ...nodes], edges: edges(base.nodes[0].id) };
  };
  const wires = (flow: Flow) => flow.edges.map((e) => `${flow.nodes.find((n) => n.id === e.source)!.type === "start" ? "start" : e.source}:${e.sourceHandle}->${e.target}`).sort();
  const end = { ...newNode("end-row"), id: "end" } as Flow["nodes"][number];

  it("puts a step at the end before the End row, and Undo gives the wires back", () => {
    const flow = made([run("a"), end], (start) => [newEdge(start, "next", "a"), newEdge("a", "passed", "end")]);
    const { flow: next, node } = addRequestToFlow(flow, "r2")!;
    expect(wires(next)).toEqual([`a:passed->${node.id}`, `${node.id}:passed->end`, "start:next->a"].sort());
    expect(wires(removeAddedFlowStep(next, node.id))).toEqual(wires(flow));
  });

  it("puts it before an End row that is the whole flow", () => {
    const flow = made([end], (start) => [newEdge(start, "next", "end")]);
    const { flow: next, node } = addRequestToFlow(flow, "r2")!;
    expect(wires(next)).toEqual([`${node.id}:passed->end`, `start:next->${node.id}`].sort());
  });

  it("follows the passed side when a failed side never comes back", () => {
    const flow = made([run("a"), run("b")], (start) => [newEdge(start, "next", "a"), newEdge("a", "failed", "b")]);
    expect(flowPlaces(flow).end).toEqual({ after: "a" });
  });

  it("offers no end where an If leaves two ends, or none", () => {
    const choose = { ...newNode("if"), id: "if" } as Flow["nodes"][number];
    const two = made([choose, run("a"), run("b")], (start) => [newEdge(start, "next", "if"), newEdge("if", "true", "a"), newEdge("if", "false", "b")]);
    expect(flowPlaces(two).end).toBeNull();
    const none = made([choose], (start) => [newEdge(start, "next", "if")]);
    expect(flowPlaces(none)).toEqual({ end: null, steps: [] });
    expect(addRequestToFlow(none, "r2")).toBeNull();
  });

  it("creates a new flow with Start -> Run request", () => {
    const { flow, node } = createFlowWithRequest(req("r1", "Get user"), "r1", ["Get user"], "p1");
    expect(flow.name).toBe("Get user 2");
    expect(flow.projectId).toBe("p1");
    expect(node.requestId).toBe("r1");
    expect(flow.edges).toHaveLength(1);
  });
});

describe("suites and tools", () => {
  it("adds and removes a linked case in a suite", () => {
    const s = newSuite("Checks");
    const { suite, testCase } = addRequestToSuite(s, req("r1", "Get user"), "r1");
    expect(testCase.request).toEqual({ kind: "linked", requestId: "r1", overrides: {} });
    expect(suite.cases).toHaveLength(1);
    expect(removeAddedCase(suite, testCase.id).cases).toHaveLength(0);
  });

  it("creates a new suite with a unique name and linked case", () => {
    const { suite, testCase } = createSuiteWithRequest(req("r1", "Get user"), "r1", ["Get user"], "p2");
    expect(suite.name).toBe("Get user 2");
    expect(suite.projectId).toBe("p2");
    expect(testCase.request).toEqual({ kind: "linked", requestId: "r1", overrides: {} });
  });

  it("adds and removes a call in a tool and creates a new tool", () => {
    const t = newTool("Lookup");
    const { tool, call } = addRequestToTool(t, req("r1", "Get user"), "r1");
    expect(tool.calls).toHaveLength(1);
    expect(call.requestId).toBe("r1");
    expect(removeAddedCall(tool, call.id).calls).toHaveLength(0);

    const created = createToolWithRequest(req("r1", "Get user"), "r1", null, ["Get user"], "p1");
    expect(created.tool.name).toBe("Get user 2");
    expect(created.tool.projectId).toBe("p1");
    expect(created.tool.calls[0].requestId).toBe("r1");
  });
});
