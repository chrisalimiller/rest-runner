import { requestPlaceholders } from "./request";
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
