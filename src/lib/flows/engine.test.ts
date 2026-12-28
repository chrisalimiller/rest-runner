import { stepsForRow as rowsViewSteps } from "./rowsView";
import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { newRequest } from "../defaults";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import { newAssertion, newSuite, newTestCase } from "../testing/suites";
import { DEFAULT_SUITE_OPTIONS, type TestCase, type TestSuite } from "../testing/types";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import { FlowNotRunnableError, runFlow, type FlowRunContext } from "./engine";
import { newEdge, newFlow, newNode } from "./flows";
import { validateFlow } from "./validate";
import type { Flow, FlowNode, FlowOutput, FlowStep } from "./types";

type Reply = { status: number; body?: string } | "error";

function fakeServer(reply: (req: PreparedRequest) => Reply, delay = 2) {
  const sent: PreparedRequest[] = [];
  const send: SendFn = async (req, signal) => {
    sent.push(req);
    await new Promise((r) => setTimeout(r, delay));
    const base = { request: req, sentAt: new Date().toISOString() };
    if (signal?.aborted) return { ...base, ok: false, error: "Request cancelled", durationMs: delay } satisfies SendOutcome;
    const r = reply(req);
    if (r === "error") return { ...base, ok: false, error: "connection refused", durationMs: delay } satisfies SendOutcome;
    return {
      ...base,
      ok: true,
      response: { status: r.status, statusText: "", headers: [["content-type", "application/json"]], body: r.body ?? "{}", sizeBytes: 2, durationMs: delay },
    } satisfies SendOutcome;
  };
  return { send, sent, urls: () => sent.map((s) => s.url) };
}

function makeCase(name: string, url: string, extra: Partial<TestCase> = {}): TestCase {
  const tc = newTestCase();
  return { ...tc, name, request: { ...tc.request, url }, assertions: [], ...extra };
}

function suiteOf(cases: TestCase[], extra: Partial<TestSuite> = {}): TestSuite {
  return { ...newSuite("Suite"), cases, options: { ...DEFAULT_SUITE_OPTIONS }, ...extra };
}

function savedRequest(name: string, url: string, extra: Partial<RequestDef> = {}): RequestDef {
  return { ...newRequest(), name, url, ...extra };
}

/** Builds a flow from a chain description: each node wired from the previous one's given output. */
function flowOf(nodes: FlowNode[], wires: [FlowNode, FlowOutput, FlowNode][]): Flow {
  const f = newFlow("Test flow");
  const start = f.nodes[0];
  return { ...f, nodes: [start, ...nodes], edges: [newEdge(start.id, "next", nodes[0].id), ...wires.map(([a, out, b]) => newEdge(a.id, out, b.id))] };
}

function ctxOf(send: SendFn, suites: TestSuite[] = [], requests: RequestDef[] = [], extra: Partial<FlowRunContext> = {}): FlowRunContext {
  return {
    suites,
    findRequest: (id) => requests.find((r) => r.id === id) ?? null,
    envVars: { host: "api.test" },
    environmentName: "Dev",
    send,
    scripts: inlineScriptRunner,
    signal: new AbortController().signal,
    ...extra,
  };
}

function runCaseNode(suite: TestSuite, tc: TestCase, retry = { times: 0, delayMs: 0 }): FlowNode {
  return { ...newNode("run-case"), type: "run-case", suiteId: suite.id, caseId: tc.id, retry } as FlowNode;
}

function runRequestNode(req: RequestDef): FlowNode {
  return { ...newNode("run-request"), type: "run-request", requestId: req.id, retry: { times: 0, delayMs: 0 } } as FlowNode;
}

const labels = (steps: FlowStep[]) => steps.map((s) => `${s.label}:${s.output ?? s.status}`);

