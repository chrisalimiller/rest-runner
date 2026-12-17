import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { MAX_SAVED_BODY } from "../run";
import { newRequest } from "../defaults";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import { toWorkspaceFile } from "../workspace";
import type { CaptureRule } from "../capture";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import { runFlow, type FlowRunContext } from "./engine";
import { cleanFlows, newEdge, newFlow, newNode } from "./flows";
import { toFlowsFile } from "./flowFile";
import { loopCaptureSourceIds } from "./progress";
import { captureLoops, toFlowCaptureCsv, toFlowCsvReport, toFlowHtmlReport } from "./flowReport";
import { validateFlow } from "./validate";
import type { Flow, FlowNode, FlowOutput } from "./types";

type Reply = { status: number; body?: string } | "error";

function server(reply: (req: PreparedRequest, n: number) => Reply) {
  const sent: PreparedRequest[] = [];
  const send: SendFn = async (req) => {
    sent.push(req);
    const n = sent.filter((s) => s.url === req.url).length;
    await new Promise((r) => setTimeout(r, 1));
    const base = { request: req, sentAt: new Date().toISOString() };
    const r = reply(req, n);
    if (r === "error") return { ...base, ok: false, error: "connection refused", durationMs: 1 } satisfies SendOutcome;
    const body = r.body ?? "{}";
    return { ...base, ok: true, response: { status: r.status, statusText: "", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 1 } } satisfies SendOutcome;
  };
  return { send, sent };
}

const saved = (name: string, url: string): RequestDef => ({ ...newRequest(), name, url });
const node = <T extends FlowNode["type"]>(type: T, extra: Partial<Extract<FlowNode, { type: T }>> = {}): FlowNode => ({ ...newNode(type), ...extra }) as FlowNode;
const req = (r: RequestDef, times = 0): FlowNode => node("run-request", { requestId: r.id, retry: { times, delayMs: 0 } });
const rule = (id: string, label: string, path: string, source: FlowNode): CaptureRule => ({ id, label, path, sourceNodeId: source.id });

function flowOf(nodes: FlowNode[], wires: [FlowNode, FlowOutput, FlowNode][]): Flow {
  const f = newFlow("Test flow");
  return { ...f, nodes: [f.nodes[0], ...nodes], edges: [newEdge(f.nodes[0].id, "next", nodes[0].id), ...wires.map(([a, o, b]) => newEdge(a.id, o, b.id))] };
}

function ctx(send: SendFn, requests: RequestDef[], extra: Partial<FlowRunContext> = {}): FlowRunContext {
  return { suites: [], findRequest: (id) => requests.find((r) => r.id === id) ?? null, envVars: {}, send, scripts: inlineScriptRunner, signal: new AbortController().signal, ...extra };
}

const csv = (rows: number) => ({ name: "ids.csv", text: `id\n${Array.from({ length: rows }, (_, i) => i + 1).join("\n")}` });
const loopSteps = (run: Awaited<ReturnType<typeof runFlow>>) => run.stepList.filter((s) => s.nodeType === "loop").sort((a, b) => a.index - b.index);

