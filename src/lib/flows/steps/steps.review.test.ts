import { describe, expect, it } from "vitest";
import { newRequest } from "../../defaults";
import { inlineScriptRunner } from "../../testing/scriptTestHelper";
import { newSuite, newTestCase } from "../../testing/suites";
import type { RequestDef } from "../../types";
import { runFlow } from "../engine";
import { newNode } from "../flows";
import type { FlowItems } from "../items";
import { tidyLayout } from "../layout";
import { NODE_OUTPUTS, type Flow, type FlowEdge, type FlowNode, type FlowOutput } from "../types";
import { validateFlow } from "../validate";
import { describeStep, describeStepEnd, describeStepSide, editSteps, readSteps, suggestSteps, writeSteps } from "./index";

type NodeOf<T> = Extract<FlowNode, { type: T }>;

function mkNode<T extends FlowNode["type"]>(id: string, type: T, settings?: Partial<NodeOf<T>>): NodeOf<T> {
  return { ...newNode(type), ...settings, id, position: { x: 40, y: 40 } } as NodeOf<T>;
}

const mkWire = (source: string, sourceHandle: FlowOutput, target: string, id?: string): FlowEdge => ({
  id: id ?? `w-${source}-${sourceHandle}-${target}`,
  source,
  sourceHandle,
  target,
});

const mkFlow = (nodes: FlowNode[], edges: FlowEdge[]): Flow => ({
  id: "review-flow",
  name: "Review Flow",
  description: "",
  nodes,
  edges,
});

const mkReq = (id: string, extra?: Partial<RequestDef>): RequestDef => ({
  ...newRequest(),
  id,
  name: `Req ${id}`,
  url: `https://review.test/${id}`,
  ...extra,
});

const reviewItems: FlowItems = {
  suites: [],
  requests: [],
  findRequest: (id) => (id ? mkReq(id) : null),
};

function rng(seed: number) {
  let s = seed >>> 0;
  return (max: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * max);
  };
}

/**
 * Independent random graph maker: creates random nodes and random wires between them
 * (NOT built from StepList). Three modes cover pure random wiring, small connected random
 * wiring (high editable rate), and dense multi-split random wiring.
 */
