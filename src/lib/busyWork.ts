import { unsettled, type RunKind } from "./runs/registry";

/**
 * What a restart would cut off: the runs in the registry, and work that is not a run, such as a tool's sample.
 * The update dialog reads this to ask first.
 */
const busy = new Set<string>();

/** Marks `source` as running or finished. Each part of the app uses its own source name. */
export function setBusy(source: string, running: boolean): void {
  if (running) busy.add(source);
  else busy.delete(source);
}

export function isBusy(): boolean {
  return busy.size > 0 || unsettled().length > 0;
}

const KIND: Record<RunKind, string> = { csv: "The CSV run of", suite: "The suite", flow: "The flow", lookup: "The tool", send: "The request" };

/** What is running, as a sentence. */
export function busyText(): string {
  const [first, ...more] = unsettled().map((r) => `${KIND[r.kind]} "${r.name || "(unnamed)"}"`);
  if (!first) return "A tool's sample is running.";
  return more.length ? `${first} and ${more.length} more ${more.length === 1 ? "run" : "runs"} are going on.` : `${first} is running.`;
}
