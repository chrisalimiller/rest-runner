import { describe, expect, it } from "vitest";
import {
  agoLabel,
  agoTickMs,
  isGoodResult,
  mergeRefresh,
  missingInputs,
  refreshBlocker,
  refreshFromValue,
  refreshLabel,
  refreshNote,
  refreshPickItem,
  refreshPickRow,
  refreshPlan,
  RefreshTimer,
  runInFlight,
  withRefresh,
  type RefreshClock,
  type RefreshInput,
  type RefreshView,
} from "./refresh";
import { newCall, newInput, newTool } from "./tools";
import type { CallResult, ToolList } from "./types";

const done = (callId: string, extra: Partial<CallResult> = {}): CallResult => ({ callId, name: callId, state: "done", status: 200, response: { status: 200, statusText: "", headers: [], body: "{}", sizeBytes: 2, durationMs: 1 }, ...extra });
const failed = (callId: string): CallResult => ({ callId, name: callId, state: "network-error", error: "connection refused" });

describe("labels and choices", () => {
  it("names each choice", () => {
    expect([undefined, 30, 60, 300, 900].map((s) => refreshLabel(s as never))).toEqual(["Off", "30 s", "1 min", "5 min", "15 min"]);
  });
  it("reads the select's value, with empty as off", () => {
    expect(refreshFromValue("")).toBeUndefined();
    expect(refreshFromValue("300")).toEqual({ everySeconds: 300 });
  });
});

describe("withRefresh", () => {
  it("sets the choice, and removes the key when turned off", () => {
    const t = newTool("T");
    const on = withRefresh(t, { everySeconds: 30 });
    expect(on.refresh).toEqual({ everySeconds: 30 });
    expect(withRefresh(on, { everySeconds: 900 }).refresh).toEqual({ everySeconds: 900 });
    expect("refresh" in withRefresh(on, undefined)).toBe(false);
    expect(withRefresh(withRefresh(on, undefined), undefined)).toEqual(t);
  });
});

describe("refreshPlan", () => {
  const base: RefreshInput = { refresh: { everySeconds: 60 }, pausedReason: null, lastEnd: 1_000_000, now: 1_020_000, inFlight: false, visible: true };

  it("is off without a setting, whatever else is true", () => {
    expect(refreshPlan({ ...base, refresh: undefined })).toEqual({ kind: "off" });
    expect(refreshPlan({ ...base, refresh: undefined, pausedReason: "x", inFlight: true })).toEqual({ kind: "off" });
  });
  it("is due one interval after the last run ended", () => {
    expect(refreshPlan(base)).toEqual({ kind: "at", inMs: 40_000 });
    expect(refreshPlan({ ...base, now: 1_059_999 })).toEqual({ kind: "at", inMs: 1 });
  });
  it("is due at once when overdue, however long ago", () => {
    expect(refreshPlan({ ...base, now: 1_060_000 })).toEqual({ kind: "at", inMs: 0 });
    expect(refreshPlan({ ...base, now: 9_000_000 })).toEqual({ kind: "at", inMs: 0 });
  });
  it("never waits more than one interval, even if the clock went back", () => {
    expect(refreshPlan({ ...base, now: 500_000 })).toEqual({ kind: "at", inMs: 60_000 });
  });
  it("starts nothing while a run is in flight, however overdue", () => {
    expect(refreshPlan({ ...base, now: 9_000_000, inFlight: true })).toEqual({ kind: "hold" });
  });
  it("does not refresh a hidden tool, and catches up once it is shown", () => {
    expect(refreshPlan({ ...base, now: 9_000_000, visible: false })).toEqual({ kind: "hold" });
    expect(refreshPlan({ ...base, now: 9_000_000, visible: true })).toEqual({ kind: "at", inMs: 0 });
  });
  it("pauses with its reason, ahead of anything else", () => {
    expect(refreshPlan({ ...base, pausedReason: "Fill in Account to keep refreshing.", inFlight: true, visible: false })).toEqual({ kind: "paused", reason: "Fill in Account to keep refreshing." });
  });
  it("waits for a first run", () => {
    expect(refreshPlan({ ...base, lastEnd: null })).toEqual({ kind: "hold" });
  });
});

describe("runInFlight", () => {
  it("is true for a lookup, a refresh, readings still being stored or a call still sent, and false otherwise", () => {
    const idle = { running: false, refreshing: false, recording: false, sending: [] };
    expect(runInFlight(idle)).toBe(false);
    expect(runInFlight({ ...idle, running: true })).toBe(true);
    expect(runInFlight({ ...idle, refreshing: true })).toBe(true);
    expect(runInFlight({ ...idle, recording: true })).toBe(true);
    expect(runInFlight({ ...idle, sending: ["c1"] })).toBe(true);
  });
});

