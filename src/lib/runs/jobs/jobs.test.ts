import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setImmediate as turn } from "node:timers/promises";
import { newRequest } from "../../defaults";
import { newEdge, newFlow, newNode } from "../../flows/flows";
import { getFlowRun, listFlowRuns } from "../../flows/flowRunStore";
import type { Flow, FlowNode, FlowPart, ScheduleNode } from "../../flows/types";
import { result } from "../../idb";
import { libraryStore } from "../../library/libraryStore";
import { DEFAULT_BATCH_OPTIONS } from "../../batch";
import { newCaptureRule } from "../../capture";
import { getRun, listRuns } from "../../runStore";
import { migrateCase, resolveSuites } from "../../testing/caseRequest";
import { newSuite, newTestCase } from "../../testing/suites";
import { getTestRun, listTestRuns } from "../../testing/testRunStore";
import { executeScript } from "../../testing/sandbox";
import type { SavedSuite, TestSuite } from "../../testing/types";
import { installFakeIndexedDb } from "../../tools/fakeIndexedDbHelper";
import type { PreparedRequest, RequestDef, SendOutcome } from "../../types";
import { resetSchedulerForTests, tick } from "../../flows/scheduler";
import { resetRunsForTests, running, runs, stop, unsettled, watch } from "../registry";
import { clearRuns, closeRunsForTests, deleteRuns, listRunPage, readRun } from "../runStore";
import { PIECES, RUNS_DB } from "../trim";
import { startRun } from "../startRun";
import { csvItem, csvJob, type CsvView } from "./csv";
import { flowItem, flowJob, type FlowView } from "./flow";
import { suiteItem, suiteJob, type SuiteView } from "./suite";

const CLOSED = "The app closed during this run. The last results may be missing.";

/** The server: counts every call, and holds back those to a path until it is let go. */
const server = vi.hoisted(() => ({
  calls: [] as string[],
  held: new Map<string, () => void>(),
  hold: new Set<string>(),
  status: (_url: string): number => 200,
  body: (_url: string): string => "{}",
  gate: undefined as ((path: string) => Promise<number>) | undefined,
}));
vi.mock("../../http", async (original) => ({
  ...(await original<object>()),
  sendRequest: async (request: PreparedRequest, signal?: AbortSignal): Promise<SendOutcome> => {
    const path = new URL(request.url).pathname + new URL(request.url).search;
    server.calls.push(path);
    const status = server.gate ? await server.gate(path) : undefined;
    if (server.hold.has(path))
      await new Promise<void>((resolve) => {
        server.held.set(path, resolve);
        signal?.addEventListener("abort", () => resolve());
      });
    const sentAt = new Date().toISOString();
    if (signal?.aborted) return { ok: false, request, sentAt, error: "Request cancelled", kind: "cancelled", durationMs: 1 };
    if (status === 0) return { ok: false, request, sentAt, error: "Synthetic network failure", kind: "connection", durationMs: 1 };
    const body = server.body(path);
    return { ok: true, request, sentAt, response: { status: status ?? server.status(path), statusText: "", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 1 } };
  },
}));

/** Scripts run here at once: node has no Worker. */
class InlineWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  dead = false;
  postMessage({ code, ctx, timeoutMs }: { code: string; ctx: never; timeoutMs: number }) {
    void Promise.resolve(executeScript(code, ctx, timeoutMs)).then((output) => !this.dead && this.onmessage?.({ data: { output } }));
  }
  terminate() {
    this.dead = true;
  }
}

const request = (path: string, extra: Partial<RequestDef> = {}): RequestDef => ({ ...newRequest(), name: path, url: `https://api.test/${path}`, ...extra });
const suiteOf = (...paths: string[]): TestSuite => ({ ...newSuite("Made up"), cases: paths.map((p) => ({ ...newTestCase(), name: p, request: request(p) })) });
function chain(...nodes: FlowNode[]): Flow {
  const flow = newFlow("Probe");
  const edges = nodes.map((n, i) => newEdge(i ? nodes[i - 1].id : flow.nodes[0].id, i ? "passed" : "next", n.id));
  return { ...flow, nodes: [...flow.nodes, ...nodes], edges };
}
const runSuiteNode = (suite: { id: string }, times = 0) => ({ ...newNode("run-suite"), type: "run-suite", suiteId: suite.id, retry: { times, delayMs: 0 } }) as FlowNode;
const runRequestNode = (r: RequestDef) => ({ ...newNode("run-request"), type: "run-request", requestId: r.id, retry: { times: 0, delayMs: 0 } }) as FlowNode;
const library = (over: { suites?: TestSuite[]; flows?: Flow[]; requests?: RequestDef[] }) =>
  libraryStore.update((now) => ({
    ...now,
    suites: (over.suites ?? []).map((s) => ({ ...s, cases: s.cases.map((c) => migrateCase(c, () => null)) })),
    flows: over.flows ?? [],
    collections: [{ id: "c", name: "C", items: (over.requests ?? []).map((r) => ({ id: r.id, kind: "request", request: r, examples: [] })) }] as never,
  }));