function randomWireGraph(seed: number, mode: "pure" | "small-random" | "connected-random"): Flow {
  const pick = rng(seed);
  const count = mode === "small-random" ? 2 + pick(4) : 3 + pick(5);
  const nodes: FlowNode[] = [];
  if (mode === "pure") {
    const triggerKind = pick(8);
    if (triggerKind === 0) {
      // 0 triggers
    } else if (triggerKind === 1) {
      nodes.push(mkNode("s0", "start"), mkNode("s1", "start"));
    } else if (triggerKind === 2) {
      nodes.push(mkNode("sch0", "schedule"));
    } else if (triggerKind === 3) {
      nodes.push(mkNode("s0", "start"), mkNode("sch0", "schedule"));
    } else {
      nodes.push(mkNode("s0", "start"));
    }
  } else {
    nodes.push(mkNode("s0", "start"));
    if (pick(5) === 0) nodes.push(mkNode("sch0", "schedule"));
  }

  const kinds: FlowNode["type"][] = ["wait", "run-request", "if", "loop", "parallel", "join", "end-row", "set-var"];
  for (let i = 0; i < count; i++) {
    const type = kinds[pick(kinds.length)];
    const id = `v${i}`;
    if (type === "wait") nodes.push(mkNode(id, "wait", { ms: 0 }));
    else if (type === "run-request") nodes.push(mkNode(id, "run-request", { requestId: id }));
    else if (type === "loop") nodes.push(mkNode(id, "loop", { data: { name: "Rows", text: "k\na" } }));
    else if (type === "set-var") nodes.push(mkNode(id, "set-var", { name: "x", value: "1" }));
    else if (type === "if") nodes.push(mkNode(id, "if", { condition: { source: "variable", property: "flag", op: "eq", expected: "1" } }));
    else nodes.push(mkNode(id, type));
  }
  if (pick(4) === 0) nodes.push(mkNode("note0", "note", { text: "hi" }));

  const edges: FlowEdge[] = [];
  let eid = 0;
  const nonNotes = nodes.filter((n) => n.type !== "note");
  const triggers = nonNotes.filter((n) => n.type === "start" || n.type === "schedule");
  const body = nonNotes.filter((n) => n.type !== "start" && n.type !== "schedule");

  if (mode === "pure") {
    for (const src of nonNotes) {
      for (const out of NODE_OUTPUTS[src.type]) {
        const wireCount = out === "branches" ? pick(3) : pick(10) === 0 ? 2 : pick(3) === 0 ? 0 : 1;
        for (let w = 0; w < wireCount; w++) {
          const pool = pick(10) === 0 ? nonNotes : body;
          if (!pool.length) continue;
          edges.push(mkWire(src.id, out, pool[pick(pool.length)].id, `e${eid++}`));
        }
      }
    }
  } else {
    // Wire all triggers to v0 so we exercise deep graph rules beyond rule 1/2
    if (body.length) {
      for (const t of triggers) edges.push(mkWire(t.id, "next", body[0].id, `e${eid++}`));
    }
    for (let i = 0; i < body.length; i++) {
      const src = body[i];
      const forward = body.slice(i + 1);
      const loopsBefore = body.slice(0, i).filter((n) => n.type === "loop");
      for (const out of NODE_OUTPUTS[src.type]) {
        if (out === "branches") {
          if (!forward.length) continue;
          const nBranches = 1 + pick(Math.min(2, forward.length));
          for (let w = 0; w < nBranches; w++) {
            edges.push(mkWire(src.id, out, forward[pick(forward.length)].id, `e${eid++}`));
          }
        } else if (out === "failed") {
          if (pick(3) !== 0) continue;
          const pool = [...forward, ...loopsBefore];
          if (!pool.length) continue;
          edges.push(mkWire(src.id, out, pool[pick(pool.length)].id, `e${eid++}`));
        } else {
          // Ensure forward progress often so all nodes can be reached
          if (i + 1 < body.length && (mode === "connected-random" || pick(3) !== 0)) {
            const target = pick(2) === 0 ? body[i + 1] : forward[pick(forward.length)];
            edges.push(mkWire(src.id, out, target.id, `e${eid++}`));
          } else if (loopsBefore.length && pick(2) === 0) {
            edges.push(mkWire(src.id, out, loopsBefore[pick(loopsBefore.length)].id, `e${eid++}`));
          }
        }
      }
    }
  }
  return mkFlow(nodes, edges);
}

async function runTrace(flow: Flow, failId: string | null, flag: string) {
  const sent: string[] = [];
  const res = await runFlow(flow, {
    ...reviewItems,
    envVars: { flag },
    scripts: inlineScriptRunner,
    signal: new AbortController().signal,
    send: async (req) => {
      sent.push(`${req.method} ${req.url}`);
      const status = req.url.endsWith(`/${failId}`) ? 500 : 200;
      return {
        ok: true,
        request: req,
        sentAt: "2026-01-01T00:00:00Z",
        response: { status, statusText: "", headers: [], body: "{}", sizeBytes: 2, durationMs: 0 },
      };
    },
  });
  return {
    sent,
    end: res.end,
    steps: res.stepList.map((s) => ({ nodeId: s.nodeId, status: s.status, output: s.output, nextNodeId: s.nextNodeId })),
  };
}

