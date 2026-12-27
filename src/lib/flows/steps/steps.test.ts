import { describe, expect, it } from "vitest";
import { newRequest } from "../../defaults";
import { inlineScriptRunner } from "../../testing/scriptTestHelper";
import { newSuite, newTestCase } from "../../testing/suites";
import type { RequestDef } from "../../types";
import { runFlow } from "../engine";
import { newNode } from "../flows";
import type { FlowItems } from "../items";
import { tidyFlow } from "../layout";
import type { Flow, FlowNode, FlowOutput } from "../types";
import { validateFlow } from "../validate";
import { describeStep, describeStepEnd, editSteps, readSteps, stepTakeSuggestions, suggestSteps, writeSteps, type StepEdit } from "./index";

type NodeOf<T> = Extract<FlowNode, { type: T }>;

function node<T extends FlowNode["type"]>(id: string, type: T, settings?: Partial<NodeOf<T>>): NodeOf<T> {
  return { ...newNode(type), ...settings, id, position: { x: 45, y: 45 } } as NodeOf<T>;
}

const start = node("start", "start");
const wait = (id: string) => node(id, "wait", { ms: 0 });
const run = (id: string) => node(id, "run-request", { requestId: id });
const loop = (id: string) => node(id, "loop", { data: { name: "Rows", text: "city\nBirch\nAsh" } });
const wire = (source: string, sourceHandle: FlowOutput, target: string) => ({ source, sourceHandle, target });
const makeFlow = (nodes: FlowNode[], edges: ReturnType<typeof wire>[]): Flow => ({
  id: "f", name: "Fixture", description: "", nodes,
  edges: edges.map((edge, i) => ({ ...edge, id: `wire-${i}` })),
});
const request = (id: string, extra?: Partial<RequestDef>): RequestDef =>
  ({ ...newRequest(), id, name: `Request ${id}`, url: `https://steps.test/${id}`, ...extra });
const items: FlowItems = { suites: [], requests: [], findRequest: (id) => id ? request(id) : null };

function roundtrip(flow: Flow): Flow {
  const read = readSteps(flow);
  if (!read.editable) throw new Error(read.why);
  return writeSteps(flow, read);
}

function editOk(flow: Flow, edit: StepEdit) {
  const result = editSteps(flow, edit, items);
  if (!result.ok) throw new Error(result.why);
  expect(roundtrip(result.flow)).toEqual(result.flow);
  expect(validateFlow(result.flow, items.suites, items.findRequest).filter((problem) => problem.level === "error")).toEqual([]);
  return result;
}

function target(flow: Flow, id: string, handle: FlowOutput) {
  return flow.edges.find((edge) => edge.source === id && edge.sourceHandle === handle)?.target;
}

function basic() {
  return makeFlow([start, run("a"), wait("b"), wait("c")], [
    wire("start", "next", "a"), wire("a", "passed", "b"), wire("b", "next", "c"),
  ]);
}

