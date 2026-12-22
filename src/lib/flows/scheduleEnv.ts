import type { Environment } from "../environments";
import type { Flow, ScheduleNode } from "./types";

export interface ScheduleEnvironment {
  /** The environment the run uses; null for "No environment" or one that no longer exists. */
  env: Environment | null;
  follows: boolean;
  /** The step pins an environment that was deleted. */
  missing: boolean;
}

export function scheduleEnvironment(node: Pick<ScheduleNode, "environmentId">, environments: Environment[], appEnvironmentId: string | null): ScheduleEnvironment {
  if (node.environmentId === undefined) return { env: environments.find((e) => e.id === appEnvironmentId) ?? null, follows: true, missing: false };
  if (node.environmentId === null) return { env: null, follows: false, missing: false };
  const env = environments.find((e) => e.id === node.environmentId) ?? null;
  return { env, follows: false, missing: !env };
}

/**
 * The environment a flow run uses. A run from a Schedule step (by hand or by the timer) takes that step's own; a run
 * from Start, or a re-run of failed rows, takes the app's.
 */
export function flowRunEnvironment(flow: Pick<Flow, "nodes">, entryNodeId: string | undefined, environments: Environment[], appEnvironmentId: string | null): Environment | null {
  const entry = flow.nodes.find((n) => n.id === entryNodeId);
  return scheduleEnvironment(entry?.type === "schedule" ? entry : {}, environments, appEnvironmentId).env;
}

export function scheduleEnvironmentText(r: ScheduleEnvironment): string {
  if (r.follows) return "App environment";
  if (r.missing) return "Environment deleted";
  return r.env ? r.env.name.trim() || "(unnamed)" : "No environment";
}