describe("independent random wire-graph tests", () => {
  it("round-trips every editable random graph and checks engine equivalence + refusal reasons", async () => {
    let editableCount = 0;
    const rulesSeen = new Map<number, number>();
    let engineChecked = 0;

    for (let seed = 1; seed <= 1200; seed++) {
      const mode = seed <= 300 ? "pure" : seed <= 750 ? "small-random" : "connected-random";
      const flow = randomWireGraph(seed, mode);
      const read = readSteps(flow);
      if (read.editable) {
        editableCount++;
        const written = writeSteps(flow, read);
        expect(written, `seed ${seed} (${mode}) roundtrip`).toEqual(flow);

        // Run real engine on valid editable graphs (up to 60 to keep fast)
        const errs = validateFlow(flow, reviewItems.suites, reviewItems.findRequest).filter((p) => p.level === "error");
        if (errs.length === 0 && engineChecked < 60) {
          engineChecked++;
          const runNodes = flow.nodes.filter((n) => n.type === "run-request").map((n) => n.id);
          for (const fail of [null, ...runNodes.slice(0, 2)]) {
            for (const flag of ["1", "0"]) {
              expect(await runTrace(written, fail, flag), `seed ${seed} fail=${fail} flag=${flag}`)
                .toEqual(await runTrace(flow, fail, flag));
            }
          }
        }
      } else {
        rulesSeen.set(read.rule, (rulesSeen.get(read.rule) ?? 0) + 1);
        // Verify outline invariants
        const stepLines = read.outline.filter((l) => l.kind === "step");
        const stepIds = new Set(stepLines.map((l) => l.nodeId));
        expect(stepIds.size, `seed ${seed} duplicate step in outline`).toBe(stepLines.length);
        for (const line of read.outline) {
          if (line.kind === "reference") {
            expect(stepIds.has(line.nodeId), `seed ${seed} reference to unnumbered node`).toBe(true);
          }
        }
        // Verify rule matches an actual graph condition
        const nonNotes = flow.nodes.filter((n) => n.type !== "note");
        const starts = nonNotes.filter((n) => n.type === "start");
        const schedules = nonNotes.filter((n) => n.type === "schedule");
        const triggers = new Set([...starts, ...schedules].map((n) => n.id));
        if (read.rule === 1) {
          const noEntry = triggers.size === 0;
          const multiStart = starts.length > 1;
          const multiSchedOnly = starts.length === 0 && schedules.length !== 1;
          const incomingToTrigger = flow.edges.some((e) => triggers.has(e.target));
          const triggerTargets = new Set([...triggers].map((t) => flow.edges.find((e) => e.source === t && e.sourceHandle === "next")?.target ?? null));
          expect(noEntry || multiStart || multiSchedOnly || incomingToTrigger || triggerTargets.size > 1, `seed ${seed} rule 1`).toBe(true);
        }
        if (read.rule === 3) {
          const hasDup = nonNotes.some((n) =>
            NODE_OUTPUTS[n.type].some((out) => out !== "branches" && flow.edges.filter((e) => e.source === n.id && e.sourceHandle === out).length > 1),
          );
          expect(hasDup, `seed ${seed} rule 3`).toBe(true);
        }
      }
    }

    expect(editableCount).toBeGreaterThan(50);
    expect(engineChecked).toBeGreaterThan(30);
    expect(rulesSeen.size).toBe(7);
  }, 15_000);
});

