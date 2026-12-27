import { describe, expect, it } from "vitest";
import { newRequest } from "../defaults";
import type { FlowItems } from "./items";
import { newEdge, newFlow, newNode } from "./flows";
import { loopRowIndices, usesLoopSettings, withLoopRows } from "./loopRows";
import { loopColumnUsage } from "./loopSettings";
import type { Flow, FlowNode, LoopNode } from "./types";

describe("loop rows", () => {
  it("uses every row when none are saved, and the saved ranges otherwise", () => {
    expect(loopRowIndices({}, 3)).toEqual([0, 1, 2]);
    expect(loopRowIndices({ rows: [[0, 0], [2, 5]] }, 4)).toEqual([0, 2, 3]);
  });

  it("saves nothing when every row is selected", () => {
    const data = { name: "a.csv", text: "id\n1\n2", delayMs: 100 };
    expect(withLoopRows(data, new Set([0, 1]), 2)).toEqual(data);
    expect(withLoopRows(data, new Set([1]), 2)).toEqual({ ...data, rows: [[1, 1]] });
  });

  it("knows when a Loop needs the newer file format", () => {
    expect(usesLoopSettings(null)).toBe(false);
    expect(usesLoopSettings({ name: "a", text: "" })).toBe(false);
    expect(usesLoopSettings({ name: "a", text: "", delayMs: 1 })).toBe(true);
  });
});

describe("loopColumnUsage", () => {
  it("sorts the placeholders of Run request steps inside the loop", () => {
    const req = { ...newRequest(), id: "r1", url: "https://x/{{id}}/{{token}}/{{role}}/{{ghost}}" };
    const outside = { ...newRequest(), id: "r2", url: "https://x/{{other}}" };
    const loop = { ...newNode("loop"), data: { name: "a.csv", text: "id,note,other\n1,a,b" } } as LoopNode;
    const inside = { ...newNode("run-request"), requestId: "r1" } as FlowNode;
    const after = { ...newNode("run-request"), requestId: "r2" } as FlowNode;
    const setRole = { ...newNode("set-var"), name: "role", value: "x" } as FlowNode;
    const base = newFlow("F");
    const flow: Flow = { ...base, nodes: [...base.nodes, loop, inside, after, setRole], edges: [newEdge(loop.id, "row", inside.id), newEdge(loop.id, "done", after.id)] };
    const items: FlowItems = { suites: [], requests: [], findRequest: (id) => (id === "r1" ? req : id === "r2" ? outside : null) };
    const u = loopColumnUsage(flow, loop, items, { token: "t" });
    expect(u.fromColumns).toEqual(["id"]);
    expect(u.fromEnvOrFlow).toEqual(["token", "role"]);
    expect(u.unresolved).toEqual(["ghost"]);
    expect(u.unusedColumns).toEqual(["note", "other"]);
    expect(u.requestSteps).toBe(1);
  });

  it("treats kept variables as flow variables and accounts for step takes", () => {
    const req = { ...newRequest(), id: "r1", url: "https://x/{{city}}/{{local}}?q={{q}}" };
    const loop = { ...newNode("loop"), data: { name: "a.csv", text: "csvVal\n1" } } as LoopNode;
    const before = { ...newNode("run-request"), type: "run-request", requestId: "r1", retry: { times: 0, delayMs: 0 }, keeps: [{ id: "k1", path: "$.city", name: "city" }] } as FlowNode;
    const inside = { ...newNode("run-request"), type: "run-request", requestId: "r1", retry: { times: 0, delayMs: 0 }, takes: [{ name: "local", value: "{{csvVal}}" }] } as FlowNode;
    const base = newFlow("F");
    const flow: Flow = { ...base, nodes: [...base.nodes, before, loop, inside], edges: [newEdge(before.id, "passed", loop.id), newEdge(loop.id, "row", inside.id)] };
    const items: FlowItems = { suites: [], requests: [], findRequest: (id) => (id === "r1" ? req : null) };
    const u = loopColumnUsage(flow, loop, items, {});
    expect(u.fromColumns).toEqual(["csvVal"]);
    expect(u.fromEnvOrFlow).toEqual(["city"]);
    expect(u.unresolved).toEqual(["q"]);
  });
});
