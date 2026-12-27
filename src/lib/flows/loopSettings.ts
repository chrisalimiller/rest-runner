import { parseCsv } from "../csv";
import { requestPlaceholders } from "../request";
import { detectVarSets } from "../testing/varsDetect";
import { findPlaceholders, type Vars } from "../template";
import type { FlowItems } from "./items";
import { loopBodyIds } from "./progress";
import type { Flow, LoopNode } from "./types";

export interface LoopColumnUsage {
  /** {{placeholders}} the Run request steps inside the loop use, in the order found. */
  placeholders: string[];
  /** Placeholders filled by a CSV column. */
  fromColumns: string[];
  /** Not a column, but the environment or a flow variable can supply it. */
  fromEnvOrFlow: string[];
  /** Nothing supplies these: they are sent as written. */
  unresolved: string[];
  /** CSV columns no request inside the loop uses. */
  unusedColumns: string[];
  /** How many Run request steps are wired inside the loop. */
  requestSteps: number;
}

/** Which of the loop's CSV columns the Run request steps wired inside it use, and what fills the other placeholders. */
export function loopColumnUsage(flow: Flow, loop: LoopNode, items: FlowItems, envVars: Vars): LoopColumnUsage {
  const columns = loop.data ? parseCsv(loop.data.text).headers : [];
  const body = loopBodyIds(flow, loop.id);
  const placeholders: string[] = [];
  const flowVars = new Set<string>();
  let requestSteps = 0;
  for (const n of flow.nodes) {
    if (n.type === "set-var" && n.name.trim()) flowVars.add(n.name.trim());
    if (n.type !== "run-request") continue;
    for (const k of n.keeps ?? []) if (k.name.trim()) flowVars.add(k.name.trim());
    const def = items.findRequest(n.requestId);
    // Scripts anywhere in the flow can leave variables behind for the loop's requests.
    if (def) for (const v of [...detectVarSets(def.preScript ?? ""), ...detectVarSets(def.postScript ?? "")]) flowVars.add(v.name);
    if (!body.has(n.id) || !def) continue;
    requestSteps += 1;
    const taken = new Set((n.takes ?? []).map((t) => t.name.trim()).filter(Boolean));
    for (const p of requestPlaceholders(def)) if (!taken.has(p) && !placeholders.includes(p)) placeholders.push(p);
    for (const t of n.takes ?? []) for (const p of findPlaceholders(t.value)) if (!placeholders.includes(p)) placeholders.push(p);
  }
  const fromColumns = placeholders.filter((p) => columns.includes(p));
  const fromEnvOrFlow = placeholders.filter((p) => !columns.includes(p) && (Object.prototype.hasOwnProperty.call(envVars, p) || flowVars.has(p)));
  const unresolved = placeholders.filter((p) => !fromColumns.includes(p) && !fromEnvOrFlow.includes(p));
  return { placeholders, fromColumns, fromEnvOrFlow, unresolved, unusedColumns: columns.filter((c) => !placeholders.includes(c)), requestSteps };
}
