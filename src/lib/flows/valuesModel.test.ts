import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { newRequest } from "../defaults";
import { applyTemplate, type Vars } from "../template";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import { runFlow } from "./engine";
import { newEdge, newFlow, newNode } from "./flows";
import type { Flow, FlowNode, Keep, RunRequestNode, Take } from "./types";

/** Deterministic mulberry32 PRNG. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = ["a", "b", "c", "d", "e"] as const;
type Op = { op: "set"; name: string; value: string } | { op: "unset"; name: string };

interface StepSpec {
  id: string;
  req: RequestDef;
  preOps: Op[];
  postOps: Op[];
  takes: Take[];
  keeps: Keep[];
  retryTimes: number;
  /** Per-attempt server reply spec: HTTP status + JSON body keys. */
  replies: { status: number; body: Record<string, string | number | boolean | null> }[];
  delayMs: number;
}

function opsToScript(ops: Op[]): string {
  return ops
    .map((o) => (o.op === "set" ? `rr.vars.set(${JSON.stringify(o.name)}, ${JSON.stringify(o.value)});` : `rr.vars.unset(${JSON.stringify(o.name)});`))
    .join("\n");
}

function buildStepSpec(rand: () => number, idx: number, delayMs = 0): StepSpec {
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];
  const preOps: Op[] = [];
  const postOps: Op[] = [];
  const nPre = rand() < 0.55 ? Math.floor(rand() * 3) : 0;
  const nPost = rand() < 0.55 ? Math.floor(rand() * 3) : 0;
  for (let i = 0; i < nPre; i++) {
    const name = pick(NAMES);
    preOps.push(rand() < 0.65 ? { op: "set", name, value: `pre_${idx}_${i}` } : { op: "unset", name });
  }
  for (let i = 0; i < nPost; i++) {
    const name = pick(NAMES);
    postOps.push(rand() < 0.65 ? { op: "set", name, value: `post_${idx}_${i}` } : { op: "unset", name });
  }

  const takes: Take[] = [];
  const takeNames = new Set<string>();
  const nTakes = rand() < 0.7 ? 1 + Math.floor(rand() * 3) : 0;
  for (let i = 0; i < nTakes; i++) {
    const name = pick(NAMES);
    if (takeNames.has(name)) continue;
    takeNames.add(name);
    const kind = rand();
    const value = kind < 0.4 ? `lit_${idx}_${i}` : kind < 0.75 ? `{{${pick(NAMES)}}}` : `{{col}}-${idx}`;
    takes.push({ name, value });
  }
  // Occasionally make a script explicitly set a variable to the EXACT same literal as its take.
  if (takes.length > 0 && rand() < 0.4) {
    const t = takes[0];
    if (!t.value.includes("{{")) preOps.push({ op: "set", name: t.name, value: t.value });
  }

  const keeps: Keep[] = [];
  const keepNames = new Set<string>();
  const nKeeps = rand() < 0.7 ? 1 + Math.floor(rand() * 3) : 0;
  for (let i = 0; i < nKeeps; i++) {
    const name = pick(NAMES);
    if (keepNames.has(name)) continue;
    keepNames.add(name);
    keeps.push({ id: `k_${idx}_${keeps.length}`, path: `$.v_${keeps.length}`, name });
  }

  const retryTimes = rand() < 0.45 ? 1 + Math.floor(rand() * 2) : 0;
  const replies: StepSpec["replies"] = [];
  for (let attempt = 0; attempt <= retryTimes; attempt++) {
    // Allow failures on earlier attempts (500 or missing keep), and sometimes on all attempts.
    const failHttp = rand() < 0.2;
    const missingKeep = keeps.length > 0 && rand() < 0.3;
    const body: Record<string, string | number | boolean | null> = {};
    keeps.forEach((_k, ki) => {
      if (missingKeep && ki === keeps.length - 1) return;
      body[`v_${ki}`] = `kept_${idx}_${attempt}_${ki}`;
    });
    replies.push({ status: failHttp ? 500 : 200, body });
  }

  const req: RequestDef = {
    ...newRequest(),
    id: `req_${idx}`,
    name: `Step ${idx}`,
    url: `https://{{host}}/s/${idx}?a={{a}}&b={{b}}&c={{c}}&col={{col}}`,
    preScript: opsToScript(preOps),
    postScript: opsToScript(postOps),
  };

  return { id: `node_${idx}`, req, preOps, postOps, takes, keeps, retryTimes, replies, delayMs };
}

