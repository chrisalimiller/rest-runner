import { describe, expect, it, vi } from "vitest";
import { createToastTimer, nextRemainingMs } from "./toastTimer";

describe("nextRemainingMs", () => {
  it("subtracts elapsed time", () => {
    expect(nextRemainingMs(8000, 3000)).toBe(5000);
  });
  it("clamps to the minimum grace", () => {
    expect(nextRemainingMs(8000, 7900)).toBe(250);
    expect(nextRemainingMs(1000, 5000)).toBe(250);
  });
  it("ignores negative elapsed", () => {
    expect(nextRemainingMs(8000, -50)).toBe(8000);
  });
});

function harness() {
  let t = 0;
  const tasks: { at: number; fn: () => void; id: number }[] = [];
  let id = 0;
  return {
    now: () => t,
    schedule: (fn: () => void, ms: number) => {
      const task = { at: t + ms, fn, id: ++id };
      tasks.push(task);
      return task.id;
    },
    cancel: (h: unknown) => {
      const i = tasks.findIndex((x) => x.id === h);
      if (i >= 0) tasks.splice(i, 1);
    },
    advance(ms: number) {
      t += ms;
      for (const task of [...tasks]) {
        if (task.at <= t) {
          tasks.splice(tasks.indexOf(task), 1);
          task.fn();
        }
      }
    },
  };
}

describe("createToastTimer", () => {
  it("fires after the full duration", () => {
    const h = harness();
    const fn = vi.fn();
    createToastTimer(8000, fn, h.now, h.schedule, h.cancel).start();
    h.advance(7999);
    expect(fn).not.toHaveBeenCalled();
    h.advance(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("pause keeps only the remaining time on resume", () => {
    const h = harness();
    const fn = vi.fn();
    const timer = createToastTimer(8000, fn, h.now, h.schedule, h.cancel);
    timer.start();
    h.advance(3000);
    timer.pause();
    h.advance(60000);
    expect(fn).not.toHaveBeenCalled();
    expect(timer.remaining()).toBe(5000);
    timer.start();
    h.advance(4999);
    expect(fn).not.toHaveBeenCalled();
    h.advance(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("hidden-tab style pause then resume applies the grace minimum", () => {
    const h = harness();
    const fn = vi.fn();
    const timer = createToastTimer(8000, fn, h.now, h.schedule, h.cancel);
    timer.start();
    h.advance(7900);
    timer.pause();
    timer.start();
    h.advance(249);
    expect(fn).not.toHaveBeenCalled();
    h.advance(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("pause and start are idempotent, stop cancels", () => {
    const h = harness();
    const fn = vi.fn();
    const timer = createToastTimer(1000, fn, h.now, h.schedule, h.cancel);
    timer.pause();
    timer.start();
    timer.start();
    timer.stop();
    h.advance(5000);
    expect(fn).not.toHaveBeenCalled();
  });
});