const over = (item: string) => vi.waitFor(() => expect(watch(item)?.view).toMatchObject({ running: false }), { timeout: 4000 });
const saved = (item: string) => vi.waitFor(() => expect((watch(item)!.view as { runId?: string; savedRunId?: string }).runId ?? (watch(item)!.view as { savedRunId?: string }).savedRunId).toBeTruthy(), { timeout: 4000 });
const calls = (n: number) => vi.waitFor(() => expect(server.calls).toHaveLength(n), { timeout: 4000 });
/** What the run stored so far is written, and then the app is gone. */
async function crash(id: string, items: number) {
  await vi.waitFor(async () => expect((await readRun(id))?.items.length).toBeGreaterThanOrEqual(items), { timeout: 5000 });
  await closeRunsForTests();
}

beforeAll(installFakeIndexedDb);
beforeEach(() => {
  vi.stubGlobal("Worker", InlineWorker);
  // The library writes a change of several lists only when storage takes it.
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
  server.calls = [];
  server.hold.clear();
  server.held.clear();
  server.status = () => 200;
  server.body = () => "{}";
  server.gate = undefined;
});
afterEach(async () => {
  resetRunsForTests();
  resetSchedulerForTests();
  await closeRunsForTests();
  await new Promise((resolve) => (indexedDB.deleteDatabase("rest-runner-runs").onsuccess = resolve));
});

describe("a suite run", () => {
  it("is saved case by case, and the finished run reads the same as when it was saved whole", async () => {
    const suite = suiteOf("a", "b", "c");
    server.status = (p) => (p === "/b" ? 500 : 200);
    startRun(suiteJob(suite, null), { ask: false });
    await saved(suiteItem(suite.id));
    const view = watch(suiteItem(suite.id))!.view as { runId: string; results: unknown[] };
    const run = (await getTestRun(view.runId))!;
    expect(run.results.map((r) => [r.caseName, r.passed])).toEqual([["a", true], ["b", false], ["c", true]]);
    expect(run).toMatchObject({ end: "completed", completed: 3, passed: 2, failed: 1 });
    expect(await listTestRuns()).toMatchObject([{ id: run.id, passed: 2, failed: 1 }]);
    expect((await listRunPage())[0].summary).toMatchObject({ state: { at: "ended" }, cause: "b: Status code equals 200 (Got 500)" });
    expect(server.calls).toEqual(["/a", "/b", "/c"]);
  });

  it("cut off by the app closing keeps its first cases and says so", async () => {
    const suite = suiteOf("a", "b", "c");
    server.hold.add("/c");
    startRun(suiteJob(suite, null), { ask: false });
    const { id } = watch(suiteItem(suite.id))!;
    expect(await listTestRuns()).toEqual([]);
    await crash(id, 2);
    expect(await listTestRuns()).toMatchObject([{ id, broken: CLOSED, passed: 2, failed: 0, completed: 2 }]);
    const run = (await getTestRun(id))!;
    expect(run).toMatchObject({ broken: CLOSED, passed: 2, plannedCases: 3 });
    expect(run.results.map((r) => r.caseName)).toEqual(["a", "b"]);
    expect(run.log.map((l) => l.message)).toContain(CLOSED);
  });
});

describe("a saved request that changes during a run", () => {
  const linkedSuite = () => ({ ...newSuite("Linked"), cases: ["a", "b"].map((id) => ({ ...newTestCase(), id: `case-${id}`, name: id, request: { kind: "linked" as const, requestId: id, overrides: {} } })) });
  const setUp = (flows: Flow[], suite: SavedSuite) => {
    library({ flows, requests: ["a", "b"].map((id) => request(id, { id })) });
    libraryStore.update((now) => ({ ...now, suites: [suite] }));
  };
  const change = () => libraryStore.update((now) => ({ ...now, collections: now.collections.map((c) => ({ ...c, items: c.items.map((n) => (n.kind === "request" ? { ...n, request: { ...n.request, url: `${n.request.url}/changed` } } : n)) })) }));
  const resolved = () => resolveSuites(libraryStore.get().suites, libraryStore.get().collections)[0];

  it("does not reach a suite run that has started, and reaches the next one", async () => {
    setUp([], linkedSuite());
    server.hold.add("/a");
    startRun(suiteJob(resolved(), null), { ask: false });
    await calls(1);
    change();
    server.held.get("/a")!();
    await saved(suiteItem(resolved().id));
    expect(server.calls).toEqual(["/a", "/b"]);
    startRun(suiteJob(resolved(), null), { ask: false });
    await calls(4);
    expect(server.calls.slice(2)).toEqual(["/a/changed", "/b/changed"]);
    await over(suiteItem(resolved().id));
  });

  it("does not reach a flow run that has started, and reaches the next one", async () => {
    const suite = linkedSuite();
    const caseNode = { ...newNode("run-case"), type: "run-case", suiteId: suite.id, caseId: "case-a", retry: { times: 0, delayMs: 0 } } as FlowNode;
    const flow = chain(caseNode, runSuiteNode(suite), runRequestNode(request("b", { id: "b" })));
    setUp([flow], suite);
    server.hold.add("/a");
    startRun(flowJob(flow, null), { ask: false });
    await calls(1);
    change();
    server.hold.clear();
    server.held.get("/a")!();
    await over(flowItem(flow.id));
    expect(server.calls).toEqual(["/a", "/a", "/b", "/b"]);
    startRun(flowJob(flow, null), { ask: false });
    await calls(8);
    expect(server.calls.slice(4)).toEqual(["/a/changed", "/a/changed", "/b/changed", "/b/changed"]);
    await over(flowItem(flow.id));
  });
});