describe("read-only outlines", () => {
  it.each([
    [1, [start, node("another", "start")], []],
    [1, [start, node("clock", "schedule"), wait("a")], [wire("start", "next", "a")]],
    [1, [wait("a")], []],
    [2, [start, wait("a")], []],
    [3, [start, wait("a"), wait("b")], [wire("start", "next", "a"), wire("start", "next", "b")]],
    [4, [start, wait("a"), wait("b")], [wire("start", "next", "a"), wire("a", "next", "b"), wire("b", "next", "a")]],
    [5, [start, run("x"), node("if", "if"), wait("a"), wait("c")], [
      wire("start", "next", "x"), wire("x", "passed", "if"), wire("x", "failed", "a"), wire("if", "true", "a"),
      wire("if", "false", "c"), wire("a", "next", "c"),
    ]],
    [6, [start, node("p", "parallel"), wait("a"), wait("b"), node("j", "join"), node("k", "join")], [
      wire("start", "next", "p"), wire("p", "branches", "a"), wire("p", "branches", "b"),
      wire("a", "next", "j"), wire("b", "next", "k"),
    ]],
    [7, [start, loop("loop"), wait("a"), wait("b")], [
      wire("start", "next", "loop"), wire("loop", "row", "a"), wire("loop", "done", "b"), wire("a", "next", "b"),
    ]],
  ] as const)("explains rule %s with a numbered outline", (rule, nodes, edges) => {
    const read = readSteps(makeFlow([...nodes], [...edges]));
    expect(read).toMatchObject({ editable: false, rule, why: expect.stringMatching(/^[A-Z].+\.$/) });
    if (read.editable) return;
    const listed = read.outline.filter((entry) => entry.kind === "step");
    expect(new Set(listed.map((entry) => entry.nodeId)).size).toBe(listed.length);
    if (rule === 2) expect(listed).toEqual([expect.objectContaining({ nodeId: "a", disconnected: true })]);
    if (rule === 4 || rule === 5 || rule === 7) {
      expect(read.outline).toContainEqual(expect.objectContaining({ kind: "reference", text: expect.stringMatching(/^Continues at step \d+$/) }));
    }
  });

  it("explains a wire that cannot be represented by any step output", () => {
    const flow = basic();
    flow.edges.push({ id: "invalid", ...wire("b", "passed", "c") });
    expect(readSteps(flow)).toMatchObject({
      editable: false, why: "A wire points to a missing step or leaves an unavailable output.",
    });
  });
});

describe("writing steps", () => {
  it("preserves a schedule-only entry, notes, edge IDs and interleaved branch order", () => {
    const flow = makeFlow([node("clock", "schedule"), node("p", "parallel"), node("j", "join"), run("a"), run("b"), node("note", "note")], [
      wire("p", "branches", "b"), wire("a", "passed", "j"), wire("clock", "next", "p"), wire("p", "branches", "a"), wire("b", "passed", "j"),
    ]);
    expect(roundtrip(flow)).toEqual(flow);
  });

  it("keeps an unwired loop side distinct from a direct loop-back", () => {
    const flow = makeFlow([start, loop("l"), node("test", "if")], [
      wire("start", "next", "l"), wire("l", "row", "test"), wire("test", "true", "l"),
    ]);
    expect(readSteps(flow)).toMatchObject({
      editable: true, steps: { blocks: [{ each: { blocks: [{ then: { then: "loop-back" }, otherwise: { then: "end" } }] } }] },
    });
    expect(roundtrip(flow)).toEqual(flow);
  });

  it("keeps the open passed side when only the failed side reaches an outer meeting", () => {
    const flow = makeFlow([start, node("check", "if"), run("a"), run("b"), wait("c")], [
      wire("start", "next", "check"), wire("check", "true", "a"), wire("check", "false", "b"),
      wire("a", "failed", "c"), wire("b", "passed", "c"),
    ]);
    expect(roundtrip(flow)).toEqual(flow);
  });

  it("finds the first shared step even when a shortcut reaches a later node first", () => {
    const flow = makeFlow([start, node("head", "if"), node("split", "if"), wait("first"), wait("later")], [
      wire("start", "next", "head"), wire("head", "true", "split"), wire("head", "false", "first"),
      wire("split", "true", "later"), wire("split", "false", "first"), wire("first", "next", "later"),
    ]);
    expect(readSteps(flow)).toMatchObject({ editable: false, rule: 5 });
  });
});

