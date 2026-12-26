import type { Environment } from "../environments";
import type { FlowItems } from "./items";
import { decide, type ScheduleState } from "./schedule";
import { scheduleEnvironment } from "./scheduleEnv";
import type { Flow } from "./types";
import { hasErrors, validateFlow } from "./validate";

/** Scheduler memory per Schedule step id. `key` is the schedule it was worked out for; a changed schedule starts over. */
export type SchedulesState = Record<string, ScheduleState & { key: string }>;

export function planScheduledRuns(
  flows: readonly Flow[],
  prev: SchedulesState,
  now: Date,
  appStartedAt: Date,
  running: ReadonlySet<string>,
  fresh: Pick<FlowItems, "suites" | "findRequest">,
  environments: Environment[],
  appEnvironmentId: string | null,
) {
  const environmentIds = environments.map((e) => e.id);
  const next: SchedulesState = {};
  const toRun: { flow: Flow; entryNodeId: string; env: Environment | null }[] = [];
  for (const f of flows) {
    for (const n of f.nodes) {
      if (n.type !== "schedule" || !n.enabled) continue;
      const key = JSON.stringify(n.schedule);
      const state = prev[n.id]?.key === key ? prev[n.id] : undefined;
      const d = decide(n.schedule, state, now, appStartedAt, running.has(f.id));
      if (d.action === "none") {
        if (state) next[n.id] = state;
      } else if (d.action === "init") {
        next[n.id] = { key, handledDue: d.due };
      } else if (d.action === "skip") {
        next[n.id] = { ...state, key, handledDue: d.due, skipped: { due: d.due, reason: d.reason } };
      } else {
        const blocked = hasErrors(validateFlow(f, fresh.suites, fresh.findRequest, { entryNodeId: n.id, environmentIds }));
        const resolved = scheduleEnvironment(n, environments, appEnvironmentId);
        const reason = resolved.missing ? "its environment was deleted" : "the flow has problems to fix";
        next[n.id] = blocked
          ? { ...state, key, handledDue: d.due, skipped: { due: d.due, reason } }
          : { ...state, key, handledDue: d.due, ranDue: d.due };
        if (!blocked) toRun.push({ flow: f, entryNodeId: n.id, env: resolved.env });
      }
    }
  }
  return { next, toRun };
}

/**
 * A due run that was not accepted: the flow was started a moment before, such as by its other Schedule step. It counts as
 * skipped and not as run. `prev` and `next` are from before and after planScheduledRuns.
 */
export function refuseRun(prev: SchedulesState, next: SchedulesState, entryNodeId: string): SchedulesState {
  const { ranDue: _notRun, ...now } = next[entryNodeId];
  const before = prev[entryNodeId]?.key === now.key ? prev[entryNodeId].ranDue : undefined;
  return { ...next, [entryNodeId]: { ...now, ...(before ? { ranDue: before } : {}), skipped: { due: now.handledDue, reason: "the flow was already running" } } };
}
