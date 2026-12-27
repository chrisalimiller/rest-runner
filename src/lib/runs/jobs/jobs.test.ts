import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { newRequest } from "../../defaults";
import { newEdge, newFlow, newNode } from "../../flows/flows";
import { getFlowRun, listFlowRuns } from "../../flows/flowRunStore";
import type { Flow, FlowNode, ScheduleNode } from "../../flows/types";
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
import { resetRunsForTests, running, stop, watch } from "../registry";
import { closeRunsForTests, listRunPage, readRun } from "../runStore";
import { startRun } from "../startRun";
import { csvItem, csvJob } from "./csv";
import { flowItem, flowJob } from "./flow";
import { suiteItem, suiteJob } from "./suite";

const CLOSED = "The app closed during this run. The last results may be missing.";

/** The server: counts every call, and holds back those to a path until it is let go. */
const server = vi.hoisted(() => ({ calls: [] as string[], held: new Map<string, () => void>(), hold: new Set<string>(), status: (_url: string): number => 200, body: (_url: string): string => "{}" }));
vi.mock("../../http", async (original) => ({
  ...(await original<object>()),
  sendRequest: async (request: PreparedRequest, signal?: AbortSignal): Promise<SendOutcome> => {
    const path = new URL(request.url).pathname + new URL(request.url).search;
    server.calls.push(path);
    if (server.hold.has(path))
      await new Promise<void>((resolve) => {
        server.held.set(path, resolve);
        signal?.addEventListener("abort", () => resolve());
      });
    const sentAt = new Date().toISOString();
    if (signal?.aborted) return { ok: false, request, sentAt, error: "Request cancelled", kind: "cancelled", durationMs: 1 };
    const body = server.body(path);
    return { ok: true, request, sentAt, response: { status: server.status(path), statusText: "", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 1 } };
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
    expect(await listFlowRuns()).toMatchObject([{ id, broken: CLOSED, passedSteps: 1 }]);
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