describe("what blocks refreshing", () => {
  const read = { ...newCall("r1", "Subscriber"), mappings: { id: { input: "accountId" } } };
  const write = { ...newCall("r2", "Cancel", "DELETE"), mappings: { id: { input: "reason" } } };
  const tool = { ...newTool("T"), inputs: [{ ...newInput("accountId"), label: "Account ID" }, newInput("reason"), newInput("note")], calls: [read, write] };
  const ready: RefreshView = { inputs: { accountId: "42" }, viewing: false, running: false, stopped: false, ranAt: 1 };

  it("lists the empty inputs a lookup call needs, by label, and ignores write calls and unused inputs", () => {
    expect(missingInputs(tool, {})).toEqual(["Account ID"]);
    expect(missingInputs(tool, { accountId: "   " })).toEqual(["Account ID"]);
    expect(missingInputs(tool, { accountId: "42" })).toEqual([]);
  });
  it("counts an input's default, and a mapping with something else to fall back on", () => {
    expect(missingInputs({ ...tool, inputs: [{ ...tool.inputs[0], default: "7" }, ...tool.inputs.slice(1)] }, {})).toEqual([]);
    const withFixed = { ...tool, calls: [{ ...read, mappings: { id: { input: "accountId", fixed: "1" } } }, write] };
    expect(missingInputs(withFixed, {})).toEqual([]);
  });
  it("lets a tool through when it is ready", () => {
    expect(refreshBlocker(tool, ready, null)).toBeNull();
  });
  it("says why it cannot go on", () => {
    expect(refreshBlocker(tool, { ...ready, inputs: {} }, null)).toBe("Fill in Account ID to keep refreshing.");
    expect(refreshBlocker(tool, { ...ready, viewing: true }, null)).toMatch(/saved lookup/);
    expect(refreshBlocker(tool, { ...ready, ranAt: null }, null)).toMatch(/Look up once/);
    expect(refreshBlocker(tool, { ...ready, stopped: true }, null)).toMatch(/Stopped/);
    expect(refreshBlocker(tool, ready, "Calls wait on each other in a loop")).toBe("Calls wait on each other in a loop");
  });
  it("says nothing while a lookup runs: that is not a pause", () => {
    expect(refreshBlocker(tool, { ...ready, running: true, ranAt: null, inputs: {} }, "x")).toBeNull();
  });
});

describe("what a refresh leaves on screen", () => {
  it("knows a good answer from a failed one", () => {
    expect(isGoodResult(done("a"))).toBe(true);
    expect(isGoodResult(done("a", { status: 500 }))).toBe(false);
    expect(isGoodResult(failed("a"))).toBe(false);
    expect(isGoodResult({ callId: "a", name: "a", state: "skipped", reason: "needs-value" })).toBe(false);
    expect(isGoodResult({ callId: "a", name: "a", state: "stopped" })).toBe(false);
  });
  it("replaces good answers with new ones", () => {
    const next = done("a", { durationMs: 9 });
    const { results, failed: f } = mergeRefresh({ a: done("a"), b: done("b") }, [next]);
    expect(results.a).toBe(next);
    expect(results.b).toEqual(done("b"));
    expect(f).toEqual([]);
  });
  it("keeps the last good answer when the new one failed, and says which", () => {
    const old = done("a");
    const { results, failed: f } = mergeRefresh({ a: old, b: done("b") }, [failed("a"), done("b", { durationMs: 3 })]);
    expect(results.a).toBe(old);
    expect(results.b.durationMs).toBe(3);
    expect(f).toEqual(["a"]);
  });
  it("keeps the old answer of a call skipped because a call it needs failed", () => {
    const old = done("b");
    const { results, failed: f } = mergeRefresh({ a: done("a"), b: old }, [failed("a"), { callId: "b", name: "b", state: "skipped", reason: "needs-value" }]);
    expect(results.b).toBe(old);
    expect(f).toEqual(["a", "b"]);
  });
  it("shows the new answer of a call that was not good before either", () => {
    const next = failed("a");
    const { results, failed: f } = mergeRefresh({ a: done("a", { status: 503 }) }, [next]);
    expect(results.a).toBe(next);
    expect(f).toEqual([]);
    expect(mergeRefresh({}, [next]).results.a).toBe(next);
  });
  it("keeps an HTTP error from replacing a good answer", () => {
    const old = done("a");
    expect(mergeRefresh({ a: old }, [done("a", { status: 502 })]).results.a).toBe(old);
  });
  it("words the note, shortening a long list", () => {
    const tool = { ...newTool("T"), calls: ["Plan", "Usage", "Bills", "Notes"].map((n) => newCall("r", n)) };
    const ids = tool.calls.map((c) => c.id);
    expect(refreshNote(tool, [])).toBe("");
    expect(refreshNote(tool, [ids[0], ids[1]])).toBe("Could not refresh Plan, Usage. Showing the earlier values.");
    expect(refreshNote(tool, ids)).toBe("Could not refresh 4 calls. Showing the earlier values.");
    expect(refreshNote(tool, ["gone"])).toBe("");
  });
});