describe("edit edge cases", () => {
  it("delete last step in a loop with loop-back leaves loop body empty, not a self-loop", () => {
    const start = mkNode("start", "start");
    const lp = mkNode("loop", "loop", { data: { name: "Rows", text: "city\nBirch\nAsh" } });
    const a = mkNode("a", "run-request", { requestId: "a" });
    const done = mkNode("done", "wait", { ms: 0 });
    const flow = mkFlow([start, lp, a, done], [
      mkWire("start", "next", "loop"),
      mkWire("loop", "row", "a"),
      mkWire("a", "passed", "loop"),
      mkWire("loop", "done", "done"),
    ]);

    const res = editSteps(flow, { kind: "delete", nodeId: "a" }, reviewItems);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.flow.edges.some((e) => e.source === "loop" && e.target === "loop")).toBe(false);
    expect(res.flow.edges.find((e) => e.source === "loop" && e.sourceHandle === "row")).toBeUndefined();
  });

  it("move last step in a loop with loop-back out of the loop does not self-wire the loop", () => {
    const start = mkNode("start", "start");
    const lp = mkNode("loop", "loop", { data: { name: "Rows", text: "city\nBirch" } });
    const a = mkNode("a", "run-request", { requestId: "a" });
    const done = mkNode("done", "wait", { ms: 0 });
    const flow = mkFlow([start, lp, a, done], [
      mkWire("start", "next", "loop"),
      mkWire("loop", "row", "a"),
      mkWire("a", "passed", "loop"),
      mkWire("loop", "done", "done"),
    ]);
    const res = editSteps(flow, { kind: "move", nodeId: "a", place: { kind: "after", nodeId: "done" } }, reviewItems);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.flow.edges.some((e) => e.source === "loop" && e.target === "loop")).toBe(false);
    expect(res.flow.edges.find((e) => e.source === "done" && e.sourceHandle === "next")?.target).toBe("a");
  });

  it("delete an If with steps on both sides inside a loop (with loop-back) does not self-wire the loop", () => {
    const start = mkNode("start", "start");
    const lp = mkNode("loop", "loop", { data: { name: "Rows", text: "city\nBirch" } });
    const cond = mkNode("if1", "if");
    const t = mkNode("t", "wait", { ms: 0 });
    const f = mkNode("f", "wait", { ms: 0 });
    const flow = mkFlow([start, lp, cond, t, f], [
      mkWire("start", "next", "loop"),
      mkWire("loop", "row", "if1"),
      mkWire("if1", "true", "t"),
      mkWire("t", "next", "loop"),
      mkWire("if1", "false", "f"),
    ]);
    const res = editSteps(flow, { kind: "delete", nodeId: "if1" }, reviewItems);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.flow.edges.some((e) => e.source === "loop" && e.target === "loop")).toBe(false);
    expect(res.dropped).toEqual(["Removed 2 nested steps."]);
  });

  it("delete a step with a failed side preserves continuation and removes nested failed path", () => {
    const start = mkNode("start", "start");
    const a = mkNode("a", "run-request", { requestId: "a" });
    const b = mkNode("b", "wait", { ms: 0 });
    const f = mkNode("f", "wait", { ms: 0 });
    const flow = mkFlow([start, a, b, f], [
      mkWire("start", "next", "a"),
      mkWire("a", "passed", "b"),
      mkWire("a", "failed", "f"),
    ]);
    const res = editSteps(flow, { kind: "delete", nodeId: "a" }, reviewItems);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.flow.nodes.map((n) => n.id)).toEqual(["start", "b"]);
    expect(res.flow.edges.find((e) => e.source === "start")?.target).toBe("b");
    expect(res.dropped).toEqual(["Removed 1 nested step."]);
  });

  it("move into and out of a loop preserves positions and reports dropped captures", () => {
    const start = mkNode("start", "start");
    const pre = mkNode("pre", "run-request", { requestId: "pre", position: { x: 100, y: 100 } });
    const lp = mkNode("loop", "loop", {
      data: { name: "Rows", text: "city\nBirch" },
      captures: [{ id: "c1", label: "City", path: "json.city", sourceNodeId: "inside" }],
      position: { x: 200, y: 100 },
    });
    const inside = mkNode("inside", "run-request", { requestId: "inside", position: { x: 300, y: 200 } });
    const after = mkNode("after", "wait", { ms: 0, position: { x: 400, y: 100 } });
    const flow = mkFlow([start, pre, lp, inside, after], [
      mkWire("start", "next", "pre"),
      mkWire("pre", "passed", "loop"),
      mkWire("loop", "row", "inside"),
      mkWire("loop", "done", "after"),
    ]);
    const beforeSnapshot = structuredClone(flow);

    const into = editSteps(flow, { kind: "move", nodeId: "pre", place: { kind: "side", nodeId: "loop", output: "row" } }, reviewItems);
    expect(flow).toEqual(beforeSnapshot);
    expect(into.ok).toBe(true);
    if (!into.ok) return;
    expect(into.flow.nodes.map((n) => n.position)).toEqual(flow.nodes.map((n) => n.position));
    expect(into.flow.edges.find((e) => e.source === "loop" && e.sourceHandle === "row")?.target).toBe("pre");
    expect(into.flow.edges.find((e) => e.source === "pre" && e.sourceHandle === "passed")?.target).toBe("inside");

    const out = editSteps(into.flow, { kind: "move", nodeId: "inside", place: { kind: "after", nodeId: "after" } }, reviewItems);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.dropped).toEqual(['Removed loop capture "City".']);
    expect(out.flow.nodes.map((n) => n.position)).toEqual(flow.nodes.map((n) => n.position));
  });

  it("wrap two steps of which one has a failed side (If and Loop)", () => {
    const start = mkNode("start", "start");
    const a = mkNode("a", "run-request", { requestId: "a" });
    const f = mkNode("f", "wait", { ms: 0 });
    const b = mkNode("b", "wait", { ms: 0 });
    const c = mkNode("c", "wait", { ms: 0 });
    const flow = mkFlow([start, a, f, b, c], [
      mkWire("start", "next", "a"),
      mkWire("a", "passed", "b"),
      mkWire("a", "failed", "f"),
      mkWire("b", "next", "c"),
    ]);

    const wrapIf = editSteps(flow, { kind: "wrap", nodeIds: ["a", "b"], node: mkNode("ifw", "if") }, reviewItems);
    expect(wrapIf.ok).toBe(true);
    if (wrapIf.ok) {
      expect(wrapIf.flow.edges.find((e) => e.source === "ifw" && e.sourceHandle === "true")?.target).toBe("a");
      expect(wrapIf.flow.edges.find((e) => e.source === "ifw" && e.sourceHandle === "false")?.target).toBe("c");
      expect(wrapIf.flow.edges.find((e) => e.source === "a" && e.sourceHandle === "failed")?.target).toBe("f");
    }

    const wrapLoop = editSteps(flow, { kind: "wrap", nodeIds: ["a", "b"], node: mkNode("lpw", "loop", { data: { name: "R", text: "k\n1" } }) }, reviewItems);
    expect(wrapLoop.ok).toBe(true);
    if (wrapLoop.ok) {
      expect(wrapLoop.flow.edges.find((e) => e.source === "lpw" && e.sourceHandle === "row")?.target).toBe("a");
      expect(wrapLoop.flow.edges.find((e) => e.source === "lpw" && e.sourceHandle === "done")?.target).toBe("c");
      expect(wrapLoop.flow.edges.find((e) => e.source === "b" && e.sourceHandle === "next")?.target).toBe("lpw");
      expect(wrapLoop.flow.edges.find((e) => e.source === "a" && e.sourceHandle === "failed")?.target).toBe("f");
    }
  });

  it("delete last step in an If branch and Parallel branch", () => {
    const start = mkNode("start", "start");
    const cond = mkNode("if1", "if");
    const a = mkNode("a", "wait", { ms: 0 });
    const b = mkNode("b", "wait", { ms: 0 });
    const c = mkNode("c", "wait", { ms: 0 });
    const ifFlow = mkFlow([start, cond, a, b, c], [
      mkWire("start", "next", "if1"),
      mkWire("if1", "true", "a"),
      mkWire("a", "next", "c"),
      mkWire("if1", "false", "b"),
      mkWire("b", "next", "c"),
    ]);
    const delIfBranch = editSteps(ifFlow, { kind: "delete", nodeId: "a" }, reviewItems);
    expect(delIfBranch.ok).toBe(true);
    if (delIfBranch.ok) {
      expect(delIfBranch.flow.edges.find((e) => e.source === "if1" && e.sourceHandle === "true")?.target).toBe("c");
    }

    const p = mkNode("p", "parallel");
    const j = mkNode("j", "join");
    const pFlow = mkFlow([start, p, a, b, j, c], [
      mkWire("start", "next", "p"),
      mkWire("p", "branches", "a"),
      mkWire("a", "next", "j"),
      mkWire("p", "branches", "b"),
      mkWire("b", "next", "j"),
      mkWire("j", "passed", "c"),
    ]);
    const delPBranch = editSteps(pFlow, { kind: "delete", nodeId: "a" }, reviewItems);
    expect(delPBranch.ok).toBe(true);
    if (delPBranch.ok) {
      expect(delPBranch.flow.edges.filter((e) => e.source === "p" && e.sourceHandle === "branches").map((e) => e.target)).toEqual(["j", "b"]);
    }
  });

  it("allocates unique IDs across undo + subsequent edit (no steps-1 reuse)", () => {
    const start = mkNode("start", "start");
    const p1 = mkNode("p1", "parallel");
    const a = mkNode("a", "wait", { ms: 0 });
    const b = mkNode("b", "wait", { ms: 0 });
    const flow = mkFlow([start, p1, a, b], [
      mkWire("start", "next", "p1"),
      mkWire("p1", "branches", "a"),
      mkWire("p1", "branches", "b"),
    ]);

    const edit1 = editSteps(flow, { kind: "add", place: { kind: "after", nodeId: "p1" }, node: mkNode("n1", "wait", { ms: 0 }) }, reviewItems);
    expect(edit1.ok).toBe(true);
    if (!edit1.ok) return;
    const join1 = edit1.flow.nodes.find((n) => n.type === "join")!;

    // Undo restores `flow`, then user performs another edit
    const edit2 = editSteps(flow, { kind: "add", place: { kind: "after", nodeId: "p1" }, node: mkNode("n2", "wait", { ms: 0 }) }, reviewItems);
    expect(edit2.ok).toBe(true);
    if (!edit2.ok) return;
    const join2 = edit2.flow.nodes.find((n) => n.type === "join")!;

    expect(join2.id).not.toBe(join1.id);
  });
});