describe("a CSV run", () => {
  const rows = [{ n: "1" }, { n: "2" }, { n: "3" }];
  const plan = (def: RequestDef) => ({ def, options: { ...DEFAULT_BATCH_OPTIONS, concurrency: 1 }, rules: [], file: { name: "rows.csv", id: "f", data: { headers: ["n"], rows, warnings: [] } as never }, rows, missing: [] });

  it("gives a column picked while it runs to every saved row", async () => {
    const def = request("row?n={{n}}");
    server.body = (p) => JSON.stringify({ at: p });
    server.hold.add("/row?n=2");
    startRun(csvJob(plan(def), null, {}), { ask: false });
    await calls(2);
    (watch(csvItem(def.id))!.view as { addColumn: (r: unknown) => void }).addColumn({ ...newCaptureRule(), path: "$.at", label: "At" });
    server.held.get("/row?n=2")!();
    await saved(csvItem(def.id));
    const run = (await getRun(watch(csvItem(def.id))!.id))!;
    expect(run.entries.map((e) => (e.captures?.[0] as { value?: string }).value)).toEqual(["/row?n=1", "/row?n=2", "/row?n=3"]);
    expect(server.calls).toHaveLength(3);
  });

  it("cut off by the app closing keeps its first rows, and says how many were sent", async () => {
    const def = request("row?n={{n}}");
    server.hold.add("/row?n=3");
    startRun(csvJob(plan(def), null, {}), { ask: false });
    const { id } = watch(csvItem(def.id))!;
    await crash(id, 2);
    expect(await listRuns()).toMatchObject([{ id, broken: CLOSED, passed: 2, completed: 2, totalRows: 3 }]);
    const run = (await getRun(id))!;
    expect(run.entries.map((e) => e.index)).toEqual([0, 1]);
    expect(run.log.at(-1)!.message).toBe("Finished: 2 of 3 sent, 2 passed, 0 failed.");
  });

  it("stopped before any row leaves nothing behind", async () => {
    const def = request("row?n={{n}}");
    server.hold.add("/row?n=1");
    startRun(csvJob(plan(def), null, {}), { ask: false });
    await calls(1);
    stop(watch(csvItem(def.id))!.id);
    await over(csvItem(def.id));
    await vi.waitFor(async () => expect(await listRunPage()).toEqual([]));
  });

  it("a script that is running when nobody watches any more still leads to its send", async () => {
    const def = request("row?n={{n}}", { preScript: "rr.vars.set('x', '1')" });
    startRun(csvJob(plan(def), null, {}), { ask: false });
    await saved(csvItem(def.id));
    expect(server.calls).toHaveLength(3);
  });
});

