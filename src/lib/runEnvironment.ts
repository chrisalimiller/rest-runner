import type { EnvColor, Environment } from "./environments";

export interface RunEnvironment {
  /** An empty name records No environment. Older records may omit the name. */
  environmentName?: string;
  environmentDetails?: { id: string | null; color?: EnvColor };
}

export const environmentDisplayName = (env: Environment) => (env.name.trim() ? env.name : "(unnamed)");

export function captureRunEnvironment(env: Environment | null | undefined) {
  return {
    environmentName: env ? environmentDisplayName(env) : "",
    environmentDetails: { id: env?.id ?? null, color: env?.color },
  };
}