function makeRunRequestNode(spec: StepSpec): RunRequestNode {
  return {
    ...(newNode("run-request") as RunRequestNode),
    id: spec.id,
    requestId: spec.req.id,
    retry: { times: spec.retryTimes, delayMs: 0 },
    httpErrorsFail: true,
    ...(spec.keeps.length ? { keeps: spec.keeps } : {}),
    ...(spec.takes.length ? { takes: spec.takes } : {}),
  };
}

/** Simple reference model for one Run request step (with retries, takes, scripts, keeps). */
function modelRunStep(
  spec: StepSpec,
  vars: Vars,
  data: Vars,
  env: Vars,
  callsByStep: Map<string, number>,
): { passed: boolean; varsBefore: Vars; varsAfter: Vars } {
  const varsBefore = { ...vars };
  const initial = { ...vars };
  let passed = false;

  for (let attempt = 0; attempt <= spec.retryTimes; attempt++) {
    // Each retry starts from the step's initial variables.
    const current: Vars = { ...initial };
    const baseVars = { ...env, ...data, ...current };
    const hasTakes = spec.takes.length > 0;
    const hasKeeps = spec.keeps.length > 0;

    // Own copy for scripts (includes takes if present).
    const own: Vars = { ...current };
    if (hasTakes) {
      for (const t of spec.takes) own[t.name] = applyTemplate(t.value, baseVars);
    }

    const scriptChanges: Op[] = [];
    for (const op of spec.preOps) {
      if (op.op === "set") own[op.name] = op.value;
      else delete own[op.name];
      scriptChanges.push(op);
    }

    const callIndex = callsByStep.get(spec.id) ?? 0;
    callsByStep.set(spec.id, callIndex + 1);
    const reply = spec.replies[Math.min(callIndex, spec.replies.length - 1)];

    for (const op of spec.postOps) {
      if (op.op === "set") own[op.name] = op.value;
      else delete own[op.name];
      scriptChanges.push(op);
    }

    const afterTry: Vars = hasTakes ? { ...current } : own;
    if (hasTakes) {
      for (const op of scriptChanges) {
        if (op.op === "set") afterTry[op.name] = op.value;
        else delete afterTry[op.name];
      }
    }

    const httpOk = reply.status < 400;
    if (!httpOk) {
      passed = false;
      Object.keys(vars).forEach((k) => delete vars[k]);
      Object.assign(vars, afterTry);
      continue;
    }

    if (hasKeeps) {
      const found: [string, string][] = [];
      let allFound = true;
      for (let ki = 0; ki < spec.keeps.length; ki++) {
        const val = reply.body[`v_${ki}`];
        if (val === undefined || val === null || typeof val === "object") {
          allFound = false;
          break;
        }
        found.push([spec.keeps[ki].name, String(val)]);
      }
      if (!allFound) {
        passed = false;
        Object.keys(vars).forEach((k) => delete vars[k]);
        Object.assign(vars, afterTry);
        continue;
      }
      for (const [k, v] of found) afterTry[k] = v;
    }

    passed = true;
    Object.keys(vars).forEach((k) => delete vars[k]);
    Object.assign(vars, afterTry);
    break;
  }

  return { passed, varsBefore, varsAfter: { ...vars } };
}