describe("Flows capture", () => {
  it("keeps the step after an inner loop in the outer row and excludes the outer done path", async () => {
    const request = saved("Get account", "https://x.test/account");
    const innerRequest = req(request);
    const outerRequest = req(request);
    const afterOuter = req(request);
    const inner = node("loop", { data: csv(1) });
    const outer = node("loop", { data: csv(1), captures: [rule("value", "Value", "$.value", outerRequest)] });
    const flow = flowOf([outer, inner, innerRequest, outerRequest, afterOuter], [
      [outer, "row", inner], [inner, "row", innerRequest], [innerRequest, "passed", inner],
      [inner, "done", outerRequest], [outerRequest, "passed", outer], [outer, "done", afterOuter],
    ]);
    expect(JSON.parse(toWorkspaceFile([], [], { flows: [flow] })).version).toBe(7);
    expect(loopCaptureSourceIds(flow, outer.id)).toEqual([outerRequest.id]);
    expect(loopCaptureSourceIds(flow, inner.id)).toEqual([innerRequest.id]);
    const s = server((_r, n) => ({ status: 200, body: JSON.stringify({ value: n }) }));
    const run = await runFlow(flow, ctx(s.send, [request]));
    expect(loopSteps(run)[0].rowOutcomes?.[0].captures).toEqual([{ status: "ok", value: 2 }]);
  });

  it("captures a value for each row and keeps the row verdicts", async () => {
    const get = saved("Get account", "https://x.test/a/{{id}}");
    const s = server((r) => (r.url.endsWith("/2") ? { status: 500, body: '{"status":"locked"}' } : { status: 200, body: `{"status":"open","n":${r.url.slice(-1)}}` }));
    const a = req(get);
    const loop = node("loop", { data: csv(3) });
    (loop as { captures?: CaptureRule[] }).captures = [rule("s", "Status", "$.status", a), rule("n", "N", "$.n", a)];
    const run = await runFlow(flowOf([loop, a], [[loop, "row", a]]), ctx(s.send, [get]));
    const l = loopSteps(run)[0];
    expect(l.capture?.columns.map((c) => [c.label, c.sourceLabel])).toEqual([["Status", "Get account"], ["N", "Get account"]]);
    expect(l.rowOutcomes!.map((o) => o.captures)).toEqual([
      [{ status: "ok", value: "open" }, { status: "ok", value: 1 }],
      [{ status: "ok", value: "locked" }, { status: "missing" }],
      [{ status: "ok", value: "open" }, { status: "ok", value: 3 }],
    ]);
    expect(l.rowOutcomes!.map((o) => o.result)).toEqual(["passed", "failed", "passed"]);
    expect(s.sent).toHaveLength(3);
  });

  it("adds nothing to a loop without captures", async () => {
    const get = saved("Get", "https://x.test/a/{{id}}");
    const a = req(get);
    const loop = node("loop", { data: csv(2) });
    const run = await runFlow(flowOf([loop, a], [[loop, "row", a]]), ctx(server(() => ({ status: 200 })).send, [get]));
    const l = loopSteps(run)[0];
    expect("capture" in l).toBe(false);
    expect(l.rowOutcomes!.every((o) => !("captures" in o))).toBe(true);
  });

  it("reads the final try, and no response when the final try fails to connect", async () => {
    const get = saved("Get", "https://x.test/a/{{id}}");
    const a = req(get, 1);
    const loop = node("loop", { data: csv(1) });
    (loop as { captures?: CaptureRule[] }).captures = [rule("s", "S", "$.s", a)];
    const second = server((_r, n) => (n === 1 ? { status: 500, body: '{"s":"A"}' } : { status: 200, body: '{"s":"B"}' }));
    const run = await runFlow(flowOf([loop, a], [[loop, "row", a]]), ctx(second.send, [get]));
    expect(loopSteps(run)[0].rowOutcomes![0].captures).toEqual([{ status: "ok", value: "B" }]);
    const a2 = req(get, 1);
    (loop as { captures?: CaptureRule[] }).captures = [rule("s", "S", "$.s", a2)];
    const failFirst = server((_r, n) => (n === 1 ? { status: 500, body: '{"s":"A"}' } : "error"));
    const run3 = await runFlow(flowOf([loop, a2], [[loop, "row", a2]]), ctx(failFirst.send, [get]));
    expect(loopSteps(run3)[0].rowOutcomes![0].captures).toEqual([{ status: "no-response" }]);
  });

  it("captures from the live body when the saved step report is cut", async () => {
    const get = saved("Get", "https://x.test/a/{{id}}");
    const a = req(get);
    const loop = node("loop", { data: csv(1) });
    (loop as { captures?: CaptureRule[] }).captures = [rule("s", "S", "$.status", a)];
    const body = JSON.stringify({ pad: "p".repeat(MAX_SAVED_BODY + 10), status: "late" });
    const run = await runFlow(flowOf([loop, a], [[loop, "row", a]]), ctx(server(() => ({ status: 200, body })).send, [get]));
    const call = run.stepList.find((s) => s.nodeType === "run-request")!.child!.results[0].outcome!;
    expect(call.ok && call.response.body.length).toBe(MAX_SAVED_BODY);
    expect(structuredClone(loopSteps(run)[0].rowOutcomes![0].captures)).toEqual([{ status: "ok", value: "late" }]);
  });

  it("marks a source step the row never ran as skipped", async () => {
    const get = saved("Get", "https://x.test/a/{{id}}");
    const a = req(get);
    const check = node("if", { condition: { source: "variable", property: "never", op: "eq", expected: "x" } });
    const loop = node("loop", { data: csv(2) });
    (loop as { captures?: CaptureRule[] }).captures = [rule("s", "S", "$.s", a)];
    const run = await runFlow(flowOf([loop, check, a], [[loop, "row", check], [check, "true", a]]), ctx(server(() => ({ status: 200 })).send, [get]));
    expect(loopSteps(run)[0].rowOutcomes!.map((o) => [o.result, o.captures])).toEqual([["skipped", [{ status: "skipped" }]], ["skipped", [{ status: "skipped" }]]]);
  });

  it("gives each execution of a repeated inner loop its own cells, and keeps outer cells out of the inner loop", async () => {
    const outerReq = saved("Outer", "https://x.test/o/{{id}}");
    const innerReq = saved("Inner", "https://x.test/i/{{id}}/{{k}}");
    const o = req(outerReq);
    const i = req(innerReq);
    const inner = node("loop", { data: { name: "k.csv", text: "k\n1\n2" } });
    (inner as { captures?: CaptureRule[] }).captures = [rule("ik", "Inner value", "$.u", i)];
    const outer = node("loop", { data: csv(2) });
    (outer as { captures?: CaptureRule[] }).captures = [rule("ov", "Outer value", "$.u", o)];
    const s = server((r) => ({ status: 200, body: `{"u":"${r.url.split("/").slice(-2).join("-")}"}` }));
    const run = await runFlow(flowOf([outer, o, inner, i], [[outer, "row", o], [o, "passed", inner], [inner, "row", i]]), ctx(s.send, [outerReq, innerReq]));
    const loops = loopSteps(run);
    const outerStep = loops.find((l) => l.nodeId === outer.id)!;
    expect(outerStep.rowOutcomes!.map((r) => r.captures)).toEqual([[{ status: "ok", value: "o-1" }], [{ status: "ok", value: "o-2" }]]);
    const inners = loops.filter((l) => l.nodeId === inner.id);
    expect(inners).toHaveLength(2);
    expect(inners.map((l) => l.row)).toEqual([0, 1]);
    expect(inners.map((l) => l.rowOutcomes!.map((r) => r.captures![0]))).toEqual([
      [{ status: "ok", value: "1-1" }, { status: "ok", value: "1-2" }],
      [{ status: "ok", value: "2-1" }, { status: "ok", value: "2-2" }],
    ]);
  });

  it("shares one row frame between parallel branches", async () => {
    const r1 = saved("One", "https://x.test/1/{{id}}");
    const r2 = saved("Two", "https://x.test/2/{{id}}");
    const par = node("parallel");
    const b1 = req(r1);
    const b2 = req(r2);
    const join = node("join");
    const loop = node("loop", { data: csv(1) });
    (loop as { captures?: CaptureRule[] }).captures = [rule("a", "A", "$.v", b1), rule("b", "B", "$.v", b2)];
    const s = server((r) => ({ status: 200, body: `{"v":"${r.url.includes("/1/") ? "one" : "two"}"}` }));
    const f = flowOf([loop, par, b1, b2, join], [[loop, "row", par], [par, "branches", b1], [par, "branches", b2], [b1, "passed", join], [b2, "passed", join]]);
    const run = await runFlow(f, ctx(s.send, [r1, r2]));
    expect(loopSteps(run)[0].rowOutcomes![0].captures).toEqual([{ status: "ok", value: "one" }, { status: "ok", value: "two" }]);
  });

  it("masks secrets before saving", async () => {
    const get = saved("Get", "https://x.test/a/{{id}}");
    const a = req(get);
    const loop = node("loop", { data: csv(1) });
    (loop as { captures?: CaptureRule[] }).captures = [rule("s", "S", "$.s", a), rule("n", "N", "$.n", a)];
    const run = await runFlow(flowOf([loop, a], [[loop, "row", a]]), ctx(server(() => ({ status: 200, body: '{"s":"key-abcdef","n":98765}' })).send, [get], { captureSecrets: ["key-abcdef", "98765"] }));
    expect(JSON.stringify(loopSteps(run)[0].rowOutcomes![0].captures)).not.toMatch(/abcdef|98765/);
  });
});

