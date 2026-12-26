// For checks that fail on a number. Import `test` from here instead of from "./check". See README.md.
import { errors, type Page } from "@playwright/test";
import { expect, test as base } from "./check";
import { overLimits, summarize, takeMeasureTurn, type Limits, type Numbers, type Run } from "./lib/measure.mjs";

export * from "./check";

export interface Step {
  /** How often it is repeated and counted, after one that is not: the first one runs cold. */
  times?: number;
  /** Before each repetition, not timed. */
  reset?: () => Promise<unknown>;
  /** What is timed. The clock starts at its first key, click or paste in the page, or else when it is called. */
  run: () => Promise<unknown>;
  /**
   * Runs in the page on every frame until it is true, and the clock stops when that frame is painted. It cannot use
   * anything from outside itself. Without it the clock stops after `run`, which includes the trip to the page and back.
   */
  done?: () => boolean;
  /** A CSS selector whose matches are counted after each repetition. */
  count?: string;
  limits?: Limits;
}

declare global {
  interface Window {
    __rrMeasure?: { result?: Omit<Run, "elements">; finish: () => void };
  }
}

/** Watches the page from here until the step is done. */
function arm(page: Page, done: Step["done"]) {
  // As text, which the page's content security policy does not stop.
  return page.evaluate(`(${((isDone: (() => boolean) | null) => {
    if (isDone?.()) throw new Error("`done` is already true before the step, so the step would not be timed.");
    const frames: number[] = [];
    const longTasks: PerformanceEntry[] = [];
    const observer = new PerformanceObserver((list) => longTasks.push(...list.getEntries()));
    observer.observe({ type: "longtask" });
    let start = performance.now();
    let last = start;
    let waiting = !!isDone;
    let over = false;
    const inputs = ["keydown", "pointerdown", "paste"];
    const began = (event: Event) => {
      start = last = event.timeStamp;
      frames.length = 0;
      inputs.forEach((type) => removeEventListener(type, began, true));
    };
    inputs.forEach((type) => addEventListener(type, began, true));
    // Called in a frame, which is painted before the timeout runs.
    const stop = () => {
      if (over) return;
      over = true;
      setTimeout(() => {
        const ms = performance.now() - start;
        longTasks.push(...observer.takeRecords());
        observer.disconnect();
        inputs.forEach((type) => removeEventListener(type, began, true));
        window.__rrMeasure!.result = { ms, frames, longTasks: longTasks.filter((t) => t.startTime + t.duration > start).map((t) => t.duration) };
      });
    };
    const frame = (now: number) => {
      // A frame can carry a time from before the input that started the clock.
      if (now > last) {
        frames.push(now - last);
        last = now;
      }
      if (window.__rrMeasure!.result) return;
      if (waiting && isDone!()) {
        waiting = false;
        stop();
      }
      requestAnimationFrame(frame);
    };
    window.__rrMeasure = { finish: () => void (waiting || requestAnimationFrame(stop)) };
    requestAnimationFrame(frame);
  }).toString()})(${done ? `(${done.toString()})` : "null"})`);
}

async function once(page: Page, name: string, step: Step, wait: number): Promise<Run> {
  await step.reset?.();
  await arm(page, step.done);
  await step.run();
  await page.evaluate(() => window.__rrMeasure!.finish());
  await page.waitForFunction(() => window.__rrMeasure!.result, undefined, { timeout: wait }).catch((error) => {
    throw error instanceof errors.TimeoutError ? new Error(`${name}: \`done\` was not true within ${wait / 1000} s after the step.`) : error;
  });
  const result = await page.evaluate(() => window.__rrMeasure!.result!);
  return { ...result, elements: step.count ? await page.locator(step.count).count() : null };
}

export const test = base.extend<{ measure: (name: string, step: Step) => Promise<Numbers> }>({
  // Instead of one of four page turns: all turns, so nothing else runs beside this test.
  turn: [
    async ({}, use) => {
      const release = await takeMeasureTurn();
      await use();
      release();
    },
    { scope: "test", timeout: 30 * 60_000 },
  ],
  // It would wait for a turn that this test holds itself, and every other agent with it.
  separate: async () => {
    throw new Error("A measured test cannot use `separate`. Put it in a file of its own, with `test` from ../check.");
  },
  /** Repeats a step and fails when a number is over its limit. The numbers are stored with the result. */
  measure: async ({ app }, use, info) => {
    await use(async (name, step) => {
      const runs: Run[] = [];
      // Shorter than the test's own time, which would end the test without naming the step.
      const wait = Math.min(30_000, info.timeout / 2);
      for (let i = 0; i <= (step.times ?? 5); i++) runs.push(await once(app.page, name, step, wait));
      runs.shift();
      const numbers = summarize(name, runs);
      info.annotations.push({ type: "measure", description: JSON.stringify(numbers) });
      expect(overLimits(numbers, step.limits ?? {})).toEqual([]);
      return numbers;
    });
  },
});
