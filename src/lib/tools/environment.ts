import type { Environment } from "../environments";
import type { Tool } from "./types";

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
