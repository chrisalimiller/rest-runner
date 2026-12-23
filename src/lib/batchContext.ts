import type { Environment } from "./environments";
import { requestPlaceholders } from "./request";
import { captureRunEnvironment, type RunEnvironment } from "./runEnvironment";
import type { Vars } from "./template";
import { detectVarSets } from "./testing/varsDetect";
import type { RequestDef } from "./types";

/** Where each placeholder of a request gets its value in a batch over these columns. */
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

interface RetryInput {
  /** The request and columns of the run being retried, not the ones in the editor. */
  def: RequestDef;
  columns: string[];
  /** Values as they are now, which is what the retry sends. */
  envVars: Vars;
  scriptVars: Vars;
  environment: Environment | null;
  /** The environment the run was started with. */
  runEnvironment: RunEnvironment;
}

/** What a retry of failed rows will send and where, for the text beside the button and the production question. */
export function retryContext({ def, columns, envVars, scriptVars, environment, runEnvironment }: RetryInput) {
  const now = captureRunEnvironment(environment);
  const named = (e: RunEnvironment) => e.environmentName || "no environment";
  const environmentChanged = now.environmentDetails.id !== runEnvironment.environmentDetails?.id;
  const start = "Sends the request as it was when this run started";
  return {
    missing: classifyPlaceholders(def, columns, envVars, scriptVars).missing,
    environmentChanged,
    note: environmentChanged
      ? `${start}, but with a different environment: ${named(now)} now, not ${named(runEnvironment)} as in the run.`
      : `${start}, with the environment selected now: ${named(now)}.`,
  };
}