describe("runFlow", () => {
  it("runs steps in order and passes variables from a case to a saved request", async () => {
    const server = fakeServer((req) => (req.url.endsWith("/login") ? { status: 200, body: '{"token":"abc"}' } : { status: 200 }));
    const login = makeCase("Login", "https://{{host}}/login", { postScript: `rr.vars.set("token", rr.response.json().token)` });
    const suite = suiteOf([login]);
    const me = savedRequest("Me", "https://{{host}}/me?t={{token}}");
    const a = runCaseNode(suite, login);
    const b = runRequestNode(me);
    const run = await runFlow(flowOf([a, b], [[a, "passed", b]]), ctxOf(server.send, [suite], [me]));

    expect(server.urls()).toEqual(["https://api.test/login", "https://api.test/me?t=abc"]);
    expect(run.end).toBe("passed");
    expect(labels(run.stepList)).toEqual(["Start:next", "Suite › Login:passed", "Me:passed"]);
    expect(run.stepList[2].varsBefore).toEqual({ token: "abc" });
    expect(run.vars).toEqual({ token: "abc" });
    expect(run.passedSteps).toBe(2);
    expect(run.stepList[1].child?.results).toHaveLength(1);
    expect(run.stepList[1].child?.environmentName).toBe("Dev");
  });

  it("follows the failed wire, keeps going, and ends passed with handled failures", async () => {
    const server = fakeServer((req) => (req.url.endsWith("/health") ? { status: 500 } : { status: 200 }));
    const tc = makeCase("Health", "https://{{host}}/health");
    const suite = suiteOf([tc]);
    const cleanup = savedRequest("Cleanup", "https://{{host}}/cleanup");
    const a = runCaseNode(suite, tc);
    const b = runRequestNode(cleanup);
    const run = await runFlow(flowOf([a, b], [[a, "failed", b]]), ctxOf(server.send, [suite], [cleanup]));
    expect(run.end).toBe("passed-handled");
    expect(run.failedSteps).toBe(1);
    expect(run.passedSteps).toBe(1);
    expect(run.stepList[1].notes.join(" ")).toMatch(/Status is below 400/);
    expect(run.log.some((l) => /following its failed wire/.test(l.message))).toBe(true);
  });

  it("marks the flow failed when a failed step has no failed wire", async () => {
    const server = fakeServer(() => ({ status: 500 }));
    const tc = makeCase("Health", "https://{{host}}/health");
    const suite = suiteOf([tc]);
    const next = savedRequest("Next", "https://{{host}}/next");
    const a = runCaseNode(suite, tc);
    const b = runRequestNode(next);
    const run = await runFlow(flowOf([a, b], [[a, "passed", b]]), ctxOf(server.send, [suite], [next]));
    expect(run.end).toBe("failed");
    expect(run.endReason).toMatch(/"Suite › Health" failed and nothing is wired/);
    expect(server.urls()).toEqual(["https://api.test/health"]);
    expect(run.stepList.at(-1)?.nextNodeId).toBeNull();
  });

  it("fails a saved request on a 404/500 by default, and passes it when the step's switch is off", async () => {
    const server = fakeServer(() => ({ status: 404 }));
    const req = savedRequest("Missing", "https://{{host}}/a");
    const strict = runRequestNode(req);
    const failed = await runFlow(flowOf([strict], []), ctxOf(server.send, [], [req]));
    expect(failed.stepList[1].status).toBe("failed");
    expect(failed.end).toBe("failed");
    expect(failed.stepList[1].notes.join(" ")).toMatch(/Status is below 400/);

    const lenient = { ...runRequestNode(req), httpErrorsFail: false } as FlowNode;
    const passed = await runFlow(flowOf([lenient], []), ctxOf(server.send, [], [req]));
    expect(passed.stepList[1].status).toBe("passed");
    expect(passed.end).toBe("passed");
  });

  it("treats a Run request step saved without the switch as failing on 4xx/5xx", async () => {
    const server = fakeServer(() => ({ status: 500 }));
    const req = savedRequest("Old", "https://{{host}}/a");
    const old = runRequestNode(req);
    delete (old as { httpErrorsFail?: boolean }).httpErrorsFail;
    const run = await runFlow(flowOf([old], []), ctxOf(server.send, [], [req]));
    expect(run.end).toBe("failed");
  });

  it("still fails a saved request whose rr.test fails, whatever the switch", async () => {
    const server = fakeServer(() => ({ status: 500 }));
    const tested = savedRequest("Tested", "https://{{host}}/b", { postScript: `rr.test("is 200", () => rr.expect(rr.response.status).toBe(200))` });
    const a = { ...runRequestNode(tested), httpErrorsFail: false } as FlowNode;
    const run = await runFlow(flowOf([a], []), ctxOf(server.send, [], [tested]));
    expect(run.stepList[1].status).toBe("failed");
    expect(run.end).toBe("failed");
  });

  it("fails a Run request step whose check fails on a 200, and leaves by failed", async () => {
    const server = fakeServer(() => ({ status: 200, body: '{"name":"Bob"}' }));
    const req = savedRequest("User", "https://{{host}}/user");
    const check = newAssertion({ source: "json", property: "$.name", op: "eq", expected: "Alice" });
    const a = { ...runRequestNode(req), assertions: [check] } as FlowNode;
    const after = savedRequest("After", "https://{{host}}/after");
    const b = runRequestNode(after);
    const run = await runFlow(flowOf([a, b], [[a, "failed", b]]), ctxOf(server.send, [], [req, after]));
    expect(run.stepList[1].status).toBe("failed");
    expect(run.stepList[1].output).toBe("failed");
    expect(run.stepList[1].child?.results[0].checks.some((c) => !c.passed)).toBe(true);
    expect(run.stepList[1].notes.join(" ")).toMatch(/\$\.name/);
    expect(run.end).toBe("passed-handled");
  });

  it("passes a Run request step when its checks pass, and lets a status check replace the 4xx/5xx rule", async () => {
    const ok = fakeServer(() => ({ status: 200, body: '{"name":"Alice"}' }));
    const req = savedRequest("User", "https://{{host}}/user");
    const good = { ...runRequestNode(req), assertions: [newAssertion({ source: "json", property: "$.name", op: "eq", expected: "Alice" })] } as FlowNode;
    expect((await runFlow(flowOf([good], []), ctxOf(ok.send, [], [req]))).stepList[1].status).toBe("passed");

    const missing = fakeServer(() => ({ status: 404 }));
    const expects404 = { ...runRequestNode(req), assertions: [newAssertion({ source: "status", op: "eq", expected: "404" })] } as FlowNode;
    expect((await runFlow(flowOf([expects404], []), ctxOf(missing.send, [], [req]))).stepList[1].status).toBe("passed");
  });

  it("runs a Run request step saved without checks as before", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const req = savedRequest("Old", "https://{{host}}/a");
    const old = runRequestNode(req);
    expect("assertions" in old).toBe(false);
    const run = await runFlow(flowOf([old], []), ctxOf(server.send, [], [req]));
    expect(run.stepList[1].status).toBe("passed");
    expect(run.stepList[1].child?.results[0].checks.every((c) => c.passed)).toBe(true);
  });

  it("ends failed, not passed-handled, when a failure had no failed wire", async () => {
    const server = fakeServer(() => ({ status: 500 }));
    const req = savedRequest("Bad", "https://{{host}}/a");
    const a = runRequestNode(req);
    const run = await runFlow(flowOf([a], []), ctxOf(server.send, [], [req]));
    expect(run.end).toBe("failed");
  });

  it("fails a saved request when no response comes back", async () => {
    const server = fakeServer(() => "error");
    const req = savedRequest("Down", "https://{{host}}/down");
    const a = runRequestNode(req);
    const run = await runFlow(flowOf([a], []), ctxOf(server.send, [], [req]));
    expect(run.stepList[1].status).toBe("failed");
    expect(run.stepList[1].notes.join(" ")).toMatch(/connection refused/);
  });

  it("branches with If on a variable, the last result and the last response", async () => {
    const server = fakeServer(() => ({ status: 201, body: '{"state":"ready"}' }));
    const req = savedRequest("Create", "https://{{host}}/create", { postScript: `rr.vars.set("kind", "admin")` });
    const run1 = runRequestNode(req);
    const ifVar: FlowNode = { ...newNode("if"), type: "if", condition: { source: "variable", property: "kind", op: "eq", expected: "admin" } };
    const ifLast: FlowNode = { ...newNode("if"), type: "if", condition: { source: "last-result", property: "", op: "eq", expected: "passed" } };
    const ifJson: FlowNode = { ...newNode("if"), type: "if", condition: { source: "json", property: "$.state", op: "eq", expected: "{{want}}" } };
    const setWant: FlowNode = { ...newNode("set-var"), type: "set-var", name: "want", value: "rea{{missing}}dy" };
    const setWant2: FlowNode = { ...newNode("set-var"), type: "set-var", name: "want", value: "ready" };
    const wrong: FlowNode = { ...newNode("wait"), type: "wait", ms: 0, label: "Wrong" };
    const right: FlowNode = { ...newNode("wait"), type: "wait", ms: 0, label: "Right" };
    const flow = flowOf(
      [run1, ifVar, ifLast, setWant, setWant2, ifJson, wrong, right],
      [
        [run1, "passed", ifVar],
        [ifVar, "true", ifLast],
        [ifVar, "false", wrong],
        [ifLast, "true", setWant],
        [setWant, "next", setWant2],
        [setWant2, "next", ifJson],
        [ifJson, "true", right],
        [ifJson, "false", wrong],
      ],
    );
    const run = await runFlow(flow, ctxOf(server.send, [], [req]));
    expect(run.end).toBe("passed");
    expect(run.stepList.map((s) => s.output)).toEqual(["next", "passed", "true", "true", "next", "next", "true", "next"]);
    expect(run.stepList[4].varsAfter.want).toBe("rea{{missing}}dy");
    expect(run.stepList.at(-1)?.label).toBe("Right");
    expect(run.stepList[6].notes[0]).toMatch(/Last response: JSON path \$\.state equals ready: true/);
  });

  it("retries a failed step, restoring variables between tries, and passes when a try passes", async () => {
    let calls = 0;
    const server = fakeServer(() => (++calls < 3 ? { status: 503 } : { status: 200 }));
    const tc = makeCase("Flaky", "https://{{host}}/flaky", { preScript: `rr.vars.set("n", String(Number(rr.vars.get("n") ?? "0") + 1))` });
    const suite = suiteOf([tc]);
    const a = runCaseNode(suite, tc, { times: 3, delayMs: 1 });
    const run = await runFlow(flowOf([a], []), ctxOf(server.send, [suite]));
    const step = run.stepList[1];
    expect(step.status).toBe("passed");
    expect(step.attempts?.map((t) => t.passed)).toEqual([false, false, true]);
    expect(step.notes[0]).toBe("Passed on try 3 of 4.");
    expect(run.vars.n).toBe("1");
  });

  it("fails after every try fails", async () => {
    const server = fakeServer(() => ({ status: 500 }));
    const tc = makeCase("Down", "https://{{host}}/down");
    const suite = suiteOf([tc]);
    const a = runCaseNode(suite, tc, { times: 1, delayMs: 0 });
    const run = await runFlow(flowOf([a], []), ctxOf(server.send, [suite]));
    expect(run.stepList[1].attempts).toHaveLength(2);
    expect(run.stepList[1].notes[0]).toBe("Failed all 2 tries.");
    expect(server.sent).toHaveLength(2);
  });

  it("runs a whole suite with its CSV, starting each row from the flow variables and carrying out the last row's", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const tc = makeCase("Get", "https://{{host}}/u/{{id}}?t={{token}}", { postScript: `rr.vars.set("last", rr.data.id)` });
    const suite = suiteOf([tc], { data: { name: "users.csv", text: "id\n1\n2\n3" } });
    const set: FlowNode = { ...newNode("set-var"), type: "set-var", name: "token", value: "t-{{host}}" };
    const runSuiteNode: FlowNode = { ...newNode("run-suite"), type: "run-suite", suiteId: suite.id, retry: { times: 0, delayMs: 0 } };
    const run = await runFlow(flowOf([set, runSuiteNode], [[set, "next", runSuiteNode]]), ctxOf(server.send, [suite]));
    expect(server.urls()).toEqual(["https://api.test/u/1?t=t-api.test", "https://api.test/u/2?t=t-api.test", "https://api.test/u/3?t=t-api.test"]);
    expect(run.vars).toEqual({ token: "t-api.test", last: "3" });
    const child = run.stepList[2].child!;
    expect(child.csvName).toBe("users.csv");
    expect(child.iterations).toBe(3);
    expect(child.passed).toBe(3);
  });

  it("runs a suite's setup case once and gives the child run its Setup result", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const login = makeCase("Login", "https://{{host}}/login", { runs: "before", postScript: `rr.vars.set("token", "tok")` });
    const get = makeCase("Get", "https://{{host}}/u/{{id}}?t={{token}}");
    const suite = suiteOf([login, get], { data: { name: "users.csv", text: "id\n1\n2" } });
    const node: FlowNode = { ...newNode("run-suite"), type: "run-suite", suiteId: suite.id, retry: { times: 0, delayMs: 0 } };
    const run = await runFlow(flowOf([node], []), ctxOf(server.send, [suite]));
    expect(server.urls()).toEqual(["https://api.test/login", "https://api.test/u/1?t=tok", "https://api.test/u/2?t=tok"]);
    const child = run.stepList[1].child!;
    expect(child.plannedCases).toBe(3);
    expect(child.results[0].phase).toBe("before");
    expect(run.vars.token).toBe("tok");
  });

  it("a Run case step uses the case's own retry too", async () => {
    let calls = 0;
    const server = fakeServer(() => (++calls < 2 ? { status: 500 } : { status: 200 }));
    const tc = makeCase("Flaky", "https://{{host}}/f", { retry: { times: 1, delayMs: 0 } });
    const suite = suiteOf([tc]);
    const run = await runFlow(flowOf([runCaseNode(suite, tc)], []), ctxOf(server.send, [suite]));
    expect(run.stepList[1].status).toBe("passed");
    expect(server.sent).toHaveLength(2);
  });

  it("uses the live suite as it is when the run starts", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const tc = makeCase("Old", "https://{{host}}/old");
    const suite = suiteOf([tc]);
    const edited: TestSuite = { ...suite, cases: [{ ...tc, request: { ...tc.request, url: "https://{{host}}/new" } }] };
    const a = runCaseNode(suite, tc);
    await runFlow(flowOf([a], []), ctxOf(server.send, [edited]));
    expect(server.urls()).toEqual(["https://api.test/new"]);
  });

  it("checks the case's own assertions with the suite's settings", async () => {
    const server = fakeServer(() => ({ status: 404 }));
    const tc = makeCase("Missing", "https://{{host}}/x", { assertions: [newAssertion({ source: "status", op: "eq", expected: "404" })] });
    const suite = suiteOf([tc]);
    const run = await runFlow(flowOf([runCaseNode(suite, tc)], []), ctxOf(server.send, [suite]));
    expect(run.stepList[1].status).toBe("passed");
  });

  it("stops a flow that loops forever after the step limit", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const w: FlowNode = { ...newNode("wait"), type: "wait", ms: 0 };
    const i: FlowNode = { ...newNode("if"), type: "if", condition: { source: "variable", property: "done", op: "exists", expected: "" } };
    const run = await runFlow(
      flowOf([w, i], [
        [w, "next", i],
        [i, "false", w],
      ]),
      ctxOf(server.send, [], [], { maxSteps: 20 }),
    );
    expect(run.end).toBe("failed");
    expect(run.steps).toBe(20);
    expect(run.endReason).toMatch(/Stopped after 20 steps/);
  });

  it("is cancelled when Stop is pressed during a step", async () => {
    const controller = new AbortController();
    const server = fakeServer(() => ({ status: 200 }));
    const w: FlowNode = { ...newNode("wait"), type: "wait", ms: 10_000 };
    const after = savedRequest("After", "https://{{host}}/after");
    const b = runRequestNode(after);
    setTimeout(() => controller.abort(), 10);
    const run = await runFlow(flowOf([w, b], [[w, "next", b]]), ctxOf(server.send, [], [after], { signal: controller.signal }));
    expect(run.end).toBe("cancelled");
    expect(run.endReason).toBe("Stopped by you.");
    expect(run.stepList.at(-1)?.status).toBe("cancelled");
    expect(server.sent).toHaveLength(0);
  });

  it("starts from another node when asked", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const req = savedRequest("Only", "https://{{host}}/only");
    const flow = newFlow();
    const node = runRequestNode(req);
    flow.nodes.push(node);
    const run = await runFlow(flow, ctxOf(server.send, [], [req], { entryNodeId: node.id, trigger: "sched-1" }));
    expect(run.trigger).toBe("sched-1");
    expect(run.stepList.map((s) => s.label)).toEqual(["Only"]);
  });

  it("refuses to start a flow whose items are missing", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const a = runRequestNode(savedRequest("Gone", "https://x"));
    await expect(runFlow(flowOf([a], []), ctxOf(server.send))).rejects.toThrow(FlowNotRunnableError);
    await expect(runFlow(flowOf([a], []), ctxOf(server.send))).rejects.toThrow(/saved request this step runs was deleted/);
  });
});