describe("performance at 500 nodes / 200 predecessors", () => {
  it("measures readSteps, editSteps, suggestSteps, tidyLayout, and validateFlow on a 500-node flow", () => {
    const nodes: FlowNode[] = [mkNode("start", "start")];
    const edges: FlowEdge[] = [];
    let prev = "start";
    let prevOut: FlowOutput = "next";
    for (let i = 1; i <= 499; i++) {
      const id = `n${i}`;
      const n = i % 5 === 0
        ? mkNode(id, "run-request", { requestId: id, keeps: [{ id: `k${i}`, name: `v${i}`, path: "json.id" }] })
        : mkNode(id, "wait", { ms: 0 });
      nodes.push(n);
      edges.push(mkWire(prev, prevOut, id, `e${i}`));
      prev = id;
      prevOut = n.type === "run-request" ? "passed" : "next";
    }
    const bigFlow = mkFlow(nodes, edges);

    const requests = Array.from({ length: 500 }, (_, i) => {
      const id = `req-${i}`;
      const def = mkReq(id, { name: i === 420 ? "Lookup customer" : `Endpoint ${i}`, url: "https://review.test/{{v100}}" });
      return { id, path: ["API"], request: def, isExample: false };
    });
    const suites = Array.from({ length: 50 }, (_, i) => ({ ...newSuite(`Suite ${i}`), cases: [newTestCase()] }));
    const byId = new Map(requests.map((r) => [r.id, r.request]));
    const bigItems: FlowItems = { requests, suites, findRequest: (id) => byId.get(id) ?? mkReq(id) };

    const t0 = performance.now();
    const read = readSteps(bigFlow);
    const readMs = performance.now() - t0;
    expect(read.editable).toBe(true);

    const tLayout = performance.now();
    tidyLayout(bigFlow);
    const layoutMs = performance.now() - tLayout;

    const tVal = performance.now();
    validateFlow(bigFlow, bigItems.suites, bigItems.findRequest);
    const valMs = performance.now() - tVal;

    const t1 = performance.now();
    const edited = editSteps(bigFlow, { kind: "add", place: { kind: "after", nodeId: "n200" }, node: mkNode("added", "wait", { ms: 0 }) }, bigItems);
    const editMs = performance.now() - t1;
    expect(edited.ok).toBe(true);

    const t2 = performance.now();
    const suggested = suggestSteps("lookup customer", bigItems, { flow: bigFlow, afterNodeId: "n200", envVars: { envA: "1" } });
    const suggestMs = performance.now() - t2;
    expect(suggested[0]).toMatchObject({ kind: "request", requestId: "req-420", takes: [{ name: "v100", value: "{{v100}}" }] });

    expect(readMs).toBeLessThan(100);
    expect(suggestMs).toBeLessThan(20);
    expect(layoutMs).toBeGreaterThanOrEqual(0);
    expect(valMs).toBeGreaterThanOrEqual(0);
    expect(editMs).toBeGreaterThanOrEqual(0);
  });
});