describe("a flow run", () => {
  it("saves each case of a Run suite step as it finishes, and joins them again", async () => {
    const suite = suiteOf("a", "b", "c");
    library({ suites: [suite] });
    const flow = chain(runSuiteNode(suite));
    server.hold.add("/b");
    startRun(flowJob(flow, null), { ask: false });
    const { id } = watch(flowItem(flow.id))!;
    await vi.waitFor(async () => expect(JSON.stringify((await readRun(id))?.items ?? [])).toContain('"part":"case"'), { timeout: 5000 });
    expect(await listTestRuns()).toEqual([]);
    server.held.get("/b")!();
    await saved(flowItem(flow.id));
    const run = (await getFlowRun(id))!;
    const step = run.stepList.find((s) => s.nodeType === "run-suite")!;
    expect(step.child!.results.map((r) => r.caseName)).toEqual(["a", "b", "c"]);
    expect(run).toMatchObject({ end: "passed", passedSteps: 1, steps: 2 });
    const live = watch(flowItem(flow.id))!.view as { steps: unknown[] };
    expect(run.stepList).toEqual(JSON.parse(JSON.stringify(live.steps)));
    const [child] = await listTestRuns();
    expect((await getTestRun(child.id))!.results).toHaveLength(3);
  });

  it("keeps only the last try of a suite step", async () => {
    const suite = suiteOf("a", "b");
    suite.options = { ...suite.options, stopOnFailure: true };
    library({ suites: [suite] });
    const flow = chain(runSuiteNode(suite, 1));
    let tries = 0;
    server.status = (p) => (p === "/a" && ++tries === 2 ? 500 : p === "/b" ? 500 : 200);
    startRun(flowJob(flow, null), { ask: false });
    await saved(flowItem(flow.id));
    const step = (await getFlowRun(watch(flowItem(flow.id))!.id))!.stepList[1];
    expect(server.calls).toEqual(["/a", "/b", "/a"]);
    expect(step.child!.results.map((r) => [r.caseName, r.passed])).toEqual([["a", false]]);
  });

  it("saves how each row of a loop ended, with its steps", async () => {
    const def = request("row");
    const loop = { ...newNode("loop"), type: "loop", data: { name: "rows.csv", text: "value\nx\ny" } } as FlowNode;
    const send = runRequestNode(def);
    const flow = chain(loop);
    flow.nodes.push(send);
    flow.edges.push(newEdge(loop.id, "row", send.id));
    library({ requests: [def] });
    server.hold.add("/row");
    startRun(flowJob(flow, null), { ask: false });
    const { id } = watch(flowItem(flow.id))!;
    await calls(1);
    server.held.get("/row")!();
    await calls(2);
    await crash(id, 4);
    const run = (await getFlowRun(id))!;
    expect(run).toMatchObject({ broken: CLOSED, endReason: CLOSED });
    expect(run.stepList.map((s) => [s.nodeType, s.status, s.rowResult])).toEqual([
      ["start", "done", undefined],
      ["loop", "cancelled", undefined],
      ["run-request", "passed", "passed"],
      ["run-request", "cancelled", undefined],
    ]);
    expect(run.stepList[1].rowOutcomes).toMatchObject([{ row: 0, result: "passed" }]);
    expect(await listFlowRuns()).toMatchObject([{ id, broken: CLOSED, steps: run.stepList.length, passedSteps: 1 }]);
  });

  it("cut off inside a suite step keeps the cases that were done", async () => {
    const suite = suiteOf("a", "b");
    library({ suites: [suite] });
    const flow = chain(runSuiteNode(suite));
    server.hold.add("/b");
    startRun(flowJob(flow, null), { ask: false });
    const { id } = watch(flowItem(flow.id))!;
    await crash(id, 3);
    const step = (await getFlowRun(id))!.stepList[1];
    expect(step.notes).toEqual(["The app closed before this step finished."]);
    expect(step.child).toMatchObject({ broken: CLOSED, completed: 1, plannedCases: 2 });
  });

  it("runs the request it started with, and Stop ends its tries", async () => {
    const def = request("original");
    library({ requests: [def] });
    const node = { ...runRequestNode(def), retry: { times: 3, delayMs: 0 } } as FlowNode;
    const flow = chain(node);
    server.status = () => 500;
    server.hold.add("/original");
    startRun(flowJob(flow, null), { ask: false });
    await calls(1);
    library({ requests: [] });
    server.held.get("/original")!();
    await calls(2);
    stop(watch(flowItem(flow.id))!.id);
    await over(flowItem(flow.id));
    expect(server.calls).toEqual(["/original", "/original"]);
    expect(watch(flowItem(flow.id))!.view).toMatchObject({ end: "cancelled" });
  });

  it("that cannot start saves nothing and says why", async () => {
    const flow = chain(runRequestNode(request("gone")));
    library({});
    startRun(flowJob(flow, null), { ask: false });
    await over(flowItem(flow.id));
    expect((watch(flowItem(flow.id))!.view as { error: string }).error).toMatch(/^The flow can't start: /);
    expect(await listRunPage()).toEqual([]);
  });
});

describe("schedules", () => {
  const due = (id?: string) => ({ ...newNode("schedule"), ...(id ? { id } : {}), enabled: true, schedule: { kind: "interval", minutes: 1 } }) as ScheduleNode;
  const start = new Date(2026, 0, 1, 12, 0, 30);
  const later = new Date(2026, 0, 1, 12, 1, 10);
  const state = () => JSON.parse(localStorage.getItem("rest-runner.flow-schedules") ?? "{}");
  it("two that come due together for one flow: one runs, the other is recorded as skipped", async () => {
    const def = request("scheduled");
    const [a, b] = [due("a"), due("b")];
    const node = runRequestNode(def);
    const flow: Flow = { ...newFlow(), nodes: [a, b, node], edges: [newEdge("a", "next", node.id), newEdge("b", "next", node.id)] };
    library({ flows: [flow], requests: [def] });
    tick(start);
    tick(later);
    tick(later);
    await over(flowItem(flow.id));
    expect(server.calls).toEqual(["/scheduled"]);
    expect(state().a.ranDue).toBe(later.toISOString().slice(0, 17) + "00.000Z");
    expect(state().b.ranDue).toBeUndefined();
    expect(state().b.skipped).toEqual({ due: state().a.ranDue, reason: "the flow was already running" });
    // It is not offered again.
    tick(later);
    expect(running()).toEqual([]);
    expect(server.calls).toHaveLength(1);
  });

  it("one that comes due while its flow runs is skipped with the reason", async () => {
    const def = request("scheduled");
    const node = runRequestNode(def);
    const flow: Flow = { ...newFlow(), nodes: [due("a"), node], edges: [newEdge("a", "next", node.id)] };
    library({ flows: [flow], requests: [def] });
    tick(start);
    server.hold.add("/scheduled");
    startRun(flowJob(flow, null, { entryNodeId: "a" }), { ask: false });
    await calls(1);
    tick(later);
    expect(state().a).toMatchObject({ skipped: { reason: "the previous run was still going" } });
    expect(state().a.ranDue).toBeUndefined();
    server.held.get("/scheduled")!();
    await over(flowItem(flow.id));
    expect(server.calls).toHaveLength(1);
  });
});

type RunAction = "start" | "again" | "first" | "last" | "stop" | "tick" | "flush" | "full" | "reopen" | "delete" | "clear";
type Trial = {
  kind: "suite" | "csv" | "flow";
  cases: number[];
  rows: number[];
  branches: number[][];
  actions: RunAction[];
};

function trialFor(seed: number): Trial {
  let state = seed >>> 0;
  const pick = (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 16) % n;
  };
  const status = () => [200, 200, 200, 500, 0][pick(5)];
  const actions: RunAction[] = ["start", "again", "first", "first", "last", "stop", "tick", "flush", "full", "reopen", "delete", "clear"];
  const prefix: RunAction[] = seed % 4 === 0 ? ["start", "first", "full", "reopen"] : ["start"];
  return {
    kind: (["suite", "csv", "flow"] as const)[pick(3)],
    cases: Array.from({ length: 1 + pick(3) }, status),
    rows: Array.from({ length: 2 + pick(2) }, status),
    branches: Array.from({ length: 2 }, () => Array.from({ length: 1 + pick(3) }, status)),
    actions: [...prefix, ...Array.from({ length: 8 + pick(9) }, () => actions[pick(actions.length)])],
  };
}