function node<T extends FlowNode["type"]>(type: T, extra: Partial<Extract<FlowNode, { type: T }>> = {}): FlowNode {
  return { ...newNode(type), ...extra } as FlowNode;
}

describe("Parallel and Join", () => {
  it("starts branches at once, merges their variables with the last finisher winning, and continues", async () => {
    const server = fakeServer(() => ({ status: 200 }), 1);
    const send: SendFn = async (req, signal) => {
      if (req.url.endsWith("/slow")) await new Promise((r) => setTimeout(r, 40));
      return server.send(req, signal);
    };
    const slow = savedRequest("Slow", "https://{{host}}/slow", { preScript: `rr.vars.set("who", "slow"); rr.vars.set("a", "1")` });
    const fast = savedRequest("Fast", "https://{{host}}/fast", { preScript: `rr.vars.set("who", "fast"); rr.vars.set("b", "2")` });
    const after = savedRequest("After", "https://{{host}}/after?who={{who}}&a={{a}}&b={{b}}");
    const par = node("parallel");
    const join = node("join");
    const a = runRequestNode(slow);
    const b = runRequestNode(fast);
    const c = runRequestNode(after);
    const flow = flowOf([par, a, b, join, c], [
      [par, "branches", a],
      [par, "branches", b],
      [a, "passed", join],
      [b, "passed", join],
      [join, "passed", c],
    ]);
    const run = await runFlow(flow, ctxOf(send, [], [slow, fast, after]));
    expect(run.end).toBe("passed");
    expect(server.urls().at(-1)).toBe("https://api.test/after?who=slow&a=1&b=2");
    const steps = [...run.stepList].sort((x, y) => x.index - y.index);
    expect(steps.map((s) => s.nodeType)).toEqual(["start", "parallel", "run-request", "run-request", "join", "run-request"]);
    expect(steps.filter((s) => s.nodeType === "run-request").slice(0, 2).map((s) => s.branch).sort()).toEqual(["1", "2"]);
    expect(steps[4].status).toBe("passed");
  });

  it("fails the Join when a branch failed, after waiting for every branch", async () => {
    const server = fakeServer((req) => (req.url.endsWith("/bad") ? { status: 500 } : { status: 200 }));
    const bad = makeCase("Bad", "https://{{host}}/bad");
    const good = makeCase("Good", "https://{{host}}/good");
    const suite = suiteOf([bad, good]);
    const cleanup = savedRequest("Cleanup", "https://{{host}}/cleanup");
    const par = node("parallel");
    const join = node("join");
    const a = runCaseNode(suite, bad);
    const b = runCaseNode(suite, good);
    const c = runRequestNode(cleanup);
    const wires: [FlowNode, FlowOutput, FlowNode][] = [
      [par, "branches", a],
      [par, "branches", b],
      [a, "passed", join],
      [b, "passed", join],
    ];
    const unwired = await runFlow(flowOf([par, a, b, join, c], wires), ctxOf(server.send, [suite], [cleanup]));
    expect(unwired.end).toBe("failed");
    expect(unwired.endReason).toMatch(/Join" failed because a branch failed/);
    expect(server.urls()).toContain("https://api.test/good");
    const join1 = unwired.stepList.find((s) => s.nodeType === "join")!;
    expect(join1.notes.join(" ")).toMatch(/Branch 1: "Suite › Bad"/);

    const handled = await runFlow(flowOf([par, a, b, join, c], [...wires, [join, "failed", c]]), ctxOf(server.send, [suite], [cleanup]));
    expect(handled.end).toBe("passed-handled");
    expect(handled.stepList.at(-1)?.label).toBe("Cleanup");
  });

  it("ends the flow after all branches when there is no Join", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const r1 = savedRequest("One", "https://{{host}}/1");
    const r2 = savedRequest("Two", "https://{{host}}/2");
    const par = node("parallel");
    const a = runRequestNode(r1);
    const b = runRequestNode(r2);
    const run = await runFlow(flowOf([par, a, b], [
      [par, "branches", a],
      [par, "branches", b],
    ]), ctxOf(server.send, [], [r1, r2]));
    expect(run.end).toBe("passed");
    expect(server.sent).toHaveLength(2);
  });

  it("refuses branches that meet at different Joins", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const par = node("parallel");
    const w1 = node("wait", { ms: 0 });
    const w2 = node("wait", { ms: 0 });
    const j1 = node("join");
    const j2 = node("join");
    const run = await runFlow(flowOf([par, w1, w2, j1, j2], [
      [par, "branches", w1],
      [par, "branches", w2],
      [w1, "next", j1],
      [w2, "next", j2],
    ]), ctxOf(server.send));
    expect(run.end).toBe("failed");
    expect(run.endReason).toMatch(/different Join/);
  });

  it("lets a Parallel's output have many wires", () => {
    const par = node("parallel");
    const w1 = node("wait");
    const w2 = node("wait");
    const f = flowOf([par, w1, w2], [
      [par, "branches", w1],
      [par, "branches", w2],
    ]);
    expect(validateFlow(f, [], () => null).filter((p) => p.level === "error")).toEqual([]);
  });

  function deferred<T = void>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  it.each([
    ["restores an explicitly written initial value", 'rr.vars.set("shared", "before");', { shared: "before", added: "yes" }],
    ["honors an explicit unset of an initially absent value", 'rr.vars.unset("added");', { shared: "changed" }],
  ])("%s in the last finishing branch", async (_label, script, expected) => {
    const release = deferred();
    const firstDone = deferred();
    const send: SendFn = async (req) => {
      if (req.url.endsWith("/b")) await release.promise;
      return { ok: true, request: req, sentAt: new Date().toISOString(), response: { status: 200, statusText: "", headers: [], body: "", sizeBytes: 0, durationMs: 0 } };
    };
    const initial = node("set-var", { name: "shared", value: "before" });
    const reqA = savedRequest("A", "https://{{host}}/a", { preScript: 'rr.vars.set("shared", "changed"); rr.vars.set("added", "yes");' });
    const reqB = savedRequest("B", "https://{{host}}/b", { preScript: script });
    const par = node("parallel");
    const join = node("join");
    const a = runRequestNode(reqA);
    const b = runRequestNode(reqB);
    const flow = flowOf([initial, par, a, b, join], [[initial, "next", par], [par, "branches", a], [par, "branches", b], [a, "passed", join], [b, "passed", join]]);
    const run = runFlow(flow, { ...ctxOf(send, [], [reqA, reqB]), onStep: (step) => { if (step.nodeId === a.id) firstDone.resolve(); } });
    await firstDone.promise;
    release.resolve();
    expect((await run).vars).toEqual(expected);
  });

  it.each(["case", "suite"])("tracks only the last retry of a %s in a later branch", async (kind) => {
    const release = deferred();
    const firstDone = deferred();
    let attempts = 0;
    const send: SendFn = async (req) => {
      if (req.url.endsWith("/b")) await release.promise;
      const status = req.url.endsWith("/b") && ++attempts === 1 ? 500 : 200;
      return { ok: true, request: req, sentAt: new Date().toISOString(), response: { status, statusText: "", headers: [], body: "", sizeBytes: 0, durationMs: 0 } };
    };
    const initial = node("set-var", { name: "shared", value: "before" });
    const reqA = savedRequest("A", "https://{{host}}/a", { preScript: 'rr.vars.set("shared", "changed"); rr.vars.set("leak", "good");' });
    const tc = makeCase("B", "https://{{host}}/b", {
      retry: { times: 1, delayMs: 0 },
      postScript: 'if (rr.response.status === 500) rr.vars.set("leak", "bad"); else rr.vars.set("shared", "before");',
    });
    const suite = suiteOf([tc]);
    const par = node("parallel");
    const join = node("join");
    const a = runRequestNode(reqA);
    const b: FlowNode = kind === "case" ? runCaseNode(suite, tc) : { ...newNode("run-suite"), type: "run-suite", suiteId: suite.id, retry: { times: 0, delayMs: 0 } };
    const flow = flowOf([initial, par, a, b, join], [[initial, "next", par], [par, "branches", a], [par, "branches", b], [a, "passed", join], [b, "passed", join]]);
    const run = runFlow(flow, { ...ctxOf(send, [suite], [reqA]), onStep: (step) => { if (step.nodeId === a.id) firstDone.resolve(); } });
    await firstDone.promise;
    release.resolve();
    expect((await run).vars).toEqual({ shared: "before", leak: "good" });
    expect(attempts).toBe(2);
  });

  it("tracks only the last retry of an entire suite in a later branch", async () => {
    const release = deferred();
    const firstDone = deferred();
    let attempts = 0;
    const send: SendFn = async (req) => {
      if (req.url.endsWith("/b")) await release.promise;
      const status = req.url.endsWith("/b") && ++attempts === 1 ? 500 : 200;
      return { ok: true, request: req, sentAt: new Date().toISOString(), response: { status, statusText: "", headers: [], body: "", sizeBytes: 0, durationMs: 0 } };
    };
    const initial = node("set-var", { name: "shared", value: "before" });
    const reqA = savedRequest("A", "https://{{host}}/a", { preScript: 'rr.vars.set("shared", "changed"); rr.vars.set("leak", "good");' });
    const tc = makeCase("B", "https://{{host}}/b", {
      retry: { times: 0, delayMs: 0 },
      postScript: 'if (rr.response.status === 500) rr.vars.set("leak", "bad"); else rr.vars.set("shared", "before");',
    });
    const suite = suiteOf([tc]);
    const par = node("parallel");
    const join = node("join");
    const a = runRequestNode(reqA);
    const b: FlowNode = { ...newNode("run-suite"), type: "run-suite", suiteId: suite.id, retry: { times: 1, delayMs: 0 } };
    const flow = flowOf([initial, par, a, b, join], [[initial, "next", par], [par, "branches", a], [par, "branches", b], [a, "passed", join], [b, "passed", join]]);
    const run = runFlow(flow, { ...ctxOf(send, [suite], [reqA]), onStep: (step) => { if (step.nodeId === a.id) firstDone.resolve(); } });
    await firstDone.promise;
    release.resolve();
    expect((await run).vars).toEqual({ shared: "before", leak: "good" });
    expect(attempts).toBe(2);
  });

  it("carries nested parallel writes through both joins in branch finish order", async () => {
    const release = deferred();
    const outerDone = deferred();
    const send: SendFn = async (req) => {
      if (req.url.endsWith("/nested")) await release.promise;
      return { ok: true, request: req, sentAt: new Date().toISOString(), response: { status: 200, statusText: "", headers: [], body: "", sizeBytes: 0, durationMs: 0 } };
    };
    const initial = node("set-var", { name: "shared", value: "before" });
    const outer = node("parallel");
    const inner = node("parallel");
    const innerJoin = node("join");
    const outerJoin = node("join");
    const other = savedRequest("Other", "https://{{host}}/other", { preScript: 'rr.vars.set("shared", "other"); rr.vars.set("absent", "added");' });
    const nested = savedRequest("Nested", "https://{{host}}/nested", { preScript: 'rr.vars.set("shared", "before"); rr.vars.unset("absent");' });
    const sibling = node("set-var", { name: "nestedOnly", value: "yes" });
    const a = runRequestNode(other);
    const b = runRequestNode(nested);
    const flow = flowOf([initial, outer, inner, innerJoin, outerJoin, a, b, sibling], [
      [initial, "next", outer], [outer, "branches", a], [outer, "branches", inner],
      [a, "passed", outerJoin], [inner, "branches", b], [inner, "branches", sibling],
      [b, "passed", innerJoin], [sibling, "next", innerJoin], [innerJoin, "passed", outerJoin],
    ]);
    const run = runFlow(flow, { ...ctxOf(send, [], [other, nested]), onStep: (step) => { if (step.nodeId === a.id) outerDone.resolve(); } });
    await outerDone.promise;
    release.resolve();
    const result = await run;
    expect(result.end).toBe("passed");
    expect(result.vars).toEqual({ shared: "before", nestedOnly: "yes" });
  });

  it("preserves a branch's update and unset of pre-existing variables when another branch finishes later without touching them", async () => {
    const releaseB = deferred();
    const sent: string[] = [];
    const send: SendFn = async (req) => {
      sent.push(req.url);
      if (req.url.endsWith("/b")) await releaseB.promise;
      return {
        ok: true,
        request: req,
        sentAt: new Date().toISOString(),
        response: { status: 200, statusText: "", headers: [["content-type", "application/json"]], body: "{}", sizeBytes: 2, durationMs: 0 },
      } satisfies SendOutcome;
    };
    const setShared = node("set-var", { name: "shared", value: "before" });
    const setTemp = node("set-var", { name: "temp", value: "stale" });
    const reqA = savedRequest("Branch A", "https://{{host}}/a", {
      preScript: `rr.vars.set("shared", "from-a"); rr.vars.unset("temp"); rr.vars.set("a", "1");`,
    });
    const reqB = savedRequest("Branch B", "https://{{host}}/b", {
      preScript: `rr.vars.set("b", "2");`,
    });
    const after = savedRequest("After", "https://{{host}}/after?shared={{shared}}&temp={{temp}}&a={{a}}&b={{b}}");
    const par = node("parallel");
    const join = node("join");
    const a = runRequestNode(reqA);
    const b = runRequestNode(reqB);
    const c = runRequestNode(after);
    const flow = flowOf(
      [setShared, setTemp, par, a, b, join, c],
      [
        [setShared, "next", setTemp],
        [setTemp, "next", par],
        [par, "branches", a],
        [par, "branches", b],
        [a, "passed", join],
        [b, "passed", join],
        [join, "passed", c],
      ],
    );
    const runPromise = runFlow(flow, ctxOf(send, [], [reqA, reqB, after]));
    // Wait until both branches have sent, then let Branch B finish after Branch A.
    await new Promise((r) => setTimeout(r, 10));
    releaseB.resolve();
    const run = await runPromise;

    expect(run.end).toBe("passed");
    expect(sent).toHaveLength(3);
    expect(run.vars).toEqual({ shared: "from-a", a: "1", b: "2" });
    expect("temp" in run.vars).toBe(false);
    expect(sent.at(-1)).toBe("https://api.test/after?shared=from-a&temp={{temp}}&a=1&b=2");
    const joinStep = run.stepList.find((s) => s.nodeType === "join")!;
    expect(joinStep.varsBefore).toEqual({ shared: "from-a", a: "1", b: "2" });
  });

  it("keeps last-finisher-wins for conflicting writes to the same variable while keeping distinct writes", async () => {
    const releaseB = deferred();
    const sent: string[] = [];
    const send: SendFn = async (req) => {
      sent.push(req.url);
      if (req.url.endsWith("/b")) await releaseB.promise;
      return {
        ok: true,
        request: req,
        sentAt: new Date().toISOString(),
        response: { status: 200, statusText: "", headers: [["content-type", "application/json"]], body: "{}", sizeBytes: 2, durationMs: 0 },
      } satisfies SendOutcome;
    };
    const setShared = node("set-var", { name: "shared", value: "before" });
    const reqA = savedRequest("Branch A", "https://{{host}}/a", {
      preScript: `rr.vars.set("shared", "from-a"); rr.vars.set("a", "1");`,
    });
    const reqB = savedRequest("Branch B", "https://{{host}}/b", {
      preScript: `rr.vars.set("shared", "from-b"); rr.vars.set("b", "2");`,
    });
    const after = savedRequest("After", "https://{{host}}/after?shared={{shared}}&a={{a}}&b={{b}}");
    const par = node("parallel");
    const join = node("join");
    const a = runRequestNode(reqA);
    const b = runRequestNode(reqB);
    const c = runRequestNode(after);
    const flow = flowOf(
      [setShared, par, a, b, join, c],
      [
        [setShared, "next", par],
        [par, "branches", a],
        [par, "branches", b],
        [a, "passed", join],
        [b, "passed", join],
        [join, "passed", c],
      ],
    );
    const runPromise = runFlow(flow, ctxOf(send, [], [reqA, reqB, after]));
    await new Promise((r) => setTimeout(r, 10));
    releaseB.resolve();
    const run = await runPromise;

    expect(run.end).toBe("passed");
    expect(sent).toHaveLength(3);
    expect(run.vars).toEqual({ shared: "from-b", a: "1", b: "2" });
    expect(sent.at(-1)).toBe("https://api.test/after?shared=from-b&a=1&b=2");
  });

  it("merges only the winning retry's changes from a retried parallel branch", async () => {
    const releaseB = deferred();
    const sent: string[] = [];
    let branchACalls = 0;
    const send: SendFn = async (req) => {
      sent.push(req.url);
      if (req.url.endsWith("/b")) await releaseB.promise;
      const status = req.url.endsWith("/a") && ++branchACalls === 1 ? 500 : 200;
      return {
        ok: true,
        request: req,
        sentAt: new Date().toISOString(),
        response: { status, statusText: "", headers: [["content-type", "application/json"]], body: JSON.stringify({ attempt: branchACalls }), sizeBytes: 12, durationMs: 0 },
      } satisfies SendOutcome;
    };
    const setShared = node("set-var", { name: "shared", value: "before" });
    const reqA = savedRequest("Branch A", "https://{{host}}/a", {
      postScript: `
        if (rr.response.status >= 400) {
          rr.vars.set("leak", "bad");
          rr.vars.set("shared", "from-failed-try");
        } else {
          rr.vars.set("a", "ok");
        }
      `,
    });
    const reqB = savedRequest("Branch B", "https://{{host}}/b", {
      preScript: `rr.vars.set("b", "2");`,
    });
    const after = savedRequest("After", "https://{{host}}/after?shared={{shared}}&a={{a}}&b={{b}}&leak={{leak}}");
    const par = node("parallel");
    const join = node("join");
    const a = { ...runRequestNode(reqA), retry: { times: 1, delayMs: 0 } } as FlowNode;
    const b = runRequestNode(reqB);
    const c = runRequestNode(after);
    const flow = flowOf(
      [setShared, par, a, b, join, c],
      [
        [setShared, "next", par],
        [par, "branches", a],
        [par, "branches", b],
        [a, "passed", join],
        [b, "passed", join],
        [join, "passed", c],
      ],
    );
    const runPromise = runFlow(flow, ctxOf(send, [], [reqA, reqB, after]));
    await new Promise((r) => setTimeout(r, 10));
    releaseB.resolve();
    const run = await runPromise;

    expect(run.end).toBe("passed");
    expect(sent).toHaveLength(4);
    expect(run.vars).toEqual({ shared: "before", a: "ok", b: "2" });
    expect("leak" in run.vars).toBe(false);
    expect(sent.at(-1)).toBe("https://api.test/after?shared=before&a=ok&b=2&leak={{leak}}");
  });

  it("keeps setup and the last parallel suite iteration's writes and unsets through a joined branch", async () => {
    const releaseOther = deferred();
    const releaseLastIteration = deferred();
    const otherFinished = deferred();
    const lastIterationRetry = deferred();
    const rowOneFinished = deferred();
    const sent: string[] = [];
    let rowTwoAttempts = 0;
    const send: SendFn = async (req) => {
      sent.push(req.url);
      if (req.url.endsWith("/other")) await releaseOther.promise;
      if (req.url.endsWith("/row/2")) {
        rowTwoAttempts++;
        if (rowTwoAttempts === 1) {
          return {
            ok: true,
            request: req,
            sentAt: new Date().toISOString(),
            response: { status: 500, statusText: "", headers: [], body: "{}", sizeBytes: 2, durationMs: 0 },
          } satisfies SendOutcome;
        }
        lastIterationRetry.resolve();
        await releaseLastIteration.promise;
      }
      return {
        ok: true,
        request: req,
        sentAt: new Date().toISOString(),
        response: { status: 200, statusText: "", headers: [], body: "{}", sizeBytes: 2, durationMs: 0 },
      } satisfies SendOutcome;
    };
    const initial = node("set-var", { name: "removeMe", value: "stale" });
    const setup = makeCase("Setup", "https://{{host}}/setup", {
      runs: "before",
      postScript: 'rr.vars.set("fromSetup", "ready"); rr.vars.unset("removeMe");',
    });
    const iteration = makeCase("Iteration", "https://{{host}}/row/{{id}}", {
      retry: { times: 1, delayMs: 0 },
      postScript: `
        if (rr.response.status >= 400) rr.vars.set("retryLeak", "bad");
        else rr.vars.set("row" + rr.data.id, "done");
      `,
    });
    const suite = suiteOf([setup, iteration], {
      data: { name: "rows.csv", text: "id\n1\n2" },
      options: { ...DEFAULT_SUITE_OPTIONS, mode: "parallel-iterations", concurrency: 2 },
    });
    const other = savedRequest("Other", "https://{{host}}/other", {
      preScript: 'rr.vars.set("fromOther", "done");',
    });
    const after = savedRequest("After join", "https://{{host}}/after?setup={{fromSetup}}&row1={{row1}}&row2={{row2}}&other={{fromOther}}&removed={{removeMe}}&leak={{retryLeak}}");
    const par = node("parallel");
    const join = node("join");
    const otherNode = runRequestNode(other);
    const suiteNode: FlowNode = { ...newNode("run-suite"), type: "run-suite", suiteId: suite.id, retry: { times: 0, delayMs: 0 } };
    const afterNode = runRequestNode(after);
    const flow = flowOf(
      [initial, par, otherNode, suiteNode, join, afterNode],
      [
        [initial, "next", par],
        [par, "branches", otherNode],
        [par, "branches", suiteNode],
        [otherNode, "passed", join],
        [suiteNode, "passed", join],
        [join, "passed", afterNode],
      ],
    );
    const runPromise = runFlow(flow, {
      ...ctxOf(send, [suite], [other, after]),
      onSuiteCase: (_step, _attempt, result) => {
        if (result.caseId === iteration.id && result.rowIndex === 0) rowOneFinished.resolve();
      },
      onStep: (step) => {
        if (step.nodeId === otherNode.id) otherFinished.resolve();
      },
    });

    await Promise.all([rowOneFinished.promise, lastIterationRetry.promise]);
    releaseOther.resolve();
    await otherFinished.promise;
    releaseLastIteration.resolve();
    const run = await runPromise;

    expect(run.end).toBe("passed");
    expect(sent).toHaveLength(6);
    expect(rowTwoAttempts).toBe(2);
    expect(run.vars).toEqual({ fromSetup: "ready", row2: "done", fromOther: "done" });
    expect("row1" in run.vars).toBe(false);
    expect("removeMe" in run.vars).toBe(false);
    expect("retryLeak" in run.vars).toBe(false);
    expect(sent.at(-1)).toBe("https://api.test/after?setup=ready&row1={{row1}}&row2=done&other=done&removed={{removeMe}}&leak={{retryLeak}}");
  });

  it("preserves parallel branch updates across loop rows when another branch finishes later", async () => {
    const sent: string[] = [];
    const send: SendFn = async (req) => {
      sent.push(req.url);
      if (req.url.endsWith("/b/1") || req.url.endsWith("/b/2")) {
        await new Promise((r) => setTimeout(r, 15));
      }
      return {
        ok: true,
        request: req,
        sentAt: new Date().toISOString(),
        response: { status: 200, statusText: "", headers: [["content-type", "application/json"]], body: "{}", sizeBytes: 2, durationMs: 0 },
      } satisfies SendOutcome;
    };
    const loop = node("loop", { data: { name: "rows.csv", text: "id\n1\n2" } });
    const reqA = savedRequest("Branch A", "https://{{host}}/a/{{id}}", {
      preScript: `rr.vars.set("shared", "row-" + rr.data.id); rr.vars.set("fromA" + rr.data.id, "yes");`,
    });
    const reqB = savedRequest("Branch B", "https://{{host}}/b/{{id}}", {
      preScript: `rr.vars.set("fromB" + rr.data.id, "yes");`,
    });
    const after = savedRequest("After", "https://{{host}}/after?shared={{shared}}");
    const par = node("parallel");
    const join = node("join");
    const a = runRequestNode(reqA);
    const b = runRequestNode(reqB);
    const c = runRequestNode(after);
    const flow = flowOf(
      [loop, par, a, b, join, c],
      [
        [loop, "row", par],
        [par, "branches", a],
        [par, "branches", b],
        [a, "passed", join],
        [b, "passed", join],
        [loop, "done", c],
      ],
    );
    const run = await runFlow(flow, ctxOf(send, [], [reqA, reqB, after]));

    expect(run.end).toBe("passed");
    expect(sent).toHaveLength(5);
    expect(run.vars).toEqual({ shared: "row-2", fromA1: "yes", fromB1: "yes", fromA2: "yes", fromB2: "yes" });
    expect(sent.at(-1)).toBe("https://api.test/after?shared=row-2");
  });

  it("merges branch updates before following a Join failed wire", async () => {
    const releaseB = deferred();
    const sent: string[] = [];
    const send: SendFn = async (req) => {
      sent.push(req.url);
      if (req.url.endsWith("/b")) await releaseB.promise;
      return {
        ok: true,
        request: req,
        sentAt: new Date().toISOString(),
        response: { status: req.url.endsWith("/a") ? 500 : 200, statusText: "", headers: [["content-type", "application/json"]], body: "{}", sizeBytes: 2, durationMs: 0 },
      } satisfies SendOutcome;
    };
    const setShared = node("set-var", { name: "shared", value: "before" });
    const reqA = savedRequest("Branch A", "https://{{host}}/a", {
      preScript: `rr.vars.set("shared", "from-failed");`,
    });
    const reqB = savedRequest("Branch B", "https://{{host}}/b", {
      preScript: `rr.vars.set("b", "2");`,
    });
    const cleanup = savedRequest("Cleanup", "https://{{host}}/cleanup?shared={{shared}}&b={{b}}");
    const par = node("parallel");
    const join = node("join");
    const a = runRequestNode(reqA);
    const b = runRequestNode(reqB);
    const c = runRequestNode(cleanup);
    const flow = flowOf(
      [setShared, par, a, b, join, c],
      [
        [setShared, "next", par],
        [par, "branches", a],
        [par, "branches", b],
        [a, "passed", join],
        [b, "passed", join],
        [join, "failed", c],
      ],
    );
    const runPromise = runFlow(flow, ctxOf(send, [], [reqA, reqB, cleanup]));
    await new Promise((r) => setTimeout(r, 10));
    releaseB.resolve();
    const run = await runPromise;

    expect(run.end).toBe("passed-handled");
    expect(sent).toHaveLength(3);
    expect(run.vars).toEqual({ shared: "from-failed", b: "2" });
    expect(sent.at(-1)).toBe("https://api.test/cleanup?shared=from-failed&b=2");
  });
});

