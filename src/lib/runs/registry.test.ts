import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRunsForTests, running, start, stop, subscribe, unsettled, watch, type RunHandle, type RunJob } from "./registry";
import { startRun } from "./startRun";
import type { FlowView } from "./jobs/flow";
import type { SuiteView } from "./jobs/suite";
import type { ProductionAsk } from "../productionGuard";
import type { Environment } from "../environments";
import { installFakeIndexedDb } from "../tools/fakeIndexedDbHelper";
import { newSuite } from "../testing/suites";
import { buildTestRun } from "../testing/testRun";
import { saveTestRun } from "../testing/testRunStore";
import { clearRuns, closeRunsForTests, deferDeleteRuns, deleteRuns, setPinned, trimRuns } from "./runStore";
import { RUNS_DB } from "./trim";

const view = (over: Partial<SuiteView> = {}): SuiteView => ({ suiteId: "s", running: true, planned: 1, iterations: 1, results: [], startedAt: 0, ...over });
const flowView = (over: Partial<FlowView> = {}): FlowView => ({ flowId: "f1", running: true, steps: [], runningNodeIds: [], startedAt: 0, ...over });

const DAY = 24 * 60 * 60_000;
const ago = (days: number, ms = 0) => new Date(Date.now() - days * DAY + ms).toISOString();
const savedSuiteRun = (id: string, startedAt = ago(0)) =>
  buildTestRun({ id, suite: newSuite("Other"), columns: [], iterations: 1, startedAt, finishedAt: startedAt, end: "completed", results: [] });

function job(item = "suite:s") {
  let handle!: RunHandle<"suite">;
  let settle!: () => void;
  const made: RunJob<"suite"> = {
    kind: "suite",
    item,
    name: "Nightly",
    view: view(),
    run: (h) => {
      handle = h;
      return new Promise((resolve) => (settle = resolve));
    },
  };
  return { job: made, handle: () => handle, settle: () => settle() };
}

function flowJobStub(item = "flow:f1") {
  let handle!: RunHandle<"flow">;
  let settle!: () => void;
  const made: RunJob<"flow"> = {
    kind: "flow",
    item,
    name: "Nightly flow",
    view: flowView(),
    run: (h) => {
      handle = h;
      return new Promise((resolve) => (settle = resolve));
    },
  };
  return { job: made, handle: () => handle, settle: () => settle() };
}

const production: Environment = { id: "e", name: "Live", vars: [], isProduction: true };

beforeAll(async () => {
  await installFakeIndexedDb();
});

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  });
});

afterEach(async () => {
  resetRunsForTests();
  await closeRunsForTests();
  await new Promise((resolve) => (indexedDB.deleteDatabase(RUNS_DB).onsuccess = resolve));
  vi.unstubAllGlobals();
});

describe("the registry", () => {
  it("runs an item once at a time, and again once its work is done, even while that is being saved", () => {
    const first = job();
    const id = start(first.job);
    expect(id).not.toBeNull();
    expect(start(job().job)).toBeNull();
    first.handle().end(view({ running: false }));
    const again = start(job().job);
    expect(again).not.toBeNull();
    // The end of the old run's saving does not touch the new one.
    first.settle();
    expect(watch("suite:s")).toMatchObject({ id: again, running: true });
  });

  it("goes on when nobody watches, and stops only when asked", () => {
    const one = job();
    const id = start(one.job)!;
    subscribe(() => {})();
    expect(running().map((r) => r.id)).toEqual([id]);
    expect(one.handle().signal.aborted).toBe(false);
    stop(id);
    expect(one.handle().signal.aborted).toBe(true);
  });

  it("frees an item whose job threw", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    start({ ...job().job, run: async () => { throw new Error("broken"); } });
    await vi.waitFor(() => expect(running()).toEqual([]));
    quiet.mockRestore();
  });

  it("closes a run's own scripts when it ends, and not those of another run", async () => {
    const terminated: number[] = [];
    let made = 0;
    vi.stubGlobal("Worker", class {
      n = made++;
      postMessage() {}
      terminate() { terminated.push(this.n); }
    });
    const [a, b] = [job("suite:a"), job("suite:b")];
    start(a.job);
    start(b.job);
    const ctx = { vars: {} } as never;
    const [first] = [a.handle().scripts("x", ctx, 5000), b.handle().scripts("x", ctx, 5000)];
    a.handle().end(view({ running: false }));
    expect((await first).stopped).toBe(true);
    expect(terminated).toEqual([0]);
  });
});

describe("startRun", () => {
  it("asks before production, starts once however often it is confirmed, and does nothing on Cancel", () => {
    let question: ProductionAsk | null = null;
    const started = vi.fn();
    startRun(job().job, { ask: { env: production, what: "Run suite", show: (q) => (question = q) }, onStarted: started });
    expect(question).toMatchObject({ envName: "Live", what: "Run suite" });
    expect(running()).toEqual([]);
    question!.confirm();
    question!.confirm();
    expect(started).toHaveBeenCalledTimes(1);
    expect(running()).toHaveLength(1);
  });

  it("says so when the item started while the question was open", () => {
    let question: ProductionAsk | null = null;
    const busy = vi.fn();
    startRun(job().job, { ask: { env: production, what: "Run suite", show: (q) => (question = q) }, onBusy: busy });
    startRun(job().job, { ask: false });
    question!.confirm();
    expect(busy).toHaveBeenCalledTimes(1);
    expect(running()).toHaveLength(1);
  });

  it("does not ask when there is nothing to ask, or nobody", () => {
    const show = vi.fn();
    startRun(job("suite:a").job, { ask: { env: null, what: "Run suite", show } });
    expect(show).toHaveBeenCalledWith(null);
    startRun(job("suite:b").job, { ask: false });
    expect(running()).toHaveLength(2);
  });
});

