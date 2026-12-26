import { unsettled } from "./runs/registry";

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