describe("Loop over CSV", () => {
  const csv = { name: "users.csv", text: "id,name\n1,Ann\n2,Bob\n3,Cy" };

  it("runs the body once per row with columns filled in, carrying variables between rows, then continues from done", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const get = savedRequest("Get user", "https://{{host}}/u/{{id}}?name={{name}}&prev={{prev}}", { postScript: `rr.vars.set("prev", rr.data.id)` });
    const after = savedRequest("After", "https://{{host}}/after?prev={{prev}}");
    const loop = node("loop", { data: csv });
    const a = runRequestNode(get);
    const b = runRequestNode(after);
    const run = await runFlow(flowOf([loop, a, b], [
      [loop, "row", a],
      [loop, "done", b],
    ]), ctxOf(server.send, [], [get, after]));
    expect(server.urls()).toEqual([
      "https://api.test/u/1?name=Ann&prev={{prev}}",
      "https://api.test/u/2?name=Bob&prev=1",
      "https://api.test/u/3?name=Cy&prev=2",
      "https://api.test/after?prev=3",
    ]);
    expect(run.end).toBe("passed");
    const steps = [...run.stepList].sort((x, y) => x.index - y.index);
    expect(steps[1].nodeType).toBe("loop");
    expect(steps[1].output).toBe("done");
    expect(steps.filter((s) => s.nodeType === "run-request").map((s) => s.row)).toEqual([0, 1, 2, undefined]);
  });

  it("treats a wire back into the loop as the end of a row", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const get = savedRequest("Get", "https://{{host}}/u/{{id}}");
    const loop = node("loop", { data: csv });
    const a = runRequestNode(get);
    const run = await runFlow(flowOf([loop, a], [
      [loop, "row", a],
      [a, "passed", loop],
    ]), ctxOf(server.send, [], [get]));
    expect(server.sent).toHaveLength(3);
    expect(run.end).toBe("passed");
  });

  it("runs every row, then fails the flow when a row failed with nothing to handle it", async () => {
    const server = fakeServer((req) => (req.url.endsWith("/2") ? { status: 500 } : { status: 200 }));
    const tc = makeCase("Get", "https://{{host}}/u/{{id}}");
    const suite = suiteOf([tc]);
    const after = savedRequest("After", "https://{{host}}/after");
    const loop = node("loop", { data: csv });
    const a = runCaseNode(suite, tc);
    const b = runRequestNode(after);
    const run = await runFlow(flowOf([loop, a, b], [
      [loop, "row", a],
      [loop, "done", b],
    ]), ctxOf(server.send, [suite], [after]));
    expect(server.urls()).toEqual(["https://api.test/u/1", "https://api.test/u/2", "https://api.test/u/3"]);
    expect(run.end).toBe("failed");
    expect(run.endReason).toMatch(/1 of 3 rows of "Loop over users.csv" failed/);
    const loopStep = run.stepList.find((s) => s.nodeType === "loop")!;
    expect(loopStep.status).toBe("failed");
    expect(loopStep.notes.join(" ")).toMatch(/Row 2: "Suite › Get"/);
  });

  it("records an outcome per row: unwired If outputs are skipped, never failed", async () => {
    const server = fakeServer((req) => (req.url.endsWith("/3") ? { status: 500 } : { status: 200 }));
    const get = savedRequest("Get", "https://{{host}}/u/{{id}}");
    const loop = node("loop", { data: csv });
    const a = runRequestNode(get);
    const check: FlowNode = { ...newNode("if"), type: "if", condition: { source: "variable", property: "id", op: "neq", expected: "2" } };
    const b = runRequestNode(get);
    const run = await runFlow(flowOf([loop, a, check, b], [
      [loop, "row", check],
      [check, "true", b],
    ]), ctxOf(server.send, [], [get]));
    const loopStep = run.stepList.find((s) => s.nodeType === "loop")!;
    expect(loopStep.rowOutcomes!.map((o) => [o.row, o.result])).toEqual([[0, "passed"], [1, "skipped"], [2, "failed"]]);
    expect(loopStep.rowOutcomes![1].reason).toMatch(/false/);
    // Each row records which steps it ran, so the Rows view can list them.
    const ranges = loopStep.rowOutcomes!.map((o) => rowsViewSteps(run.stepList, loopStep, o).map((x) => x.label.length > 0));
    expect(ranges.map((r) => r.length)).toEqual([2, 1, 2]);
    expect(loopStep.rowOutcomes![0].durationMs).toBeGreaterThanOrEqual(0);
    expect(loopStep.notes.join(" ")).toMatch(/1 row passed, 1 failed, 1 skipped/);
    expect(run.stepList.filter((s) => s.row === 1).every((s) => s.rowResult === "skipped")).toBe(true);
    expect(run.endReason).toMatch(/1 of 3 rows/);
  });

  it("a skipped row does not fail the flow or stop at first failed row", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const get = savedRequest("Get", "https://{{host}}/u/{{id}}");
    const loop = node("loop", { data: { ...csv, stopOnFail: true } });
    const check: FlowNode = { ...newNode("if"), type: "if", condition: { source: "variable", property: "id", op: "eq", expected: "3" } };
    const b = runRequestNode(get);
    const run = await runFlow(flowOf([loop, check, b], [
      [loop, "row", check],
      [check, "true", b],
    ]), ctxOf(server.send, [], [get]));
    expect(run.end).toBe("passed");
    expect(run.stepList.find((s) => s.nodeType === "loop")!.rowOutcomes!.map((o) => o.result)).toEqual(["skipped", "skipped", "passed"]);
  });

  it("End row marks the row skipped, passed or failed with a reason filled from the row", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const get = savedRequest("Get", "https://{{host}}/u/{{id}}");
    const loop = node("loop", { data: csv });
    const check: FlowNode = { ...newNode("if"), type: "if", condition: { source: "variable", property: "id", op: "eq", expected: "1" } };
    const skip = { ...newNode("end-row"), type: "end-row", result: "skipped", reason: "id {{id}} is not first" } as FlowNode;
    const bad = { ...newNode("end-row"), type: "end-row", result: "failed", reason: "id {{id}} is bad" } as FlowNode;
    const ok = { ...newNode("end-row"), type: "end-row", result: "passed", reason: "fine" } as FlowNode;
    const check3: FlowNode = { ...newNode("if"), type: "if", condition: { source: "variable", property: "id", op: "eq", expected: "2" } };
    const a = runRequestNode(get);
    const run = await runFlow(flowOf([loop, check, ok, check3, bad, skip, a], [
      [loop, "row", check],
      [check, "true", ok],
      [check, "false", check3],
      [check3, "true", bad],
      [check3, "false", skip],
    ]), ctxOf(server.send, [], [get]));
    const loopStep = run.stepList.find((s) => s.nodeType === "loop")!;
    expect(loopStep.rowOutcomes!.map((o) => [o.row, o.result, o.reason])).toEqual([[0, "passed", "fine"], [1, "failed", "id 2 is bad"], [2, "skipped", "id 3 is not first"]]);
    expect(run.end).toBe("failed");
    expect(run.stepList.filter((s) => s.nodeType === "end-row").map((s) => s.status)).toEqual(["done", "failed", "done"]);
  });

  it("End row outside a loop ends the flow as the chosen result", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const bad = { ...newNode("end-row"), type: "end-row", result: "failed", reason: "nope" } as FlowNode;
    const run = await runFlow(flowOf([bad], []), ctxOf(server.send));
    expect(run.end).toBe("failed");
    expect(run.endReason).toBe("nope");
  });

  it("re-runs only the given rows of one loop, with fresh variables", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const get = savedRequest("Get", "https://{{host}}/u/{{id}}");
    const loop = node("loop", { data: csv });
    const a = runRequestNode(get);
    const f = flowOf([loop, a], [[loop, "row", a]]);
    const run = await runFlow(f, ctxOf(server.send, [], [get], { onlyRows: { loopNodeId: loop.id, rows: [2] } }));
    expect(server.urls()).toEqual(["https://api.test/u/3"]);
    const outcomes = run.stepList.find((s) => s.nodeType === "loop")!.rowOutcomes!;
    expect(outcomes.map((o) => o.row)).toEqual([2]);
    expect(run.stepList.find((s) => s.nodeType === "loop")!.notes.join(" ")).toMatch(/Re-run: only the 1 row/);
  });

  it("goes through only the selected rows, numbering them by their place in the file", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const get = savedRequest("Get", "https://{{host}}/u/{{id}}");
    const loop = node("loop", { data: { ...csv, rows: [[0, 0], [2, 2]] } });
    const a = runRequestNode(get);
    const run = await runFlow(flowOf([loop, a], [[loop, "row", a]]), ctxOf(server.send, [], [get]));
    expect(server.urls()).toEqual(["https://api.test/u/1", "https://api.test/u/3"]);
    expect(run.stepList.filter((s) => s.nodeType === "run-request").map((s) => s.row)).toEqual([0, 2]);
    expect(run.stepList.find((s) => s.nodeType === "loop")!.notes.join(" ")).toMatch(/2 of 3 rows in users.csv selected/);
  });

  it("waits between rows, but not before the first", async () => {
    const server = fakeServer(() => ({ status: 200 }), 0);
    const get = savedRequest("Get", "https://{{host}}/u/{{id}}");
    const loop = node("loop", { data: { ...csv, delayMs: 40 } });
    const a = runRequestNode(get);
    const t0 = Date.now();
    await runFlow(flowOf([loop, a], [[loop, "row", a]]), ctxOf(server.send, [], [get]));
    const took = Date.now() - t0;
    expect(took).toBeGreaterThanOrEqual(75);
    expect(server.sent).toHaveLength(3);
  });

  it("can stop at the first failed row and leave the rest unrun", async () => {
    const server = fakeServer((req) => (req.url.endsWith("/2") ? { status: 500 } : { status: 200 }));
    const get = savedRequest("Get", "https://{{host}}/u/{{id}}");
    const loop = node("loop", { data: { ...csv, stopOnFail: true } });
    const a = runRequestNode(get);
    const run = await runFlow(flowOf([loop, a], [[loop, "row", a]]), ctxOf(server.send, [], [get]));
    expect(server.urls()).toEqual(["https://api.test/u/1", "https://api.test/u/2"]);
    expect(run.end).toBe("failed");
    expect(run.endReason).toMatch(/stopped at row 2, its first failed row/);
    const notes = run.stepList.find((s) => s.nodeType === "loop")!.notes.join(" ");
    expect(notes).toMatch(/1 row not run/);
  });

  it("still runs every row when stop is off, and does not let Loop settings change what a Run request counts as failed", async () => {
    const server = fakeServer((req) => (req.url.endsWith("/2") ? { status: 500 } : { status: 200 }));
    const get = savedRequest("Get", "https://{{host}}/u/{{id}}");
    const loop = node("loop", { data: { ...csv, stopOnFail: false } });
    const a = { ...runRequestNode(get), httpErrorsFail: false } as FlowNode;
    const run = await runFlow(flowOf([loop, a], [[loop, "row", a]]), ctxOf(server.send, [], [get]));
    expect(server.sent).toHaveLength(3);
    expect(run.end).toBe("passed");
  });

  it("needs at least one selected row", () => {
    const f = flowOf([node("loop", { data: { ...csv, rows: [[5, 9]] } })], []);
    expect(validateFlow(f, [], () => null).find((p) => p.level === "error")?.message).toMatch(/No rows are selected/);
  });

  it("needs a CSV", () => {
    const f = flowOf([node("loop")], []);
    expect(validateFlow(f, [], () => null).find((p) => p.level === "error")?.message).toMatch(/Load a CSV/);
  });
});

