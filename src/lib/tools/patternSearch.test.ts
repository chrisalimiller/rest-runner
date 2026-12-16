import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PATTERN_TIMEOUT_MS, searchLater } from "./patternSearch";

describe("the pattern time limit", () => {
  it("is long enough for a worker to start and a large body to be read, and short enough to wait for", () => {
    expect(PATTERN_TIMEOUT_MS).toBeGreaterThanOrEqual(500);
    expect(PATTERN_TIMEOUT_MS).toBeLessThanOrEqual(2000);
  });
});

describe("searchLater (typing in a pattern box)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("starts the work after the delay, not before, and hands on its answer", async () => {
    const work = vi.fn(async () => "found");
    const done = vi.fn();
    searchLater(300, work, done);
    await vi.advanceTimersByTimeAsync(299);
    expect(work).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(work).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith("found");
  });

  it("cancelled before the delay, never starts", async () => {
    const work = vi.fn(async () => "found");
    const done = vi.fn();
    searchLater(300, work, done)();
    await vi.advanceTimersByTimeAsync(1000);
    expect(work).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
  });

  it("cancelled while running, tells the work to stop and drops its answer", async () => {
    let signal: AbortSignal | undefined;
    let finish: (v: string) => void = () => {};
    const work = (s: AbortSignal) => {
      signal = s;
      return new Promise<string>((resolve) => { finish = resolve; });
    };
    const done = vi.fn();
    const cancel = searchLater(0, work, done);
    await vi.advanceTimersByTimeAsync(0);
    expect(signal?.aborted).toBe(false);
    cancel();
    expect(signal?.aborted).toBe(true);
    finish("late");
    await vi.advanceTimersByTimeAsync(0);
    expect(done).not.toHaveBeenCalled();
  });

  it("typing again replaces the search: only the last pause is searched and shown", async () => {
    const searched: string[] = [];
    const shown: string[] = [];
    let cancel = () => {};
    for (const typed of ["O", "Or", "Ord"]) {
      cancel();
      cancel = searchLater(300, async () => (searched.push(typed), typed), (v) => shown.push(v));
      await vi.advanceTimersByTimeAsync(100);
    }
    await vi.advanceTimersByTimeAsync(300);
    expect(searched).toEqual(["Ord"]);
    expect(shown).toEqual(["Ord"]);
  });
});