describe("edits", () => {
  it("adds the first step for all triggers and gives it its own position", () => {
    const flow = basic();
    flow.nodes.push(node("clock", "schedule"));
    flow.edges.push({ id: "clock-wire", ...wire("clock", "next", "a") });
    const result = editOk(flow, { kind: "add", place: { kind: "first" }, node: wait("n") });
    expect(result.focus).toBe("n");
    expect(target(result.flow, "start", "next")).toBe("n");
    expect(target(result.flow, "clock", "next")).toBe("n");
    expect(target(result.flow, "n", "next")).toBe("a");
    expect(result.flow.nodes.slice(0, flow.nodes.length)).toEqual(flow.nodes);
    expect(result.flow.nodes.at(-1)?.position.x).toBeGreaterThan(start.position.x);
  });

  it("inserts into passed, failed and branch ends using the selected wire", () => {
    const base = editOk(basic(), { kind: "add", place: { kind: "after", nodeId: "a" }, node: wait("n") }).flow;
    expect(target(base, "a", "failed")).toBeUndefined();
    expect(target(base, "n", "next")).toBe("b");
    const ifFlow = editOk(base, { kind: "add-if", place: { kind: "after", nodeId: "n" }, node: node("if", "if"), first: wait("x") }).flow;
    const withBranch = editOk(ifFlow, { kind: "add", place: { kind: "after", nodeId: "x" }, node: wait("y") }).flow;
    expect(target(withBranch, "if", "false")).toBe("b");
    expect(target(withBranch, "y", "next")).toBe("b");
    const failed = editOk(withBranch, { kind: "add", place: { kind: "side", nodeId: "a", output: "failed" }, node: wait("f") }).flow;
    expect(target(failed, "a", "failed")).toBe("f");
    expect(target(failed, "f", "next")).toBeUndefined();
  });

  it("uses the tidy layout for a new tail without moving an existing node", () => {
    const flow = tidyFlow(basic());
    const result = editOk(flow, { kind: "add", place: { kind: "after", nodeId: "c" }, node: wait("n") });
    expect(result.flow.nodes.slice(0, 4)).toEqual(flow.nodes);
    expect(result.flow.nodes.at(-1)?.position).toEqual(tidyFlow(result.flow).nodes.at(-1)?.position);
  });

  it("adds after a whole If, including an output that skipped the row", () => {
    const flow = makeFlow([start, loop("l"), node("test", "if"), wait("yes")], [
      wire("start", "next", "l"), wire("l", "row", "test"), wire("test", "true", "yes"),
    ]);
    const edited = editOk(flow, { kind: "add", place: { kind: "after", nodeId: "test" }, node: wait("n") }).flow;
    expect(target(edited, "test", "false")).toBe("n");
    expect(target(edited, "yes", "next")).toBe("n");
  });

  it("adds after a Parallel without a Join, then adds a branch and deletes the block", () => {
    const flow = makeFlow([start, node("p", "parallel"), wait("a"), wait("b")], [
      wire("start", "next", "p"), wire("p", "branches", "a"), wire("p", "branches", "b"),
    ]);
    const added = editOk(flow, { kind: "add", place: { kind: "after", nodeId: "p" }, node: wait("n") }).flow;
    const join = added.nodes.find((candidate) => candidate.type === "join")!;
    expect(target(added, "a", "next")).toBe(join.id);
    expect(target(added, join.id, "passed")).toBe("n");
    const branched = editOk(added, { kind: "branch", nodeId: "p", node: wait("c") }).flow;
    expect(target(branched, "c", "next")).toBe(join.id);
    const deleted = editOk(branched, { kind: "delete", nodeId: "p" });
    expect(deleted.dropped).toEqual(["Removed 4 nested steps."]);
    expect(target(deleted.flow, "start", "next")).toBe("n");
  });

  it("adds an If and deletes its owned steps, preserving the meeting step", () => {
    const base = basic();
    const added = editOk(base, { kind: "add-if", place: { kind: "after", nodeId: "a" }, node: node("if", "if"), first: wait("x") }).flow;
    const deleted = editOk(added, { kind: "delete", nodeId: "if" });
    expect(deleted.dropped).toEqual(["Removed 1 nested step."]);
    expect(deleted.focus).toBe("b");
    expect(deleted.flow).toEqual(base);
  });

  it("moves a whole If with its branch while rewiring its original meeting", () => {
    const flow = editOk(basic(), { kind: "add-if", place: { kind: "after", nodeId: "a" }, node: node("if", "if"), first: wait("x") }).flow;
    const moved = editOk(flow, { kind: "move", nodeId: "if", place: { kind: "after", nodeId: "b" } }).flow;
    expect(target(moved, "a", "passed")).toBe("b");
    expect(target(moved, "b", "next")).toBe("if");
    expect(target(moved, "x", "next")).toBe("c");
    expect(moved.nodes).toEqual(flow.nodes);
  });

  it("adds a loop and drops a capture when its source is moved or deleted", () => {
    const added = editOk(basic(), {
      kind: "add-loop", place: { kind: "after", nodeId: "a" }, first: run("inside"),
      node: { ...loop("l"), captures: [{ id: "city", label: "City", path: "json.city", sourceNodeId: "inside" }] },
    }).flow;
    expect(target(added, "l", "done")).toBe("b");
    const moved = editOk(added, { kind: "move", nodeId: "inside", place: { kind: "after", nodeId: "b" } });
    expect(moved.dropped).toEqual(['Removed loop capture "City".']);
    expect(target(moved.flow, "l", "row")).toBeUndefined();
    const deleted = editOk(added, { kind: "delete", nodeId: "inside" });
    expect(deleted.dropped).toEqual(moved.dropped);
    const loopDeleted = editOk(added, { kind: "delete", nodeId: "l" });
    expect(loopDeleted.dropped).toEqual(["Removed 1 nested step.", 'Removed loop capture "City".']);
    expect(loopDeleted.flow).toEqual(basic());
  });

  it("wraps consecutive steps in If or Loop and retains the next step", () => {
    const conditional = editOk(basic(), { kind: "wrap", nodeIds: ["a", "b"], node: node("if", "if") }).flow;
    expect(target(conditional, "if", "true")).toBe("a");
    expect(target(conditional, "if", "false")).toBe("c");
    const repeating = editOk(basic(), { kind: "wrap", nodeIds: ["a", "b"], node: loop("l") }).flow;
    expect(target(repeating, "l", "row")).toBe("a");
    expect(target(repeating, "l", "done")).toBe("c");
    expect(target(repeating, "b", "next")).toBe("l");
  });

  it("sets a side and swaps If sides, refusing a crossing or detached step", () => {
    const flow = editOk(basic(), { kind: "add-if", place: { kind: "after", nodeId: "a" }, node: node("if", "if"), first: wait("x") }).flow;
    const withFail = editOk(flow, { kind: "change-side", nodeId: "a", output: "failed", target: "b" }).flow;
    const swapped = editOk(withFail, { kind: "swap-sides", nodeId: "if" }).flow;
    expect(target(swapped, "if", "true")).toBe("b");
    expect(target(swapped, "if", "false")).toBe("x");
    expect(editSteps(swapped, { kind: "change-side", nodeId: "a", output: "failed", target: "x" }, items)).toMatchObject({ ok: false, flow: swapped });
  });

  it("adds Parallel branches and a disabled schedule, and changes settings without wires", () => {
    const flow = basic();
    const parallel = editOk(flow, {
      kind: "add-parallel", place: { kind: "after", nodeId: "b" }, node: node("p", "parallel"), branches: [wait("x"), wait("y")],
    }).flow;
    expect(parallel.edges.filter((edge) => edge.source === "p").map((edge) => edge.target)).toEqual(["x", "y"]);
    const scheduled = editOk(parallel, { kind: "schedule", node: node("clock", "schedule") }).flow;
    expect(scheduled.nodes.at(-1)).toMatchObject({ enabled: false });
    expect(target(scheduled, "clock", "next")).toBe("a");
    const retried = editOk(scheduled, { kind: "retry", nodeId: "a", retry: { times: 2, delayMs: 0 } }).flow;
    const values = editOk(retried, { kind: "values", nodeId: "a", settings: { takes: [{ name: "city", value: "Birch" }] } }).flow;
    const checked = editOk(values, { kind: "checks", nodeId: "a", assertions: [{ id: "check", enabled: true, source: "status", property: "", op: "eq", expected: "200" }] }).flow;
    expect(checked.edges).toEqual(scheduled.edges);
    expect(checked.nodes[1]).toMatchObject({ retry: { times: 2 }, takes: [{ name: "city" }], assertions: [{ id: "check" }] });
  });

  it("refuses to wire after End row and keeps all original data", () => {
    const flow = makeFlow([start, node("end", "end-row")], [wire("start", "next", "end")]);
    expect(editSteps(flow, { kind: "add", place: { kind: "after", nodeId: "end" }, node: wait("n") }, items))
      .toEqual({ ok: false, flow, why: "This step ends the path." });
  });

  it("leaves a loop body empty instead of self-wiring when deleting or moving its last loop-back step", () => {
    const flow = makeFlow([start, loop("l"), run("a"), wait("done")], [
      wire("start", "next", "l"), wire("l", "row", "a"), wire("a", "passed", "l"), wire("l", "done", "done"),
    ]);
    const deleted = editOk(flow, { kind: "delete", nodeId: "a" });
    expect(target(deleted.flow, "l", "row")).toBeUndefined();
    const moved = editOk(flow, { kind: "move", nodeId: "a", place: { kind: "after", nodeId: "done" } });
    expect(target(moved.flow, "l", "row")).toBeUndefined();
    expect(target(moved.flow, "done", "next")).toBe("a");
  });

  it("allocates unique IDs across undo and a subsequent edit", () => {
    const flow = makeFlow([start, node("p", "parallel"), wait("a"), wait("b")], [
      wire("start", "next", "p"), wire("p", "branches", "a"), wire("p", "branches", "b"),
    ]);
    const first = editOk(flow, { kind: "add", place: { kind: "after", nodeId: "p" }, node: wait("n1") });
    const second = editOk(flow, { kind: "add", place: { kind: "after", nodeId: "p" }, node: wait("n2") });
    const join1 = first.flow.nodes.find((candidate) => candidate.type === "join")!;
    const join2 = second.flow.nodes.find((candidate) => candidate.type === "join")!;
    expect(join2.id).not.toBe(join1.id);
  });
});