type Call = { path: string; status: number; retries?: number[] };
const caseCalls = (trial: Trial): Call[] => trial.cases.map((status, i) => ({ path: `/case-${i}`, status }));
const rowCalls = (trial: Trial): Call[] => trial.rows.map((status, i) => ({ path: `/row?n=${i}`, status }));
const branchCalls = (trial: Trial) => trial.branches.map(([status, ...retries], i) => ({ path: `/branch-${i}`, status, retries }));
const tail: Call = { path: "/after-join", status: 200 };

/** Each stage opens together. The next opens when the last outstanding call succeeds or exhausts its tries. */
class RunModel {
  readonly pending = new Map<string, Call>();
  readonly answers: Call[] = [];
  private readonly stages: Call[][];

  constructor(trial: Trial, private readonly sent: string[]) {
    const cases = caseCalls(trial).map((call) => [call]);
    const rows = rowCalls(trial).map((call) => [call]);
    const reachesJoin = trial.branches.some((attempts) => attempts.includes(200));
    const parallel = [branchCalls(trial), ...(reachesJoin ? [[tail]] : [])];
    this.stages = trial.kind === "suite" ? cases : trial.kind === "csv" ? rows
      : [...cases, ...(trial.cases.every((status) => status === 200) ? rows : parallel)];
    this.advance();
  }

  private send(call: Call) {
    this.pending.set(call.path, call);
    this.sent.push(call.path);
  }

  private advance() {
    if (!this.pending.size) this.stages.shift()?.forEach((call) => this.send(call));
  }

  answer(path: string) {
    const call = this.pending.get(path)!;
    this.pending.delete(path);
    if (call.status !== 200 && call.retries?.length) {
      const [status, ...retries] = call.retries;
      this.send({ path, status, retries });
    } else {
      this.answers.push(call);
    }
    this.advance();
  }

  stop() {
    this.pending.clear();
    this.stages.length = 0;
  }
}

function propertyJobs(trial: Trial) {
  const cases = caseCalls(trial);
  const suite = suiteOf(...cases.map((call) => call.path.slice(1)));
  suite.options = { ...suite.options, stopOnFailure: false };
  const rows = trial.rows.map((_, i) => ({ n: String(i) }));
  const def = request("row?n={{n}}");
  const csv = csvJob({
    def, rows, options: { ...DEFAULT_BATCH_OPTIONS, concurrency: 1, stopOnFailure: false }, rules: [], missing: [],
    file: { id: "rows", name: "rows.csv", data: { headers: ["n"], rows, warnings: [], delimiter: "," } },
  }, null, {});
  const flow = newFlow("Probe");
  const schedule = { ...newNode("schedule"), type: "schedule", enabled: true, schedule: { kind: "interval", minutes: 1 } } as const;
  const suiteNode = runSuiteNode(suite);
  const condition = newNode("if");
  const loop = { ...newNode("loop"), type: "loop", data: { name: "rows.csv", text: `n\n${rows.map((row) => row.n).join("\n")}` } } as const;
  const row = runRequestNode(def);
  const parallel = newNode("parallel");
  const join = newNode("join");
  const branches = branchCalls(trial).map((call) => request(call.path.slice(1)));
  const branchNodes = branches.map((r, i) => ({
    ...runRequestNode(r), retry: { times: trial.branches[i].length - 1, delayMs: 0 },
  }) as FlowNode);
  const after = request(tail.path.slice(1));
  const afterNode = runRequestNode(after);
  flow.nodes.push(schedule, suiteNode, condition, loop, row, parallel, ...branchNodes, join, afterNode);
  flow.edges.push(
    newEdge(flow.nodes[0].id, "next", suiteNode.id), newEdge(schedule.id, "next", suiteNode.id),
    newEdge(suiteNode.id, "passed", condition.id), newEdge(suiteNode.id, "failed", condition.id),
    newEdge(condition.id, "true", loop.id), newEdge(loop.id, "row", row.id),
    newEdge(condition.id, "false", parallel.id),
    ...branchNodes.flatMap((node) => [newEdge(parallel.id, "branches", node.id), newEdge(node.id, "passed", join.id)]),
    newEdge(join.id, "passed", afterNode.id), newEdge(join.id, "failed", afterNode.id),
  );
  library({ suites: [suite], requests: [def, ...branches, after], flows: trial.kind === "flow" ? [flow] : [] });
  return {
    item: trial.kind === "suite" ? suiteItem(suite.id) : trial.kind === "csv" ? csv.item : flowItem(flow.id),
    scheduleId: schedule.id,
    start(onStarted: (id: string) => void, onBusy: () => void) {
      const options = { ask: false, onStarted, onBusy } as const;
      if (trial.kind === "suite") startRun(suiteJob(suite, null), options);
      else if (trial.kind === "csv") startRun(csv, options);
      else startRun(flowJob(flow, null), options);
    },
  };
}

