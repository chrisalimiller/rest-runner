import type { Environment } from "./environments";
import { requestPlaceholders } from "./request";
import { captureRunEnvironment, type RunEnvironment } from "./runEnvironment";
import type { Vars } from "./template";
import { detectVarSets } from "./testing/varsDetect";
import type { RequestDef } from "./types";

export function classifyPlaceholders(def: RequestDef, columns: string[], envVars: Vars, scriptVars: Vars) {
  const placeholders = requestPlaceholders(def);
  // Names the pre-request script sets, or that earlier sends' scripts left behind.
  const scriptSet = new Set([...Object.keys(scriptVars), ...detectVarSets(def.preScript ?? "").map((v) => v.name)]);
  const fromEnv = placeholders.filter((p) => !columns.includes(p) && Object.prototype.hasOwnProperty.call(envVars, p));
  const fromScripts = placeholders.filter((p) => !columns.includes(p) && !fromEnv.includes(p) && scriptSet.has(p));
  return {
    placeholders,
    matched: placeholders.filter((p) => columns.includes(p)),
    fromEnv,
    fromScripts,
    missing: placeholders.filter((p) => !columns.includes(p) && !fromEnv.includes(p) && !fromScripts.includes(p)),
    unused: columns.filter((c) => !placeholders.includes(c)),
  };
}

/** Only display uses these markers. Sends and previews use actual row values. */
export function csvPlaceholderMarkers(vars: Vars, csvColumns: readonly string[] | undefined): Vars {
  if (!csvColumns?.length) return vars;
  return { ...Object.fromEntries(csvColumns.map((name) => [name, ""])), ...vars };
}

interface RetryInput {
  /** The request and columns of the run being retried, not the ones in the editor. */
  def: RequestDef;
  columns: string[];
  /** Values as they are now, which is what the retry sends. */
  envVars: Vars;
  scriptVars: Vars;
  environment: Environment | null;
  runEnvironment: RunEnvironment;
}

export function retryContext({ def, columns, envVars, scriptVars, environment, runEnvironment }: RetryInput) {
  const now = captureRunEnvironment(environment);
  const named = (e: RunEnvironment) => e.environmentName || "none";
  const environmentChanged = now.environmentDetails.id !== runEnvironment.environmentDetails?.id;
  const start = "Sends the failed rows again with the request, row values, and options from the start of this run.";
  return {
    missing: classifyPlaceholders(def, columns, envVars, scriptVars).missing,
    environmentChanged,
    note: environmentChanged
      ? `${start} Uses the current script variables and environment (now ${named(now)}, previously ${named(runEnvironment)}).`
      : `${start} Uses the current environment (${named(now)}) and script variables.`,
  };
}