describe("Flows capture rules in flows", () => {
  const get = saved("Get", "https://x.test/a/{{id}}");
  const build = (extra: (a: FlowNode, loop: FlowNode) => Partial<CaptureRule>) => {
    const a = req(get);
    const loop = node("loop", { data: csv(1) });
    (loop as { captures?: CaptureRule[] }).captures = [{ id: "c", label: "S", path: "$.s", sourceNodeId: a.id, ...extra(a, loop) }];
    return { flow: flowOf([loop, a], [[loop, "row", a]]), a, loop };
  };
  const errors = (f: Flow) => validateFlow(f, [], (id) => (id === get.id ? get : null)).filter((p) => p.level === "error").map((p) => p.message);

  it("accepts a Run request step inside the loop", () => {
    expect(errors(build(() => ({})).flow)).toEqual([]);
  });

  it("rejects a bad path, a missing source, a step outside the loop and a nested loop's step", () => {
    expect(errors(build(() => ({ path: "$.a[*]" })).flow)[0]).toMatch(/Wildcards/);
    expect(errors(build(() => ({ sourceNodeId: "gone" })).flow)[0]).toMatch(/Pick the Run request step/);
    const outside = build(() => ({}));
    const other = req(get);
    outside.flow.nodes.push(other);
    (outside.loop as { captures: CaptureRule[] }).captures[0].sourceNodeId = other.id;
    expect(errors(outside.flow)[0]).toMatch(/not inside this loop/);

    const a = req(get);
    const innerReq = req(get);
    const inner = node("loop", { data: csv(1) });
    const outer = node("loop", { data: csv(1) });
    (outer as { captures?: CaptureRule[] }).captures = [{ id: "c", label: "S", path: "$.s", sourceNodeId: innerReq.id }];
    const f = flowOf([outer, a, inner, innerReq], [[outer, "row", a], [a, "passed", inner], [inner, "row", innerReq]]);
    expect(errors(f)[0]).toMatch(/nested in this one/);
  });

  it("survives clean, import and duplicate, and bumps the file version", () => {
    const { flow, a } = build(() => ({}));
    const cleaned = cleanFlows(JSON.parse(JSON.stringify([flow])));
    expect((cleaned[0].nodes.find((n) => n.type === "loop") as { captures: CaptureRule[] }).captures).toEqual([{ id: "c", label: "S", path: "$.s", sourceNodeId: a.id }]);
    expect(JSON.parse(toFlowsFile([flow], [], [])).version).toBe(4);
    expect(JSON.parse(toFlowsFile([{ ...flow, nodes: flow.nodes.map((n) => (n.type === "loop" ? { ...n, captures: undefined } : n)) as FlowNode[] }], [], [])).version).toBe(1);
    const bad = JSON.parse(JSON.stringify([flow]));
    bad[0].nodes.find((n: FlowNode) => n.type === "loop").captures = [{ id: "x", label: "S", path: "$.s" }, 5, { id: "y", label: "L", path: "$.l", sourceNodeId: a.id }];
    expect((cleanFlows(bad)[0].nodes.find((n) => n.type === "loop") as { captures: CaptureRule[] }).captures.map((c) => c.id)).toEqual(["y"]);
  });
});

