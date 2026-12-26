import { useSyncExternalStore } from "react";
import { getActiveEnvironmentId } from "../activeEnvironment";
import { loadEnvironments } from "../environments";
import { libraryStore } from "../library/libraryStore";
import { flowJob } from "../runs/jobs/flow";
import { running } from "../runs/registry";
import { startRun } from "../runs/startRun";
import { isPlainObject, load, save } from "../storage";
import { readFlowItems } from "./items";
import { planScheduledRuns, refuseRun, type SchedulesState } from "./scheduledRuns";

/** Starts flows when their Schedule steps come due, on whatever page the person is. Root starts it once. */

const STATE_KEY = "rest-runner.flow-schedules";
/** How often it looks for runs that came due. */
const TICK_MS = 15_000;

let state: SchedulesState | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
let appStartedAt: Date | null = null;
const listeners = new Set<() => void>();

const read = () => (state ??= load<SchedulesState>(STATE_KEY, {}, isPlainObject));

function put(next: SchedulesState): void {
  if (JSON.stringify(next) === JSON.stringify(read())) return;
  state = next;
  save(STATE_KEY, next);
  for (const l of [...listeners]) l();
}

export function tick(now = new Date()): void {
  appStartedAt ??= now;
  const busy = new Set(running().flatMap((r) => (r.kind === "flow" ? [(r.view as { flowId: string }).flowId] : [])));
  const prev = read();
  const plan = planScheduledRuns(libraryStore.get().flows, prev, now, appStartedAt, busy, readFlowItems(), loadEnvironments(), getActiveEnvironmentId());
  let { next } = plan;
  // Saved before anything is sent: an app that closes now must not send it again after the restart.
  put(next);
  for (const { flow, entryNodeId, env } of plan.toRun)
    startRun(flowJob(flow, env, { entryNodeId }), { ask: false, onBusy: () => (next = refuseRun(prev, next, entryNodeId)) });
  put(next);
}

/** Starts the timer, once however often it is called. Returns how to stop it. */
export function startScheduler(): () => void {
  if (timer === undefined) {
    tick();
    timer = setInterval(() => tick(), TICK_MS);
  }
  return () => {
    clearInterval(timer);
    timer = undefined;
  };
}

/** What each Schedule step did last. */
export function useSchedules(): SchedulesState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    read,
  );
}

/** For tests: forgets what was read, as a closed app does. */
export function resetSchedulerForTests(): void {
  clearInterval(timer);
  timer = undefined;
  state = null;
  appStartedAt = null;
}
