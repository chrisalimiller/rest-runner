import { environmentVars, type Environment } from "../environments";
import { environmentDisplayName } from "../runEnvironment";
import type { Vars } from "../template";
import type { LookupRecord, Tool } from "./types";

export type ResolvedToolEnvironment =
  | { usable: true; locked: boolean; environment: Environment | null }
  | { usable: false; locked: true; environmentId: string };

export function resolveToolEnvironment(tool: Pick<Tool, "settings">, environments: readonly Environment[], appEnvironmentId: string | null): ResolvedToolEnvironment {
  const lock = tool.settings.environment;
  const id = lock.kind === "locked" ? lock.environmentId : appEnvironmentId;
  const environment = environments.find((e) => e.id === id) ?? null;
  if (lock.kind === "follow") return { usable: true, locked: false, environment };
  return lock.environmentId !== null && !environment ? { usable: false, locked: true, environmentId: lock.environmentId } : { usable: true, locked: true, environment };
}

export interface EnvironmentDeps {
  envVars: Vars;
  environmentId: string | null;
  environmentName?: string;
  /** One that is coloured or marked as production makes write calls ask first. */
  environment: Environment | null;
}

export function environmentDeps(on: ResolvedToolEnvironment): EnvironmentDeps | null {
  if (!on.usable) return null;
  const { environment } = on;
  return { envVars: environmentVars(environment), environmentId: environment?.id ?? null, environmentName: environment ? environmentDisplayName(environment) : undefined, environment };
}

export function unlockNeedsConfirm(on: ResolvedToolEnvironment, appEnvironment: Environment | null): boolean {
  return !on.usable || (on.environment?.id ?? null) !== (appEnvironment?.id ?? null);
}

/** Legacy lookups carry only a name. Return undefined if that name no longer resolves. */
export function recordEnvironmentId(record: Pick<LookupRecord, "environmentId" | "environmentName" | "sample">, environments: readonly Environment[], current?: string | null): string | null | undefined {
  if (record.sample) return undefined;
  if (record.environmentId !== undefined) return record.environmentId;
  if (record.environmentName === undefined) return null;
  const matches = environments.filter((e) => e.name === record.environmentName);
  return matches.length === 1 ? matches[0].id : matches.find((e) => e.id === current)?.id;
}

export const lostLockNote = (toolName: string) => `"${toolName || "(unnamed)"}" was locked to an environment that is not here, so it follows the app environment.`;

/**
 * An imported tool never arrives locked to an environment that is not here: it follows the app instead. `renamed` maps an
 * environment id in the file to the one it was imported as.
 */
export function arriveTool(tool: Tool, environments: readonly Environment[], renamed: ReadonlyMap<string, string> = new Map()): Tool {
  const lock = tool.settings.environment;
  if (lock.kind === "follow" || lock.environmentId === null) return tool;
  const id = renamed.get(lock.environmentId) ?? lock.environmentId;
  const environment = environments.some((e) => e.id === id) ? { kind: "locked" as const, environmentId: id } : { kind: "follow" as const };
  return { ...tool, settings: { ...tool.settings, environment } };
}
