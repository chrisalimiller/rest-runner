import { runRegex } from "../testing/regex";
import type { PatternSearch } from "./responseValue";

/** How long a Text block's pattern may run, from starting its worker. */
export const PATTERN_TIMEOUT_MS = 1000;

/** The search every screen uses: a worker, `^` and `$` at each line, stopped at the time limit. */
export const searchPattern: PatternSearch = (pattern, text, signal) => runRegex(pattern, text, { flags: "m", timeoutMs: PATTERN_TIMEOUT_MS, signal });

/**
 * Starts `work` after `delayMs` (so typing can finish) and hands its answer to `done`. The returned function cancels it: the timer
 * is cleared, the work is told to stop, and an answer that arrives after that is dropped.
 */
export function searchLater<T>(delayMs: number, work: (signal: AbortSignal) => Promise<T>, done: (value: T) => void): () => void {
  const abort = new AbortController();
  const timer = setTimeout(() => {
    void work(abort.signal).then((value) => {
      if (!abort.signal.aborted) done(value);
    });
  }, delayMs);
  return () => {
    clearTimeout(timer);
    abort.abort();
  };
}
