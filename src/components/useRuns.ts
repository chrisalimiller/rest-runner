import { useSyncExternalStore } from "react";
import { runs, subscribe, type LiveRun, type RunKind } from "../lib/runs/registry";

/** The latest run of every item of one kind, the oldest start first. A page that shows them watches; it does not own them. */
export function useRuns<K extends RunKind>(kind: K): LiveRun<K>[] {
  return useSyncExternalStore(subscribe, runs).filter((r): r is LiveRun<K> => r.kind === kind);
}

/** The latest run of one item. */
export function useRun<K extends RunKind>(kind: K, item: string | null): LiveRun<K> | null {
  const run = useSyncExternalStore(subscribe, () => runs().find((r) => r.item === item));
  return run?.kind === kind ? (run as LiveRun<K>) : null;
}