const plain = <T>(data: T): T => JSON.parse(JSON.stringify(data));
const jobTurn = async () => {
  // The sender holds every call. Between actions the runners have only promise continuations,
  // fake timers and fake IndexedDB work. Leave real setImmediate available to IndexedDB.
  await vi.advanceTimersByTimeAsync(0);
  await turn();
};
async function untilJob(check: () => boolean | Promise<boolean>, message: string) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await jobTurn();
  }
  throw new Error(message);
}

async function checkPropertyRun(trial: Trial, id: string, answers: Call[], cut: boolean) {
  const saved = (await readRun(id))!;
  expect(saved.run.summary.state.at).toBe(cut ? "broken" : "ended");
  const live = cut ? undefined : runs().find((run) => run.id === id);
  const counts = saved.run.summary.counts;
  if (trial.kind === "suite") {
    const run = (await getTestRun(id))!;
    const passed = answers.filter((call) => call.status === 200).length;
    const failed = answers.length - passed;
    expect(run.results.map((r) => [`/${r.caseName}`, r.passed])).toEqual(answers.map((call) => [call.path, call.status === 200]));
    expect(run).toMatchObject({ passed, failed, completed: answers.length, plannedCases: trial.cases.length });
    expect(counts).toMatchObject({ passed, failed, planned: trial.cases.length });
    expect((await listTestRuns()).find((r) => r.id === id)).toMatchObject({
      passed, failed, completed: answers.length, finishedAt: run.finishedAt, ...(cut ? { broken: CLOSED } : {}),
    });
    if (cut) {
      expect(run.broken).toBe(CLOSED);
      expect(run.log.at(-2)?.message).toBe(CLOSED);
      const unit = trial.cases.length === 1 ? "case run" : "case runs";
      expect(run.log.at(-1)?.message).toBe(
        `Finished: ${answers.length} of ${trial.cases.length} ${unit} done, ${passed} passed, ${failed} failed; ${passed} of ${answers.length} checks passed.`,
      );
    } else if (live?.kind === "suite") {
      const view = live.view as SuiteView;
      expect(run.results).toEqual(plain(view.results));
      expect(run.end).toBe(view.end);
    }
  } else if (trial.kind === "csv") {
    const run = (await getRun(id))!;
    const passed = answers.filter((call) => call.status === 200).length;
    const failed = answers.length - passed;
    expect(run.entries.map((r) => [`/row?n=${r.index}`, !r.failed])).toEqual(answers.map((call) => [call.path, call.status === 200]));
    expect(run).toMatchObject({ passed, failed, completed: answers.length, totalRows: trial.rows.length });
    expect(counts).toMatchObject({ passed, failed, planned: trial.rows.length });
    expect((await listRuns()).find((r) => r.id === id)).toMatchObject({
      passed, failed, completed: answers.length, finishedAt: run.finishedAt, ...(cut ? { broken: CLOSED } : {}),
    });
    if (cut) {
      expect(run.broken).toBe(CLOSED);
      expect(run.log.at(-2)?.message).toBe(CLOSED);
      expect(run.log.at(-1)?.message).toBe(`Finished: ${answers.length} of ${trial.rows.length} sent, ${passed} passed, ${failed} failed.`);
    } else if (live?.kind === "csv") {
      const view = live.view as CsvView;
      expect(run.entries.map(({ notes: _notes, ...entry }) => entry)).toEqual(plain(view.results));
      expect(run.end).toBe(view.end);
    }
  } else {
    const run = (await getFlowRun(id))!;
    const completed = run.stepList.filter((step) => step.attempts);
    const passed = completed.filter((step) => step.status === "passed").length;
    const failed = completed.filter((step) => step.status === "failed").length;
    expect(run.stepList.map((step) => step.index)).toEqual(run.stepList.map((_, i) => i));
    expect(counts).toMatchObject({ passed, failed, planned: passed + failed });
    expect(run).toMatchObject({ passedSteps: passed, failedSteps: failed, steps: run.stepList.length });
    const listRow = (await listFlowRuns()).find((r) => r.id === id);
    expect(listRow).toMatchObject({
      passedSteps: passed, failedSteps: failed, finishedAt: run.finishedAt, ...(cut ? { broken: CLOSED } : {}),
    });
    expect(listRow?.steps).toBe(run.stepList.length);
    const child = run.stepList.find((step) => step.nodeType === "run-suite")?.child;
    expect(child?.results.map((r) => [`/${r.caseName}`, r.passed]) ?? []).toEqual(
      answers.filter((call) => call.path.startsWith("/case-")).map((call) => [call.path, call.status === 200]),
    );
    const loop = run.stepList.find((step) => step.nodeType === "loop");
    expect(loop?.rowOutcomes?.map((row) => [row.row, row.result]) ?? []).toEqual(
      answers.filter((call) => call.path.startsWith("/row?")).map((call) => [Number(call.path.at(-1)), call.status === 200 ? "passed" : "failed"]),
    );
    const requestSteps = run.stepList.flatMap((step) => {
      if (step.nodeType !== "run-request") return [];
      const outcome = step.child?.results[0]?.outcome;
      if (!outcome) return [];
      const url = new URL(outcome.request.url);
      return [[url.pathname + url.search, outcome.ok ? outcome.response.status : 0] as const];
    });
    expect(requestSteps.sort()).toEqual(answers.filter((call) => !call.path.startsWith("/case-")).map((call) => [call.path, call.status]).sort());
    if (cut) {
      const durableSteps = (saved.items as FlowPart[]).flatMap((part) => "part" in part ? [] : [part]);
      expect(run.stepList.map((step) => [step.index, step.nodeId, step.status])).toEqual(
        durableSteps.map((step) => [step.index, step.nodeId, step.unfinished ? "cancelled" : step.status]),
      );
      expect(run.broken).toBe(CLOSED);
      expect(run.log.at(-2)?.message).toBe(CLOSED);
      expect(run.log.at(-1)?.message).toMatch(new RegExp(`^Finished early: ${run.stepList.length} steps?, ${passed} run steps? passed, ${failed} failed\\.$`));
    } else if (live?.kind === "flow") {
      const view = live.view as FlowView;
      expect(run.stepList).toEqual(plain([...view.steps].sort((a, b) => a.index - b.index)));
      expect(run.end).toBe(view.end);
    }
  }
}