describe("Flows capture reports", () => {
  const getA = saved("Get A", "https://x.test/a/{{id}}");
  const getB = saved("Get B", "https://x.test/b/{{id}}");

  async function nestedRun(secrets: string[] = []) {
    const a = req(getA);
    const b = req(getB);
    const inner = node("loop", { data: { name: "k.csv", text: "k\n1\n2" } });
    (inner as { captures?: CaptureRule[] }).captures = [rule("iv", "Inner", "$.v", b)];
    const outer = node("loop", { data: csv(2) });
    (outer as { captures?: CaptureRule[] }).captures = [rule("ov", "Outer", "$.v", a), rule("on", "Nothing", "$.n", a), rule("oe", "=Evil", "$.e", a)];
    const s = server((r) => (r.url.includes("/a/") ? { status: 200, body: `{"v":"<i>${r.url.slice(-1)}</i>","n":null,"e":"=1+1"}` } : { status: 200, body: `{"v":"secret-${r.url.slice(-1)}"}` }));
    const f = flowOf([outer, a, inner, b], [[outer, "row", a], [a, "passed", inner], [inner, "row", b]]);
    return runFlow(f, ctx(s.send, [getA, getB], { captureSecrets: secrets }));
  }

  it("writes one captured-values line per row of every loop execution, with null kept apart", async () => {
    const run = await nestedRun();
    const lines = toFlowCaptureCsv(run).replace(/^\uFEFF/, "").split("\r\n").filter(Boolean);
    expect(lines[0]).toBe("loop_run,loop_name,branch,outer_row,row,row_result,row_reason,Outer,Outer status,Nothing,Nothing status,'=Evil,'=Evil status,Inner,Inner status");
    expect(lines).toHaveLength(1 + 2 + 4);
    expect(lines[1]).toMatch(/^\d+,Loop over ids\.csv,,,1,passed,,<i>1<\/i>,ok,,null,'=1\+1,ok,,$/);
    const innerLines = lines.filter((l) => l.includes("Loop over k.csv"));
    expect(innerLines.map((l) => l.split(",").slice(0, 5).join(","))).toHaveLength(4);
    expect(new Set(innerLines.map((l) => l.split(",")[0])).size).toBe(2);
    expect(innerLines[0]).toMatch(/,,,,secret-1,ok$/);
  });

  it("shows captured columns in the Rows HTML, escaped, and leaves the step CSV header as it was", async () => {
    const run = await nestedRun();
    const html = toFlowHtmlReport(run);
    expect(html).toContain("&lt;i&gt;1&lt;/i&gt;");
    expect(html).not.toContain("<i>1</i>");
    expect(html).toContain("<th");
    const plain = toFlowCsvReport(run).replace(/^\uFEFF/, "").split("\r\n")[0];
    expect(plain.endsWith(",flow_result,row_result,row_reason")).toBe(true);
  });

  it("masks secrets in the HTML and captured CSV", async () => {
    const run = await nestedRun(["secret-1"]);
    expect(toFlowCaptureCsv(run, { secrets: ["secret-1"] })).not.toContain("secret-1");
    expect(toFlowHtmlReport(run, { secrets: ["secret-1"] })).not.toContain("secret-1");
  });

  it("reads runs saved before capture as before", async () => {
    const a = req(getA);
    const loop = node("loop", { data: csv(1) });
    const run = await runFlow(flowOf([loop, a], [[loop, "row", a]]), ctx(server(() => ({ status: 200 })).send, [getA]));
    expect(captureLoops(run)).toEqual([]);
    expect(toFlowCaptureCsv(run).replace(/^\uFEFF/, "").trim()).toBe("loop_run,loop_name,branch,outer_row,row,row_result,row_reason");
    const html = toFlowHtmlReport(run);
    expect(html).toContain("<tr><th>Row</th><th>Result</th><th>Time</th><th>Reason</th></tr>");
  });
});
