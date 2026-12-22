import type { EnvColor, Environment } from "./environments";

export interface RunEnvironment {
  /** An empty name records No environment. Older records may omit the name. */
  environmentName?: string;
  environmentDetails?: { id: string | null; color?: EnvColor };
}

export function captureRunEnvironment(env: Environment | null | undefined) {
  return {
    environmentName: env ? env.name || "(unnamed)" : "",
    environmentDetails: { id: env?.id ?? null, color: env?.color },
  };
}