async function checkTrial(trial: Trial) {
  const { item, scheduleId, start } = propertyJobs(trial);
  const kept = new Map<string, "ended" | "broken">();
  const verified = new Map<string, Awaited<ReturnType<typeof readRun>>>();
  const predictedCalls: string[] = [];
  const queued = new Map<string, () => void>();
  let active: { id: string; model: RunModel; durable: Call[] } | undefined;
  let scheduleTime = new Date(2026, 0, 1, 12, 0, 30).getTime();

  const attempts = new Map<string, number>();
  const responses = new Map([...caseCalls(trial), ...rowCalls(trial), ...branchCalls(trial), tail]
    .map(({ path, status, retries }) => [path, [status, ...(retries ?? [])]]));
  server.calls = [];
  server.gate = (path) => new Promise<number>((resolve) => {
    const attempt = attempts.get(path) ?? 0;
    attempts.set(path, attempt + 1);
    queued.set(path, () => resolve(responses.get(path)?.[attempt] ?? 500));
  });
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  tick(new Date(scheduleTime));

  function accepted(id: string) {
    active = { id, model: new RunModel(trial, predictedCalls), durable: [] };
  }

  async function startItem(scheduled: boolean) {
    await vi.advanceTimersByTimeAsync(1);
    if (!active) attempts.clear();
    if (scheduled) {
      scheduleTime += 60_000;
      tick(new Date(scheduleTime));
      if (trial.kind !== "flow") return;
      const schedule = JSON.parse(localStorage.getItem("rest-runner.flow-schedules") ?? "{}")[scheduleId];
      if (active) {
        expect(schedule.skipped?.reason).toBe("the previous run was still going");
        expect(watch(item)?.id).toBe(active.id);
      } else {
        expect(schedule.ranDue).toBe(new Date(scheduleTime - 30_000).toISOString());
        accepted(watch(item)!.id);
      }
      // Repeating the same tick must never offer this occurrence again.
      tick(new Date(scheduleTime));
    } else {
      let id: string | undefined;
      let busy = false;
      start((runId) => { id = runId; }, () => { busy = true; });
      expect(busy).toBe(Boolean(active));
      if (!active) {
        expect(id).toBeDefined();
        accepted(id!);
      } else {
        expect(id).toBeUndefined();
      }
    }
  }

  async function checkState() {
    await jobTurn();
    expect([...server.calls].sort()).toEqual([...predictedCalls].sort());
    expect([...queued.keys()].sort()).toEqual([...(active?.model.pending.keys() ?? [])].sort());
    expect(running().map((run) => run.id)).toEqual(active ? [active.id] : []);
    const expected = new Map<string, string>(kept);
    if (active) {
      const id = active.id;
      await untilJob(async () => Boolean(await readRun(id)), "initial run head was never saved");
      expected.set(id, "running");
    }
    expect(new Map((await listRunPage()).map((run) => [run.id, run.summary.state.at]))).toEqual(expected);
  }

  async function ended() {
    if (!active || active.model.pending.size) return;
    const { id, model } = active;
    await untilJob(() => !unsettled().length, "ended run never settled");
    if (trial.kind === "csv" && model.answers.length === 0) {
      expect(await readRun(id)).toBeUndefined();
    } else {
      await checkPropertyRun(trial, id, model.answers, false);
      kept.set(id, "ended");
      verified.set(id, await readRun(id));
    }
    active = undefined;
  }

  async function answer(last: boolean) {
    if (!active) return;
    const keys = [...active.model.pending.keys()].sort();
    const path = (last ? keys.at(-1) : keys[0])!;
    active.model.answer(path);
    const release = queued.get(path)!;
    queued.delete(path);
    release();
    await ended();
  }

  async function flush(full: boolean) {
    if (!active) return;
    const { id, model } = active;
    const before = (await readRun(id))!;
    let writes = 0;
    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value, ...key) {
      if (this.name === PIECES && value.runId === id && value.seq > 0 && ++writes === 1 && full) {
        throw new DOMException("synthetic full disk", "QuotaExceededError");
      }
      return put.call(this, value, ...key);
    });
    try {
      await vi.advanceTimersByTimeAsync(2000);
      // One transaction turn can finish after another one has already been queued.
      if (model.answers.length > active.durable.length || (trial.kind === "flow" && before.run.nextSeq === 1)) {
        await untilJob(async () => (await readRun(id))!.run.nextSeq > before.run.nextSeq, "checkpoint never committed");
      }
      await jobTurn();
      if ((await readRun(id))!.run.nextSeq > before.run.nextSeq) {
        active.durable = [...model.answers];
        if (full) {
          expect(writes).toBeGreaterThanOrEqual(2);
          const oldest = [...kept.keys()].slice(0, Math.ceil(kept.size / 10));
          for (const evicted of oldest) kept.delete(evicted);
        }
      }
    } finally {
      spy.mockRestore();
    }
  }

  async function reopen() {
    const abandoned = active;
    const before = abandoned && await readRun(abandoned.id);
    // These promises intentionally never resolve. The old runtime cannot process another
    // answer or finish a write after the cut. Its timers and registry are discarded.
    queued.clear();
    const now = Date.now();
    vi.clearAllTimers();
    // Vitest resets the fake clock when it clears timers. Preserve the age of saved runs.
    vi.setSystemTime(now);
    resetRunsForTests();
    resetSchedulerForTests();
    await closeRunsForTests();
    tick(new Date(scheduleTime));
    active = undefined;
    if (abandoned) {
      expect((await readRun(abandoned.id))?.items).toEqual(before?.items);
      await checkPropertyRun(trial, abandoned.id, abandoned.durable, true);
      kept.set(abandoned.id, "broken");
      verified.set(abandoned.id, await readRun(abandoned.id));
    }
  }

  try {
    for (const action of trial.actions) {
      switch (action) {
        case "start":
        case "again":
        case "tick":
          await startItem(action === "tick");
          break;
        case "first":
        case "last":
          await answer(action === "last");
          break;
        case "stop":
          if (active) {
            stop(active.id);
            active.model.stop();
            for (const release of queued.values()) release();
            queued.clear();
            await ended();
          }
          break;
        case "flush":
        case "full":
          await flush(action === "full");
          break;
        case "reopen":
          await reopen();
          break;
        case "delete": {
          const id = [...kept.keys()].at(-1);
          if (id) {
            await deleteRuns([id]);
            kept.delete(id);
            expect(await readRun(id)).toBeUndefined();
          }
          break;
        }
        case "clear": {
          const clear = await clearRuns();
          expect(clear.count).toBe(kept.size);
          await clear.commit();
          kept.clear();
          break;
        }
      }
      await checkState();
    }
    // Drain, then start again even if the sequence just stopped or reopened a run.
    while (active) { await answer(false); await checkState(); }
    await startItem(false);
    await checkState();
    while (active) { await answer(true); await checkState(); }
    for (const id of kept.keys()) expect(await readRun(id)).toEqual(verified.get(id));
  } finally {
    server.gate = undefined;
    resetRunsForTests();
    resetSchedulerForTests();
    await closeRunsForTests();
    await result(indexedDB.deleteDatabase(RUNS_DB));
    vi.useRealTimers();
    localStorage.removeItem("rest-runner.flow-schedules");
  }
}