describe("picks made without asking", () => {
  const rows = [{}, {}, {}];
  it("keeps the picked row, picks the first when nothing was offered, and keeps none as none", () => {
    expect(refreshPickRow(done("a", { rowCount: 3, picked: { index: 2 } }), rows)).toBe(2);
    expect(refreshPickRow(done("a", { rowCount: 3, picked: { index: 5 } }), rows)).toBeNull();
    expect(refreshPickRow(done("a", { rowCount: 3 }), rows)).toBeNull();
    expect(refreshPickRow(undefined, rows)).toBe(0);
    expect(refreshPickRow(done("a"), rows)).toBe(0);
  });
  const list: ToolList = { id: "l", name: "L", path: "$.items", labelPath: "name", choose: { kind: "ask" } };
  const items = [{ name: "A" }, { name: "B" }, { name: "C" }];
  it("finds the item picked before by its label, even when it moved", () => {
    expect(refreshPickItem(list, items, { index: 0, key: "C" })).toBe(2);
    expect(refreshPickItem(list, items, { index: 0, key: "Gone" })).toBeNull();
  });
  it("uses the same position when the list has no labels, and none when nothing was picked", () => {
    const plain = { ...list, labelPath: "" };
    expect(refreshPickItem(plain, items, { index: 1 })).toBe(1);
    expect(refreshPickItem(plain, items, { index: 9 })).toBeNull();
    expect(refreshPickItem(list, items, undefined)).toBeNull();
  });
});

describe("Updated … ago", () => {
  it("counts up in seconds, minutes and hours", () => {
    expect([0, 999, 1000, 40_000, 59_999, 60_000, 125_000, 3_599_999, 3_600_000, 7_300_000].map(agoLabel)).toEqual(["just now", "just now", "1 s ago", "40 s ago", "59 s ago", "1 min ago", "2 min ago", "59 min ago", "1 h ago", "2 h ago"]);
    expect(agoLabel(-5)).toBe("just now");
  });
  it("ticks exactly when the words change", () => {
    expect(agoTickMs(0)).toBe(1000);
    expect(agoTickMs(40_250)).toBe(750);
    expect(agoTickMs(59_900)).toBe(100);
    expect(agoTickMs(60_000)).toBe(60_000);
    expect(agoTickMs(125_000)).toBe(55_000);
    expect(agoTickMs(3_600_000)).toBe(3_600_000);
  });
});

/** A clock that only moves when told to, and runs what is due. No real waiting. */
function fakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: RefreshClock = {
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (h) => void timers.delete(h as number),
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = end;
  };
  return { clock, advance, now: () => now, pending: () => timers.size };
}

describe("RefreshTimer", () => {
  it("runs once when the plan comes due, and not again until it is told a new plan", () => {
    const c = fakeClock();
    let runs = 0;
    const timer = new RefreshTimer(c.clock, () => runs++);
    timer.follow({ kind: "at", inMs: 30_000 });
    c.advance(29_999);
    expect(runs).toBe(0);
    c.advance(1);
    expect(runs).toBe(1);
    c.advance(120_000);
    expect(runs).toBe(1);
    expect(c.pending()).toBe(0);
  });
  it("follows the latest plan only, and a plan that is not 'at' cancels the timer", () => {
    const c = fakeClock();
    let runs = 0;
    const timer = new RefreshTimer(c.clock, () => runs++);
    timer.follow({ kind: "at", inMs: 10_000 });
    timer.follow({ kind: "at", inMs: 10_000 });
    expect(c.pending()).toBe(1);
    timer.follow({ kind: "hold" });
    expect(c.pending()).toBe(0);
    c.advance(60_000);
    expect(runs).toBe(0);
    timer.follow({ kind: "at", inMs: 0 });
    c.advance(0);
    expect(runs).toBe(1);
    timer.follow({ kind: "at", inMs: 5000 });
    timer.cancel();
    c.advance(60_000);
    expect(runs).toBe(1);
  });

  it("drives a whole session: refreshes on the interval, never overlaps, and catches up when shown again", () => {
    const c = fakeClock();
    const view = { lastEnd: 0 as number | null, inFlight: false, visible: true };
    const starts: number[] = [];
    let timer: RefreshTimer;
    const replan = () => timer.follow(refreshPlan({ refresh: { everySeconds: 30 }, pausedReason: null, lastEnd: view.lastEnd, now: c.now(), inFlight: view.inFlight, visible: view.visible }));
    // A run starts, takes `ms`, then ends and the plan is made again (what the page does when the session changes).
    const run = (ms: number) => () => {
      starts.push(c.now());
      view.inFlight = true;
      replan();
      c.clock.setTimeout(() => {
        view.inFlight = false;
        view.lastEnd = c.now();
        replan();
      }, ms);
    };
    timer = new RefreshTimer(c.clock, run(5000));
    replan();
    c.advance(100_000);
    // Due at 30 s; the run ends at 35 s; next due 30 s after that. The interval counts from the end, so runs cannot overlap.
    expect(starts).toEqual([30_000, 65_000, 100_000]);

    view.visible = false;
    replan();
    c.advance(600_000);
    expect(starts).toHaveLength(3);
    view.visible = true;
    replan();
    c.advance(0);
    expect(starts).toHaveLength(4);
    expect(starts[3]).toBe(700_000);
  });
});