function random(seed: number) {
  let value = seed;
  return (max: number) => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return Math.floor((value / 2 ** 32) * max);
  };
}

function generated(seed: number) {
  const pick = random(seed);
  const nodes: FlowNode[] = [start];
  const edges: ReturnType<typeof wire>[] = [];
  let count = 0;
  const put = <T extends FlowNode["type"]>(type: T, settings?: Partial<NodeOf<T>>) => {
    const made = node(`n${count++}`, type, settings);
    nodes.push(made);
    return made.id;
  };
  const connect = (source: string, output: FlowOutput, to: string | null) => {
    if (to !== null) edges.push(wire(source, output, to));
  };
  const send = (to: string | null) => {
    const id = `n${count}`;
    put("run-request", { requestId: id });
    connect(id, "passed", to);
    return id;
  };
  // Construct a structured graph from the continuation backwards, independent of the Steps model.
  const finish = send(null);
  const each = put("loop", { data: loop("fixture").data });
  connect(each, "done", finish);
  const inside = send(each);
  connect(inside, "failed", pick(2) ? each : null);
  const predicate = put("if", { condition: { source: "variable", property: "route", op: "eq", expected: "yes" } });
  connect(predicate, "true", inside);
  connect(predicate, "false", pick(2) ? each : null);
  connect(each, "row", predicate);

  const join = put("join");
  const passed = send(each);
  const failed = pick(2) ? send(each) : each;
  connect(join, "passed", passed);
  connect(join, "failed", failed);
  const parallel = put("parallel");
  const inner = put("parallel");
  const innerJoin = put("join");
  connect(innerJoin, "passed", join);
  connect(innerJoin, "failed", pick(2) ? join : null);
  const innerA = send(innerJoin);
  const innerB = send(innerJoin);
  connect(inner, "branches", innerA);
  if (pick(2)) connect(inner, "branches", innerB);
  else nodes.splice(nodes.findIndex((n) => n.id === innerB), 1);
  if (!nodes.some((n) => n.id === innerB)) edges.splice(edges.findIndex((e) => e.source === innerB), 1);
  const topRun = send(join);
  const split = put("if", { condition: { source: "variable", property: "route", op: "eq", expected: "yes" } });
  connect(split, "true", topRun);
  connect(split, "false", join);
  const handled = send(split);
  connect(handled, "failed", pick(2) ? join : send(join));
  if (pick(2)) {
    connect(parallel, "branches", inner);
    connect(parallel, "branches", handled);
  } else {
    connect(parallel, "branches", handled);
    connect(parallel, "branches", inner);
  }

  connect(start.id, "next", parallel);
  for (let i = 0; i < 1 + pick(3); i++) connect(put("schedule"), "next", parallel);
  return makeFlow(nodes, edges);
}

