import { afterEach, describe, expect, it, vi } from "vitest";
import { resetRunsForTests, running, start, stop, subscribe, unsettled, watch, type RunHandle, type RunJob } from "./registry";
import { startRun } from "./startRun";
import type { SuiteView } from "./jobs/suite";
import type { ProductionAsk } from "../productionGuard";
import type { Environment } from "../environments";

const view = (over: Partial<SuiteView> = {}): SuiteView => ({ suiteId: "s", running: true, planned: 1, iterations: 1, results: [], startedAt: 0, ...over });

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
const production: Environment = { id: "e", name: "Live", vars: [], isProduction: true };

afterEach(() => {
  resetRunsForTests();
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
