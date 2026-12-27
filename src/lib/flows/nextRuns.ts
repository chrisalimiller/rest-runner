import type { Environment } from "../environments";
import { formatTime, formatWeekday } from "../format";
import { nextDueAfter } from "./schedule";
import { scheduleEnvironment, scheduleEnvironmentText } from "./scheduleEnv";
import type { Flow } from "./types";

/** What the library shows about the schedules of a flow. */
export interface NextRun {
  /** When the next run starts. */
  next?: string;
  /** The environment it uses. */
  environment?: string;
  /** The latest run that was left out, as a sentence. */
  skipped?: string;
}

function timeLabel(at: Date, now: Date): string {
  return at.toDateString() === now.toDateString() ? formatTime(at) : `${formatWeekday(at)} ${formatTime(at)}`;
}

/** `skips`: the latest skipped run of each Schedule step, by the id of the step. */
export function nextRuns(
  flows: readonly Flow[],
  skips: Readonly<Record<string, { skipped?: { due: string; reason: string } } | undefined>>,
  environments: Environment[],
  appEnvironmentId: string | null,
  now = new Date(),
): Map<string, NextRun> {
  const out = new Map<string, NextRun>();
  for (const flow of flows) {
    let next: Date | null = null;
    let environment = "";
    let skipped: { due: string; reason: string } | undefined;
    for (const node of flow.nodes) {
      if (node.type !== "schedule" || !node.enabled) continue;
      const due = nextDueAfter(node.schedule, now);
      if (due && (!next || due < next)) {
        next = due;
        environment = scheduleEnvironmentText(scheduleEnvironment(node, environments, appEnvironmentId));
      }
      const skip = skips[node.id]?.skipped;
      if (skip && (!skipped || skip.due > skipped.due)) skipped = skip;
    }
    if (next || skipped)
      out.set(flow.id, {
        ...(next ? { next: timeLabel(next, now), environment } : {}),
        ...(skipped ? { skipped: `Skipped the ${timeLabel(new Date(skipped.due), now)} run: ${skipped.reason}.` } : {}),
      });
  }
  return out;
}