describe("random flows model check (keeps, takes, scripts, retries, loops, parallel)", () => {
  it("matches the simple variable model after every step across 60 random flows", async () => {
    const env: Vars = { host: "api.test", a: "envA", e: "envE" };

    for (let seed = 1; seed <= 60; seed++) {
      const rand = rng(seed * 7919);
      const specs = new Map<string, StepSpec>();
      const requests: RequestDef[] = [];
      const addSpec = (idx: number, delayMs = 0) => {
        const s = buildStepSpec(rand, idx, delayMs);
        specs.set(s.id, s);
        requests.push(s.req);
        return s;
      };

      const flow = newFlow(`Seed ${seed}`);
      const start = flow.nodes[0];
      const nodes: FlowNode[] = [start];
      const edges = [] as Flow["edges"];
      let nextIdx = 0;

      // Seed initial flow vars via a Set variable node.
      const initSet: FlowNode = { ...newNode("set-var"), id: "init_set", name: "a", value: `init_${seed}` } as FlowNode;
      nodes.push(initSet);
      edges.push(newEdge(start.id, "next", initSet.id));

      // Pattern 1: chain of 2 steps (step 0 may fail with a failed wire to recovery step).
      const s0 = addSpec(nextIdx++);
      const n0 = makeRunRequestNode(s0);
      const s0Fail = addSpec(nextIdx++);
      const n0Fail = makeRunRequestNode(s0Fail);
      const s1 = addSpec(nextIdx++);
      const n1 = makeRunRequestNode(s1);
      nodes.push(n0, n0Fail, n1);
      edges.push(
        newEdge(initSet.id, "next", n0.id),
        newEdge(n0.id, "passed", n1.id),
        newEdge(n0.id, "failed", n0Fail.id),
        newEdge(n0Fail.id, "passed", n1.id),
      );

      // Pattern 2: Loop over 2 CSV rows with a step inside (and failed wire handled inside row).
      const loopNode: FlowNode = { ...newNode("loop"), id: "loop_1", data: { name: "rows.csv", text: "col\nr1\nr2" } } as FlowNode;
      const sLoop = addSpec(nextIdx++);
      const nLoop = makeRunRequestNode(sLoop);
      const sLoopRecover = addSpec(nextIdx++);
      const nLoopRecover = makeRunRequestNode(sLoopRecover);
      nodes.push(loopNode, nLoop, nLoopRecover);
      edges.push(
        newEdge(n1.id, "passed", loopNode.id),
        newEdge(loopNode.id, "row", nLoop.id),
        newEdge(nLoop.id, "failed", nLoopRecover.id),
      );

      // Pattern 3: Parallel with 2 branches (deterministic finish order: branch 2 waits for branch 1 to finish) -> Join -> final step.
      const par: FlowNode = { ...newNode("parallel"), id: "par_1" } as FlowNode;
      const b1 = addSpec(nextIdx++);
      const nb1 = makeRunRequestNode(b1);
      const b2 = addSpec(nextIdx++);
      const nb2 = makeRunRequestNode(b2);
      const join: FlowNode = { ...newNode("join"), id: "join_1" } as FlowNode;
      const sEnd = addSpec(nextIdx++);
      const nEnd = makeRunRequestNode(sEnd);
      nodes.push(par, nb1, nb2, join, nEnd);
      edges.push(
        newEdge(loopNode.id, "done", par.id),
        newEdge(par.id, "branches", nb1.id),
        newEdge(par.id, "branches", nb2.id),
        newEdge(nb1.id, "passed", join.id),
        newEdge(nb2.id, "passed", join.id),
        newEdge(join.id, "passed", nEnd.id),
        newEdge(join.id, "failed", nEnd.id),
      );

      const fullFlow: Flow = { ...flow, nodes, edges };

      // Deterministic barrier so branch 1 always finishes before branch 2 completes its send.
      let releaseB2!: () => void;
      const waitForB1 = new Promise<void>((resolve) => {
        releaseB2 = resolve;
      });

      // Build fake server that serves per-step replies in call order.
      const engineCalls = new Map<string, number>();
      const send: SendFn = async (req: PreparedRequest) => {
        const match = /\/s\/(\d+)/.exec(req.url)!;
        const spec = specs.get(`node_${match[1]}`)!;
        if (spec.id === b2.id) await waitForB1;
        const n = engineCalls.get(spec.id) ?? 0;
        engineCalls.set(spec.id, n + 1);
        const reply = spec.replies[Math.min(n, spec.replies.length - 1)];
        const body = JSON.stringify(reply.body);
        return {
          ok: true,
          request: req,
          sentAt: new Date().toISOString(),
          response: { status: reply.status, statusText: "", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 1 },
        } satisfies SendOutcome;
      };

      const run = await runFlow(fullFlow, {
        suites: [],
        findRequest: (id) => requests.find((r) => r.id === id) ?? null,
        envVars: env,
        send,
        scripts: inlineScriptRunner,
        signal: new AbortController().signal,
        onStep: (step) => {
          if (step.nodeId === b1.id) releaseB2();
        },
      });

      // Run simple reference model over the exact same flow & replies.
      const modelCalls = new Map<string, number>();
      const expectedSteps: { nodeId: string; status: string; varsBefore: Vars; varsAfter: Vars }[] = [];
      const vars: Vars = {};

      const record = (nodeId: string, status: string, varsBefore: Vars, varsAfter: Vars) => {
        expectedSteps.push({ nodeId, status, varsBefore: { ...varsBefore }, varsAfter: { ...varsAfter } });
      };

      const runStepInModel = (spec: StepSpec, data: Vars, laneVars: Vars): boolean => {
        const out = modelRunStep(spec, laneVars, data, env, modelCalls);
        record(spec.id, out.passed ? "passed" : "failed", out.varsBefore, out.varsAfter);
        return out.passed;
      };

      // Start
      record(start.id, "done", vars, vars);
      // init_set
      const beforeInit = { ...vars };
      vars.a = `init_${seed}`;
      record(initSet.id, "done", beforeInit, vars);

      // Step 0 (+ optional recovery) -> Step 1 -> Loop -> Parallel -> Join -> End
      let alive = true;
      if (!runStepInModel(s0, {}, vars)) {
        if (!runStepInModel(s0Fail, {}, vars)) alive = false;
      }
      if (alive && !runStepInModel(s1, {}, vars)) alive = false;

      if (alive) {
        const loopBefore = { ...vars };
        let loopFailed = false;
        for (const col of ["r1", "r2"]) {
          const rowData = { col };
          if (!runStepInModel(sLoop, rowData, vars)) {
            if (!runStepInModel(sLoopRecover, rowData, vars)) loopFailed = true;
          }
        }
        record(loopNode.id, loopFailed ? "failed" : "passed", loopBefore, vars);
        if (loopFailed) alive = false;
      }

      if (alive) {
        record(par.id, "done", vars, vars);
        const branch1Vars: Vars = { ...vars };
        const branch2Vars: Vars = { ...vars };
        const ok1 = runStepInModel(b1, {}, branch1Vars);
        const ok2 = runStepInModel(b2, {}, branch2Vars);
        // Branch 1 finishes before branch 2 (enforced by waitForB1); apply each branch's diff in finish order so branch 2 wins on conflicts without clobbering untouched keys.
        const beforePar: Vars = { ...vars };
        for (const bVars of [branch1Vars, branch2Vars]) {
          for (const k of Object.keys(beforePar)) {
            if (!Object.prototype.hasOwnProperty.call(bVars, k)) delete vars[k];
          }
          for (const k of Object.keys(bVars)) {
            if (!Object.prototype.hasOwnProperty.call(beforePar, k) || beforePar[k] !== bVars[k]) {
              vars[k] = bVars[k];
            }
          }
        }
        // Join runs only when at least one branch reached it.
        if (ok1 || ok2) {
          const joinBefore = { ...vars };
          record(join.id, ok1 && ok2 ? "passed" : "failed", joinBefore, vars);
          runStepInModel(sEnd, {}, vars);
        }
      }

      // Compare every step's varsBefore, varsAfter and status against the actual run.
      // Because loop records the loop node at its start index and parallel branches start concurrently,
      // match by (nodeId, occurrence order) for run-request steps and check the final flow vars.
      const actualRunSteps = run.stepList
        .filter((s) => s.nodeType === "run-request")
        .sort((a, b) => a.index - b.index);
      const expectedRunSteps = expectedSteps.filter((s) => s.nodeId.startsWith("node_"));

      // Group by nodeId (handles parallel start order between branch 1 and branch 2 cleanly).
      const group = <T extends { nodeId: string }>(list: T[]) => {
        const m = new Map<string, T[]>();
        for (const item of list) {
          const arr = m.get(item.nodeId) ?? [];
          arr.push(item);
          m.set(item.nodeId, arr);
        }
        return m;
      };
      const actualByNode = group(actualRunSteps);
      const expectedByNode = group(expectedRunSteps);
      expect([...actualByNode.keys()].sort(), `seed ${seed} executed nodes`).toEqual([...expectedByNode.keys()].sort());
      for (const [nodeId, expList] of expectedByNode) {
        const actList = actualByNode.get(nodeId)!;
        expect(actList.length, `seed ${seed} ${nodeId} count`).toBe(expList.length);
        for (let i = 0; i < expList.length; i++) {
          expect(actList[i].status, `seed ${seed} ${nodeId}#${i} status`).toBe(expList[i].status);
          expect(actList[i].varsBefore, `seed ${seed} ${nodeId}#${i} varsBefore`).toEqual(expList[i].varsBefore);
          expect(actList[i].varsAfter, `seed ${seed} ${nodeId}#${i} varsAfter`).toEqual(expList[i].varsAfter);
        }
      }
      expect(run.vars, `seed ${seed} final vars`).toEqual(vars);
    }
  }, 30_000);
});