it("still warns when a new run finishes saving before the previous one", async () => {
  const a = job();
  const b = job();
  const first = start(a.job);
  a.handle().end(view({ running: false }));
  start(b.job);
  b.handle().end(view({ running: false }));
  b.settle();
  await vi.waitFor(() => expect(unsettled().map((r) => r.id)).toEqual([first]));
  a.settle();
  await vi.waitFor(() => expect(unsettled()).toEqual([]));
});

describe("ended runs and store changes", () => {
  async function finishFlow(item = "flow:f1") {
    const stub = flowJobStub(item);
    const id = start(stub.job)!;
    stub.handle().end(flowView({ running: false, runId: id }));
    stub.settle();
    await vi.waitFor(() => expect(unsettled()).toEqual([]));
    return id;
  }

  async function finishSuite(item = "suite:s", saveError?: string) {
    const stub = job(item);
    const id = start(stub.job)!;
    stub.handle().end(view({ running: false, ...(saveError ? { saveError } : { runId: id }) }));
    stub.settle();
    await vi.waitFor(() => expect(unsettled()).toEqual([]));
    return id;
  }

  it("(a) pinning or unpinning another run leaves ended flow and suite runs in the registry", async () => {
    const flowId = await finishFlow("flow:f1");
    const suiteId = await finishSuite("suite:s1");
    await saveTestRun(savedSuiteRun("other-run"));

    await setPinned("other-run", true);
    expect(watch("flow:f1")?.id).toBe(flowId);
    expect(watch("suite:s1")?.id).toBe(suiteId);

    await setPinned("other-run", false);
    expect(watch("flow:f1")?.id).toBe(flowId);
    expect(watch("suite:s1")?.id).toBe(suiteId);
  });

  it("(b) deleting a run of another suite leaves ended flow runs, and drops only the deleted run", async () => {
    const flowId = await finishFlow("flow:f1");
    const otherSuiteId = await finishSuite("suite:other");
    await saveTestRun(savedSuiteRun(otherSuiteId));

    await deleteRuns([otherSuiteId]);
    expect(watch("flow:f1")?.id).toBe(flowId);
    expect(watch("suite:other")).toBeUndefined();

    // Same through deferred delete commit (as used by Runs page).
    const anotherSuiteId = await finishSuite("suite:another");
    await saveTestRun(savedSuiteRun(anotherSuiteId));
    const deferred = await deferDeleteRuns([anotherSuiteId], false);
    // While Undo is open, neither run has been permanently removed from the registry.
    expect(watch("flow:f1")?.id).toBe(flowId);
    expect(watch("suite:another")?.id).toBe(anotherSuiteId);
    await deferred.commit();
    expect(watch("flow:f1")?.id).toBe(flowId);
    expect(watch("suite:another")).toBeUndefined();
  });

  it("(c) a trim removing an old run leaves the run that just ended, and drops any trimmed ended entry", async () => {
    const oldId = await finishSuite("suite:old");
    await saveTestRun(savedSuiteRun(oldId, ago(35)));
    const freshFlowId = await finishFlow("flow:fresh");
    await saveTestRun(savedSuiteRun(freshFlowId, ago(0)));

    await trimRuns();
    expect(watch("flow:fresh")?.id).toBe(freshFlowId);
    expect(watch("suite:old")).toBeUndefined();
  });

  it("keeps a run that could not be saved, and handles Clear with Undo and Commit", async () => {
    const failedSaveId = await finishSuite("suite:unsaved", "Storage is full");
    const flowId = await finishFlow("flow:f1");
    const pinnedId = await finishSuite("suite:pinned");
    await saveTestRun(savedSuiteRun(flowId, ago(1)));
    await saveTestRun(savedSuiteRun(pinnedId, ago(1)));

    const cleared = await clearRuns();
    // During Undo and after Undo, ended entries remain in the registry.
    expect(watch("flow:f1")?.id).toBe(flowId);
    expect(watch("suite:unsaved")?.id).toBe(failedSaveId);
    await cleared.undo();
    expect(watch("flow:f1")?.id).toBe(flowId);
    expect(watch("suite:pinned")?.id).toBe(pinnedId);

    // Clear again, pin one before commit, then commit: only the unpinned saved run leaves.
    const again = await clearRuns();
    await setPinned(pinnedId, true);
    await again.commit();
    expect(watch("flow:f1")).toBeUndefined();
    expect(watch("suite:pinned")?.id).toBe(pinnedId);
    expect(watch("suite:unsaved")?.id).toBe(failedSaveId);

    // Even an explicit deleteRuns with the failed-save id keeps saveError in registry.
    await deleteRuns([failedSaveId]);
    expect(watch("suite:unsaved")?.id).toBe(failedSaveId);
  });
});