/** Remove contiguous blocks first, then individual actions. Preserve the failed assertion. */
async function shrinkTrial(trial: Trial, failure: unknown): Promise<Trial> {
  const signature = (error: unknown) => error instanceof Error ? error.stack?.split("\n").find((line) => line.includes("jobs.test.ts:")) : undefined;
  for (let width = Math.floor(trial.actions.length / 2); width >= 1; width = Math.floor(width / 2)) {
    for (let at = 0; at <= trial.actions.length - width;) {
      const candidate = { ...trial, actions: [...trial.actions.slice(0, at), ...trial.actions.slice(at + width)] };
      try {
        await checkTrial(candidate);
        at++;
      } catch (error) {
        if (signature(error) === signature(failure)) trial = candidate;
        else at++;
      }
    }
  }
  return trial;
}

it("keeps request counts and saved runs consistent through seeded sequences", async () => {
  const first = Number(process.env.RR_RUN_SEED ?? 1);
  const rounds = Number(process.env.RR_RUN_TRIALS ?? (process.env.RR_RUN_SEED ? 1 : 96));
  expect(Number.isSafeInteger(first) && Number.isSafeInteger(rounds) && rounds > 0).toBe(true);
  for (let seed = first; seed < first + rounds; seed++) {
    const trial = trialFor(seed);
    try {
      await checkTrial(trial);
    } catch (error) {
      const reduced = await shrinkTrial(trial, error);
      try {
        await checkTrial(reduced);
      } catch (minimal) {
        throw new Error(`Run seed ${seed}: ${JSON.stringify(reduced)}\n${String(minimal)}`, { cause: minimal });
      }
      throw error;
    }
  }
}, process.env.RR_RUN_TRIALS ? 180_000 : 10_000);

it("lists the recovered flow's total steps (seed 4)", async () => {
  await checkTrial({ ...trialFor(4), actions: ["start", "flush", "reopen"] });
});