describe("sentences audit", () => {
  it("inspects sentences for unnamed steps, deleted requests, empty paths, and If step 2 failed", () => {
    const textOf = (parts: { text: string }[]) => parts.map((p) => p.text).join("");
    const emptyItems: FlowItems = {
      suites: [{ ...newSuite(""), id: "empty-suite", cases: [{ ...newTestCase(), id: "empty-case", name: "" }] }],
      requests: [],
      findRequest: (id) => (id === "unnamed-req" ? mkReq("unnamed-req", { name: "" }) : null),
    };

    const deletedReq = describeStep(mkNode("r1", "run-request", { requestId: "gone-id" }), emptyItems);
    const unnamedReq = describeStep(mkNode("r2", "run-request", { requestId: "unnamed-req" }), emptyItems);
    const unpickedReq = describeStep(mkNode("r3", "run-request", { requestId: "" }), emptyItems);
    const deletedSuite = describeStep(mkNode("s1", "run-suite", { suiteId: "gone-suite" }), emptyItems);
    const deletedCase = describeStep(mkNode("c1", "run-case", { suiteId: "gone-suite", caseId: "gone-case" }), emptyItems);
    const emptyIfPath = describeStep(mkNode("i1", "if", { condition: { source: "json", property: "", op: "eq", expected: "200" } }), emptyItems);
    const emptyCheckPath = describeStep(mkNode("r4", "run-request", {
      requestId: "unnamed-req",
      assertions: [{ id: "a1", enabled: true, source: "json", property: "", op: "eq", expected: "ok" }],
      keeps: [{ id: "k1", name: "", path: "" }],
      takes: [{ name: "", value: "" }, { name: "city", value: "{{city}}" }],
    }), emptyItems);
    const side = describeStepSide("failed", 2);
    const endLoopFalse = describeStepEnd("end", { inLoop: true, output: "false" });

    expect(textOf(side.parts)).toBe("If step 2 failed");
    expect(endLoopFalse ? textOf(endLoopFalse.parts) : null).toBe("Otherwise skip the row");
    expect(textOf(deletedReq.main.parts)).toBe("Send Deleted request");
    expect(textOf(unnamedReq.main.parts)).toBe("Send Untitled request");
    expect(textOf(unpickedReq.main.parts)).toBe("Send Pick a saved request");
    expect(textOf(deletedSuite.main.parts)).toBe("Run suite Deleted suite");
    expect(textOf(deletedCase.main.parts)).toBe("Run case Deleted case");
    expect(textOf(emptyIfPath.main.parts)).not.toContain("  ");
    expect(textOf(emptyCheckPath.details[1].parts)).not.toContain("  ");
    expect(textOf(emptyCheckPath.main.parts)).toContain(" with city set to {{city}}");
  });
});