async function trace(flow: Flow, fail: string | null, route: string, trigger?: string) {
  const requests: string[] = [];
  const result = await runFlow(flow, {
    ...items, entryNodeId: trigger, trigger, envVars: { route }, scripts: inlineScriptRunner,
    signal: new AbortController().signal,
    send: async (req) => {
      requests.push(`${req.method} ${req.url}`);
      const status = req.url.endsWith(`/${fail}`) ? 500 : 200;
      return {
        ok: true, request: req, sentAt: "2026-01-01T00:00:00Z",
        response: { status, statusText: "", headers: [], body: "{}", sizeBytes: 2, durationMs: 0 },
      };
    },
  });
  return {
    requests, end: result.end,
    route: result.stepList.map(({ nodeId, status, output, nextNodeId, rowResult }) => ({ nodeId, status, output, nextNodeId, rowResult })),
  };
}

it("round-trips seeded graphs and preserves real engine traffic on every request failure", async () => {
  for (let seed = 1; seed <= 24; seed++) {
    const flow = generated(seed);
    const written = roundtrip(flow);
    expect(written, `seed ${seed}`).toEqual(flow);
    const failures = [null, ...flow.nodes.filter((node) => node.type === "run-request").map((node) => node.id)];
    for (const fail of failures) for (const route of ["yes", "no"]) {
      const trigger = seed % 2 ? flow.nodes.find((node) => node.type === "schedule")?.id : undefined;
      expect(await trace(written, fail, route, trigger)).toEqual(await trace(flow, fail, route, trigger));
    }
  }
}, 9_000);

