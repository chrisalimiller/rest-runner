/** Evaluate JavaScript regular expressions away from the UI thread. */

export const MAX_REGEX_INPUT = 4 * 1024 * 1024;
const MAX_REGEX_PATTERN = 4096;

export type RegexStop = "too-large" | "cancelled" | "timeout" | "no-worker" | "failed";

/** What one run found: the first match (its first capture group when it has one), none, a pattern that is not a regular expression, or why it was stopped. */
export type RegexRun = { kind: "matched"; text: string } | { kind: "none" } | { kind: "invalid"; message: string } | { kind: "stopped"; why: RegexStop };

export interface RegexOptions {
  flags?: string;
  /** From starting the worker. A pattern that backtracks past it is stopped, and the worker is ended. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

type WorkerReply = { result?: boolean; text?: string; invalid?: boolean; message?: string };

export function runRegex(pattern: string, input: string, { flags, timeoutMs = 250, signal }: RegexOptions = {}): Promise<RegexRun> {
  const stopped = (why: RegexStop): Promise<RegexRun> => Promise.resolve({ kind: "stopped", why });
  if (pattern.length > MAX_REGEX_PATTERN || input.length > MAX_REGEX_INPUT) return stopped("too-large");
  if (signal?.aborted) return stopped("cancelled");
  return new Promise((resolve) => {
    let worker: Worker;
    try { worker = new Worker(new URL("./regexWorker.ts", import.meta.url), { type: "module" }); }
    catch { resolve({ kind: "stopped", why: "no-worker" }); return; }
    let finished = false;
    const finish = (run: RegexRun) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      worker.terminate();
      resolve(run);
    };
    const stop = (why: RegexStop) => finish({ kind: "stopped", why });
    const cancel = () => stop("cancelled");
    const timer = setTimeout(() => stop("timeout"), timeoutMs);
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data;
      if (typeof reply?.result === "boolean") finish(reply.result ? { kind: "matched", text: reply.text ?? "" } : { kind: "none" });
      else if (reply?.invalid) finish({ kind: "invalid", message: reply.message ?? "" });
      else stop("failed");
    };
    worker.onerror = () => stop("failed");
    worker.onmessageerror = () => stop("failed");
    try { worker.postMessage({ pattern, input, flags }); } catch { stop("failed"); }
  });
}

const STOPPED: Record<RegexStop, string> = {
  "too-large": "Regular expression input is too large",
  cancelled: "Regular expression cancelled",
  timeout: "Regular expression timed out",
  "no-worker": "Regular expression worker could not start",
  failed: "Regular expression worker failed",
};

/** Whether the pattern matches somewhere in the input, or why it could not be run. */
export async function matchRegex(pattern: string, input: string, signal?: AbortSignal): Promise<boolean | string> {
  const run = await runRegex(pattern, input, { signal });
  switch (run.kind) {
    case "matched":
      return true;
    case "none":
      return false;
    case "invalid":
      return `"${pattern.slice(0, 100)}" is not a valid regular expression`;
    case "stopped":
      return STOPPED[run.why];
  }
}
