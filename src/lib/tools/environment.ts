import { environmentVars, type Environment } from "../environments";
import type { Vars } from "../template";
import type { LookupRecord, Tool } from "./types";

/**
 * Where a tool runs right now. `environment` is null for "No environment". Not usable: the tool is locked to an environment that
 * was deleted, so it must send nothing until another is picked or it is unlocked.
 */
export type ResolvedToolEnvironment =
  | { usable: true; locked: boolean; environment: Environment | null }
  | { usable: false; locked: true; environmentId: string };

/** The one place a tool's environment is worked out from its settings. `appEnvironmentId` is the app's selected environment. */
export function resolveToolEnvironment(tool: Pick<Tool, "settings">, environments: readonly Environment[], appEnvironmentId: string | null): ResolvedToolEnvironment {
  const lock = tool.settings.environment;
  const id = lock.kind === "locked" ? lock.environmentId : appEnvironmentId;
  const environment = environments.find((e) => e.id === id) ?? null;
  if (lock.kind === "follow") return { usable: true, locked: false, environment };
  return lock.environmentId !== null && !environment ? { usable: false, locked: true, environmentId: lock.environmentId } : { usable: true, locked: true, environment };
}

/** What a send takes from the environment. */
export interface EnvironmentDeps {
  envVars: Vars;
  environmentId: string | null;
  environmentName?: string;
  /** A coloured one makes write calls ask first. */
  environment: Environment | null;
}

/** Null when nothing may be sent. */
export function environmentDeps(on: ResolvedToolEnvironment): EnvironmentDeps | null {
  if (!on.usable) return null;
  const { environment } = on;
  return { envVars: environmentVars(environment), environmentId: environment?.id ?? null, environmentName: environment?.name, environment };
}

/** Unlocking asks first only when it would change where the tool runs. */
export function unlockNeedsConfirm(on: ResolvedToolEnvironment, appEnvironment: Environment | null): boolean {
  return !on.usable || (on.environment?.id ?? null) !== (appEnvironment?.id ?? null);
}

/**
 * The id of the environment a saved lookup ran on. Lookups saved before ids were kept have the name only; undefined when no
 * environment has that name any more.
 */
export function recordEnvironmentId(record: Pick<LookupRecord, "environmentId" | "environmentName">, environments: readonly Environment[]): string | null | undefined {
  if (record.environmentId !== undefined) return record.environmentId;
  if (record.environmentName === undefined) return null;
  return environments.find((e) => e.name === record.environmentName)?.id;
}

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