it("keeps seeded edit sequences valid, readable and reversible from their old value", async () => {
  for (let seed = 1; seed <= 15; seed++) {
    const pick = random(seed * 13);
    let current = generated(seed);
    for (let n = 0; n < 15; n++) {
      const before = current;
      const snapshot = structuredClone(before);
      const id = `edit-${seed}-${n}`;
      const anchor = current.nodes.filter((node) => node.type === "wait" || node.type === "run-request");
      const selected = anchor[pick(anchor.length)];
      const place = { kind: "first" } as const;
      const actions: StepEdit[] = [
        { kind: "add", place, node: wait(id) },
        { kind: "add", place: { kind: "after", nodeId: selected.id }, node: wait(id) },
        { kind: "delete", nodeId: selected.id },
        { kind: "move", place, nodeId: selected.id },
        { kind: "wrap", nodeIds: [selected.id], node: node(id, "if") },
        { kind: "add-if", place, node: node(id, "if"), first: wait(`${id}-child`) },
      ];
      const result = editSteps(current, actions[pick(actions.length)], items);
      expect(before).toEqual(snapshot);
      if (result.ok) {
        current = result.flow;
        const written = roundtrip(current);
        expect(written).toEqual(current);
        expect(validateFlow(current, items.suites, items.findRequest).filter((p) => p.level === "error")).toEqual([]);
        const fail = n % 2 === 0 ? selected.id : null;
        expect(await trace(written, fail, "yes")).toEqual(await trace(current, fail, "yes"));
      } else {
        expect(result.flow).toBe(before);
        expect(result.why.length).toBeGreaterThan(0);
      }
    }
  }
}, 9_000);

it("describes chips and values, and supplies the existing name and value hints", () => {
  const nodeA = { ...run("a"), keeps: [{ id: "keep", name: "city", path: "json.city" }] };
  const nodeB = { ...run("b"), takes: [{ name: "city", value: "{{city}}" }] };
  const flow = makeFlow([start, nodeA, nodeB], [wire("start", "next", "a"), wire("a", "passed", "b")]);
  const library = { ...items, findRequest: (id: string) => request(id, { url: "https://steps.test/{{city}}" }) };
  expect(describeStep(nodeA, library).details[0]).toMatchObject({ label: "Keep json.city as {{city}}" });
  expect(describeStep(nodeB, library).main.parts).toContainEqual({ kind: "value", text: "{{city}}", name: "city" });
  expect(describeStepEnd("end", { inLoop: true, output: "false" })?.parts[0].text).toBe("Otherwise skip the row");
  expect(stepTakeSuggestions(flow, nodeB, library, { env: "x" })).toEqual({ names: ["city"], values: ["{{city}}", "{{env}}"] });
});