describe("Run request keeps and takes", () => {
  it("keeps a 3,000-character value without cutting or masking, passes it via take, and does not leak takes", async () => {
    const big = "A".repeat(3000);
    const server = fakeServer((req) => {
      if (req.url.endsWith("/step1")) return { status: 200, body: JSON.stringify({ json: { payload: big, city: "London" } }) };
      return { status: 200, body: "{}" };
    }, 0);
    const r1 = savedRequest("Step 1", "https://{{host}}/step1");
    const r2 = savedRequest("Step 2", "https://{{host}}/step2?name={{name}}", { method: "POST", bodyMode: "text", body: "{{payload}}" });
    const r3 = savedRequest("Step 3", "https://{{host}}/step3?name={{name}}&city={{city}}");
    const s1 = node("run-request", {
      requestId: r1.id,
      retry: { times: 0, delayMs: 0 },
      keeps: [
        { id: "k1", path: "$.json.payload", name: "big" },
        { id: "k2", path: "$.json.city", name: "city" },
      ],
    });
    const s2 = node("run-request", {
      requestId: r2.id,
      retry: { times: 0, delayMs: 0 },
      takes: [
        { name: "name", value: "{{city}}" },
        { name: "payload", value: "{{big}}" },
      ],
    });
    const s3 = node("run-request", { requestId: r3.id, retry: { times: 0, delayMs: 0 } });
    const run = await runFlow(
      flowOf([s1, s2, s3], [[s1, "passed", s2], [s2, "passed", s3]]),
      ctxOf(server.send, [], [r1, r2, r3], { captureSecrets: [big] }),
    );
    expect(run.end).toBe("passed");
    expect(server.sent[1].url).toBe("https://api.test/step2?name=London");
    expect(server.sent[1].body).toBe(big);
    expect(server.sent[1].body?.length).toBe(3000);
    // Takes did not leak to step 3, while kept variables did.
    expect(server.sent[2].url).toBe("https://api.test/step3?name={{name}}&city=London");
    expect(run.stepList[1].notes).toContain(`Kept json.city as {{city}}: London`);
    expect(run.stepList[2].notes).toContain("Set {{name}} for this step: London");
    expect(run.vars).toEqual({ big, city: "London" });
  });

  it("keeps a secret value unmasked for the next step while storage redaction masks it everywhere", async () => {
    const secret = "sk-live-very-secret-9999";
    const { redactRunForStorage } = await import("../redactStorage");
    const server = fakeServer((req) => (req.url.endsWith("/login") ? { status: 200, body: JSON.stringify({ json: { token: secret } }) } : { status: 200 }), 0);
    const r1 = savedRequest("Login", "https://{{host}}/login");
    const r2 = savedRequest("Use", "https://{{host}}/use?t={{tok}}");
    const s1 = node("run-request", { requestId: r1.id, retry: { times: 0, delayMs: 0 }, keeps: [{ id: "k1", path: "$.json.token", name: "tok" }] });
    const s2 = node("run-request", { requestId: r2.id, retry: { times: 0, delayMs: 0 } });
    const run = await runFlow(flowOf([s1, s2], [[s1, "passed", s2]]), ctxOf(server.send, [], [r1, r2], { captureSecrets: [secret] }));
    expect(server.sent[1].url).toBe(`https://api.test/use?t=${secret}`);
    const saved = redactRunForStorage(run, [secret]);
    expect(JSON.stringify(saved)).not.toContain(secret);
  });

  it("applies keeps all together only when every keep succeeds, fails with the missing name, and stops downstream steps", async () => {
    const server = fakeServer(() => ({ status: 200, body: JSON.stringify({ first: "ok" }) }), 0);
    const r1 = savedRequest("First", "https://{{host}}/first");
    const r2 = savedRequest("Second", "https://{{host}}/second");
    const s1 = node("run-request", {
      requestId: r1.id,
      retry: { times: 0, delayMs: 0 },
      keeps: [
        { id: "k1", path: "$.first", name: "first" },
        { id: "k2", path: "$.city", name: "city" },
      ],
    });
    const s2 = node("run-request", { requestId: r2.id, retry: { times: 0, delayMs: 0 } });
    const run = await runFlow(flowOf([s1, s2], [[s1, "passed", s2]]), ctxOf(server.send, [], [r1, r2]));
    expect(run.end).toBe("failed");
    expect(server.urls()).toEqual(["https://api.test/first"]);
    expect(run.stepList[1].status).toBe("failed");
    expect(run.stepList[1].notes).toContain("city is not in the answer.");
    expect(run.stepList[1].attempts?.[0]).toMatchObject({ passed: false, reason: "city is not in the answer" });
    expect(run.stepList[1].varsAfter).toEqual({});
    expect(run.vars).toEqual({});
  });

  it("checks keeps inside each try so retries recover when a later try includes the value", async () => {
    let calls = 0;
    const server = fakeServer(() => (++calls === 1 ? { status: 200, body: "{}" } : { status: 200, body: '{"city":"Paris"}' }), 0);
    const r1 = savedRequest("Fetch", "https://{{host}}/city");
    const r2 = savedRequest("Next", "https://{{host}}/next?c={{city}}");
    const s1 = node("run-request", {
      requestId: r1.id,
      retry: { times: 2, delayMs: 0 },
      keeps: [{ id: "k1", path: "$.city", name: "city" }],
    });
    const s2 = node("run-request", { requestId: r2.id, retry: { times: 0, delayMs: 0 } });
    const run = await runFlow(flowOf([s1, s2], [[s1, "passed", s2]]), ctxOf(server.send, [], [r1, r2]));
    expect(run.end).toBe("passed");
    expect(run.stepList[1].attempts?.map((a) => [a.passed, a.reason])).toEqual([
      [false, "city is not in the answer"],
      [true, undefined],
    ]);
    expect(server.urls()).toEqual(["https://api.test/city", "https://api.test/city", "https://api.test/next?c=Paris"]);
    expect(run.vars).toEqual({ city: "Paris" });
  });

  it("uses trackChanges with takes so setting the same value and unsetting both copy back while untouched takes do not leak", async () => {
    const server = fakeServer(() => ({ status: 200, body: "{}" }), 0);
    const req = savedRequest("Scripted", "https://{{host}}/s?a={{a}}&b={{b}}&c={{c}}&d={{d}}", {
      preScript: `
        rr.vars.set("sameAsTake", "val");
        rr.vars.unset("a");
        rr.vars.unset("onlyTake");
      `,
      postScript: `
        rr.vars.set("d", "fromScript");
      `,
    });
    const setA = node("set-var", { name: "a", value: "origA" });
    const setB = node("set-var", { name: "b", value: "origB" });
    const step = node("run-request", {
      requestId: req.id,
      retry: { times: 0, delayMs: 0 },
      takes: [
        { name: "a", value: "takenA" },
        { name: "b", value: "takenB" },
        { name: "sameAsTake", value: "val" },
        { name: "onlyTake", value: "temp" },
        { name: "untouchedTake", value: "secretTemp" },
        { name: "d", value: "takenD" },
      ],
    });
    const run = await runFlow(
      flowOf([setA, setB, step], [[setA, "next", setB], [setB, "next", step]]),
      ctxOf(server.send, [], [req]),
    );
    expect(run.end).toBe("passed");
    // Pre-script unset `a` before prepareRequest, kept taken `b`, saw taken `d` before post-script.
    expect(server.sent[0].url).toBe("https://api.test/s?a={{a}}&b=takenB&c={{c}}&d=takenD");
    // After the step: `a` was unset by script, `b` restored to origB, `sameAsTake` kept because script explicitly set it,
    // `onlyTake` and `untouchedTake` did not leak, `d` kept script's value.
    expect(run.vars).toEqual({ b: "origB", sameAsTake: "val", d: "fromScript" });
    // `changes` is never persisted on saved ScriptOutput.
    expect(run.stepList[3].child?.results[0].preScript?.changes).toBeUndefined();
    expect(run.stepList[3].child?.results[0].postScript?.changes).toBeUndefined();
  });
});

