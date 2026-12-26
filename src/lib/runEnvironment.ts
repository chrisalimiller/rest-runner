import { environmentVars, type EnvColor, type Environment } from "./environments";
import { isSecretKey, knownSecrets, rememberSecrets, withhold } from "./redactStorage";
import type { RunValues } from "./runs/record";
import { maskSecrets } from "./secrets";

export interface RunEnvironment {
  /** An empty name records No environment. Older records may omit the name. */
  environmentName?: string;
  environmentDetails?: { id: string | null; color?: EnvColor };
}

export const environmentDisplayName = (env: Environment) => (env.name.trim() ? env.name : "(unnamed)");

/** Call it when a run starts: the secret values of that moment stay masked in its results, also when they change before it ends. */
export function captureRunEnvironment(env: Environment | null | undefined) {
  rememberSecrets();
  return {
    environmentName: env ? environmentDisplayName(env) : "",
    environmentDetails: { id: env?.id ?? null, color: env?.color },
  };
}

/** The environment as it is now, to keep with a run. Left out are secret variables, names like a credential's, and values that hold a known secret. */
export function captureRunValues(env: Environment | null | undefined, secrets: readonly string[] = knownSecrets()): RunValues {
  if (!env) return { environmentId: null, environmentName: "", values: {}, withheld: [] };
  const secretNames = new Set(env.vars.filter((v) => v.enabled && v.secret).map((v) => v.key.trim()));
  const all = Object.entries(environmentVars(env));
  const hidden = ([name]: [string, string]) => secretNames.has(name) || isSecretKey(name);
  const { values, withheld } = withhold(Object.fromEntries(all.filter((v) => !hidden(v))), secrets);
  return {
    environmentId: env.id,
    environmentName: maskSecrets(environmentDisplayName(env), secrets),
    ...(env.color ? { color: env.color } : {}),
    values,
    withheld: [...withheld, ...all.filter(hidden).map(([name]) => maskSecrets(name, secrets))],
  };
}