it("reads as plain English for deleted targets, unnamed items, empty paths, and blank takes", () => {
  const textOf = (parts: { text: string }[]) => parts.map((part) => part.text).join("");
  const sparse: FlowItems = {
    suites: [{ ...newSuite(""), id: "blank-suite", cases: [{ ...newTestCase(), id: "blank-case", name: "" }] }],
    requests: [],
    findRequest: (id) => (id === "unnamed" ? request("unnamed", { name: "" }) : null),
  };
  expect(textOf(describeStep(node("r1", "run-request", { requestId: "missing" }), sparse).main.parts)).toBe("Send Deleted request");
  expect(textOf(describeStep(node("r2", "run-request", { requestId: "unnamed" }), sparse).main.parts)).toBe("Send Untitled request");
  expect(textOf(describeStep(node("s1", "run-suite", { suiteId: "missing" }), sparse).main.parts)).toBe("Run suite Deleted suite");
  expect(textOf(describeStep(node("c1", "run-case", { suiteId: "missing", caseId: "missing" }), sparse).main.parts)).toBe("Run case Deleted case");
  expect(textOf(describeStep(node("i1", "if", { condition: { source: "json", property: "", op: "eq", expected: "200" } }), sparse).main.parts)).toBe("If a JSON path equals 200");
  const checkStep = describeStep(node("r3", "run-request", {
    requestId: "unnamed",
    assertions: [{ id: "a1", enabled: true, source: "json", property: "", op: "eq", expected: "ok" }],
    takes: [{ name: "", value: "" }, { name: "city", value: "{{city}}" }],
  }), sparse);
  expect(textOf(checkStep.main.parts)).toBe("Send Untitled request with city set to {{city}}");
  expect(textOf(checkStep.details[0].parts)).toBe("Check a JSON path equals ok");
});

it("suggests fixed commands, saved items and prefilled variable templates within 20 ms", () => {
  const flow = basic();
  const context = { flow, afterNodeId: "a", envVars: { city: "Birch" } };
  const requests = Array.from({ length: 500 }, (_, n) => {
    const id = `item-${n}`;
    const def = request(id, { name: n === 478 ? "Find city" : `Order number ${n}`, url: "https://steps.test/{{city}}" });
    return { id, path: ["Fixtures"], request: def, isExample: false };
  });
  const suites = Array.from({ length: 50 }, (_, n) => ({ ...newSuite(`Nightly suite ${n}`), cases: [newTestCase()] }));
  const byId = new Map(requests.map((item) => [item.id, item.request]));
  const library = { requests, suites, findRequest: (id: string) => byId.get(id) ?? null };
  expect(suggestSteps("wait 5 s", library)).toEqual([{ kind: "step", type: "wait", label: "Wait 5 s", ms: 5000 }]);
  expect(suggestSteps("if step 1 failed", library, context)).toEqual([{ kind: "outcome", label: "If step 1 failed", nodeId: "a", output: "failed" }]);
  expect(suggestSteps("if step 2 failed", library, context)).toEqual([]);
  expect(suggestSteps("nightly suite 2", library)[0]).toMatchObject({ kind: "suite", suiteId: suites[2].id });
  const samples: number[] = [];
  for (let i = 0; i < 11; i++) {
    const before = performance.now();
    const suggestions = suggestSteps("find city", library, context);
    samples.push(performance.now() - before);
    expect(suggestions[0]).toMatchObject({ kind: "request", requestId: "item-478", takes: [{ name: "city", value: "{{city}}" }] });
  }
  expect(samples.slice(1).sort((a, b) => a - b)[5]).toBeLessThan(20);
});