describe("a value that cannot be kept", () => {
  it("says that the request passed, with the reason as the last note", async () => {
    const req = savedRequest("Get", "https://{{host}}/x");
    const step = { ...runRequestNode(req), keeps: [{ id: "k", name: "city", path: "$.city" }] } as FlowNode;
    const run = await runFlow(flowOf([step], []), ctxOf(fakeServer(() => ({ status: 200 }), 0).send, [], [req]));
    expect(run.stepList[1].child?.results[0].passed).toBe(true);
    expect(run.stepList[1].status).toBe("failed");
    expect(run.stepList[1].notes).toEqual(["The request passed, but the step failed because a value could not be kept.", "city is not in the answer."]);
  });
});

describe("which value fills a placeholder", () => {
  it("is the take, else the variable, else the CSV column, else the environment, also inside a take", async () => {
    const server = fakeServer(() => ({ status: 200 }), 0);
    const req = savedRequest("Get", "https://{{host}}/x?a={{a}}&b={{b}}&c={{c}}&d={{d}}");
    const loop = { ...newNode("loop"), data: { name: "r.csv", text: "a,b,c\ncsv,csv,csv" } } as FlowNode;
    const setA = { ...newNode("set-var"), name: "a", value: "var" } as FlowNode;
    const setB = { ...newNode("set-var"), name: "b", value: "var" } as FlowNode;
    const step = { ...runRequestNode(req), takes: [{ name: "a", value: "take" }, { name: "d", value: "{{a}}-{{c}}-{{host}}" }] } as FlowNode;
    await runFlow(flowOf([setA, setB, loop, step], [[setA, "next", setB], [setB, "next", loop], [loop, "row", step]]), ctxOf(server.send, [], [req], { envVars: { host: "api.test", a: "env", b: "env", c: "env" } }));
    expect(server.urls()).toEqual(["https://api.test/x?a=take&b=var&c=csv&d=var-csv-api.test"]);
  });
});

describe("Stop during a try", () => {
  it.each([undefined, [{ name: "x", value: "y" }]])("keeps what the pre-request script set, with takes %j", async (takes) => {
    const stop = new AbortController();
    const send: SendFn = async (req) => {
      stop.abort();
      return { ok: false, request: req, sentAt: new Date().toISOString(), error: "Request cancelled", durationMs: 1 };
    };
    const req = savedRequest("Get", "https://{{host}}/x", { preScript: 'rr.vars.set("made", "1")' });
    const step = { ...runRequestNode(req), ...(takes ? { takes } : {}) } as FlowNode;
    const run = await runFlow(flowOf([step], []), ctxOf(send, [], [req], { signal: stop.signal }));
    expect(run.end).toBe("cancelled");
    expect(run.vars).toEqual({ made: "1" });
  });
});

describe("a failed keep and the scripts of its tries", () => {
  it.each([undefined, [{ name: "x", value: "y" }]])("keeps what the last try's scripts set and removed, sets no value, and starts each try the same, with takes %j", async (takes) => {
    let calls = 0;
    const server = fakeServer(() => ({ status: 200, body: JSON.stringify({ first: "ok", call: ++calls }) }), 0);
    const req = savedRequest("Get", "https://{{host}}/x?n={{n}}&gone={{gone}}", {
      preScript: 'rr.vars.set("n", (rr.vars.get("n") || "") + "+"); rr.vars.unset("gone");',
      postScript: 'rr.vars.set("createdId", String(rr.response.json().call));',
    });
    const gone = { ...newNode("set-var"), name: "gone", value: "here" } as FlowNode;
    const step = {
      ...runRequestNode(req),
      retry: { times: 1, delayMs: 0 },
      keeps: [{ id: "a", name: "first", path: "$.first" }, { id: "b", name: "city", path: "$.city" }],
      ...(takes ? { takes } : {}),
    } as FlowNode;
    const run = await runFlow(flowOf([gone, step], [[gone, "next", step]]), ctxOf(server.send, [], [req]));
    expect(run.end).toBe("failed");
    expect(server.urls()).toEqual(["https://api.test/x?n=+&gone={{gone}}", "https://api.test/x?n=+&gone={{gone}}"]);
    expect(run.vars).toEqual({ n: "+", createdId: "2" });
  });
});
