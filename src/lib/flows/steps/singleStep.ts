import { requestPlaceholders } from "../../request";
import { applyTemplate, findPlaceholders, type Vars } from "../../template";
import { SECRET_MASK } from "../../secrets";
import type { CaseResult } from "../../testing/types";
import { detectVarSets } from "../../testing/varsDetect";
import type { RequestDef, SendOutcome } from "../../types";
import { parseCsv } from "../../csv";
import type { FlowItems } from "../items";
import { loopBodyIds } from "../progress";
import type { Flow, FlowNode, FlowStep, RunRequestNode } from "../types";
import { displayKeepPath } from "../values";

export interface StepInputEntry {
  name: string;
  value: string | null;
  source: string;
  missing: boolean;
}

export type SingleStepPlan =
  | { ok: true; def: RequestDef; vars: Vars; inputs: StepInputEntry[] }
  | { ok: false; missing: string[]; why: string; inputs: StepInputEntry[] };

/** The most recent FlowStep recorded for `nodeId` in a list of run steps, if any. */
export function lastStepForNode(steps: readonly FlowStep[] | undefined, nodeId: string): FlowStep | null {
  if (!steps || steps.length === 0) return null;
  let best: FlowStep | null = null;
  for (const s of steps) {
    if (s.nodeId === nodeId && (!best || s.index > best.index)) best = s;
  }
  return best;
}

/** Flow variables available to `nodeId` from the shown run: its own `varsBefore`, or the latest `varsAfter` in the run. */
export function flowVarsFromRun(steps: readonly FlowStep[] | undefined, nodeId: string): Vars {
  if (!steps || steps.length === 0) return {};
  const own = lastStepForNode(steps, nodeId);
  if (own) return { ...own.varsBefore };
  let latest: FlowStep | null = null;
  for (const s of steps) {
    if (!latest || s.index > latest.index) latest = s;
  }
  return latest ? { ...latest.varsAfter } : {};
}

/** The columns of the CSV row a step last ran with, inside one loop or several. They are not flow variables. */
function rowVarsFromRun(steps: readonly FlowStep[] | undefined, node: RunRequestNode, flow: Flow): Vars {
  const own = lastStepForNode(steps, node.id);
  if (own?.row === undefined) return {};
  const used = stepLastCall(own)?.vars ?? {};
  const taken = new Set((node.takes ?? []).map((t) => t.name.trim()));
  const loops = flow.nodes
    .flatMap((n) => (n.type === "loop" && n.data ? [{ csv: parseCsv(n.data.text), body: loopBodyIds(flow, n.id) }] : []))
    .filter(({ body }) => body.has(node.id))
    .sort((a, b) => b.body.size - a.body.size);
  const out: Vars = {};
  for (const [i, { csv }] of loops.entries()) {
    // The step recorded only the row of the innermost loop.
    const row = i === loops.length - 1 ? csv.rows[own.row] : undefined;
    for (const name of csv.headers) {
      const value = taken.has(name) ? row?.[name] : (used[name] ?? row?.[name]);
      if (value !== undefined) out[name] = value;
    }
  }
  return out;
}

/** Finds where a variable name was produced earlier in the flow (for "from step 1", "from environment", etc.). */
export function variableSourceLabel(
  name: string,
  nodeId: string,
  flow: Flow,
  envVars: Vars,
  numbers: ReadonlyMap<string, number>,
): string {
  const myNum = numbers.get(nodeId) ?? Infinity;
  let bestNum = -1;
  let bestLabel: string | null = null;
  for (const n of flow.nodes) {
    const num = numbers.get(n.id);
    if (num === undefined || num >= myNum) continue;
    if (n.type === "run-request" && n.keeps?.some((k) => k.name.trim() === name)) {
      if (num > bestNum) {
        bestNum = num;
        bestLabel = `from step ${num}`;
      }
    } else if (n.type === "set-var" && n.name.trim() === name) {
      if (num > bestNum) {
        bestNum = num;
        bestLabel = `from step ${num}`;
      }
    }
  }
  if (bestLabel) return bestLabel;
  if (Object.prototype.hasOwnProperty.call(envVars, name)) return "from environment";
  return "from earlier run";
}

const BY_SCRIPT = "set by its script";
const setByScript = (def: RequestDef | null | undefined) => new Set(detectVarSets(def?.preScript ?? "").map((v) => v.name));

/** The inputs of a send with the values it was filled with, which its own script can have changed. */
export function withSentValues(inputs: StepInputEntry[], used: Vars): StepInputEntry[] {
  return inputs.map((entry) =>
    Object.hasOwn(used, entry.name) && used[entry.name] !== entry.value ? { ...entry, value: used[entry.name], source: BY_SCRIPT, missing: false } : entry,
  );
}

/** Describes the inputs going into a Run request step for the right-hand detail panel. */
export function describeStepInputs(
  node: RunRequestNode,
  flow: Flow,
  items: FlowItems,
  envVars: Vars,
  steps: readonly FlowStep[] | undefined,
  numbers: ReadonlyMap<string, number>,
): StepInputEntry[] {
  const rowVars = rowVarsFromRun(steps, node, flow);
  const runVars = flowVarsFromRun(steps, node.id);
  const combined: Vars = { ...envVars, ...rowVars, ...runVars };
  const sourceOf = (name: string) =>
    Object.hasOwn(rowVars, name) && !Object.hasOwn(runVars, name) ? "from the CSV row" : variableSourceLabel(name, node.id, flow, envVars, numbers);
  const entries: StepInputEntry[] = [];
  const seen = new Set<string>();

  for (const take of node.takes ?? []) {
    const name = take.name.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const refs = findPlaceholders(take.value);
    const missingRefs = refs.filter((ref) => !Object.prototype.hasOwnProperty.call(combined, ref));
    const resolved = missingRefs.length === 0 ? applyTemplate(take.value, combined) : null;
    const source = refs.length === 1
      ? sourceOf(refs[0])
      : refs.length === 0
        ? "set on this step"
        : missingRefs.length > 0
          ? `needs {{${missingRefs[0]}}}`
          : "from earlier steps";
    entries.push({ name, value: resolved, source, missing: missingRefs.length > 0 });
  }

  const def = items.findRequest(node.requestId);
  const made = setByScript(def);
  const needed = new Set<string>();
  if (def) for (const p of requestPlaceholders(def)) needed.add(p);
  for (const a of node.assertions ?? []) {
    if (a.enabled) for (const p of findPlaceholders(a.expected)) needed.add(p);
  }
  for (const name of needed) {
    if (seen.has(name)) continue;
    seen.add(name);
    const has = Object.prototype.hasOwnProperty.call(combined, name);
    const scripted = !has && made.has(name);
    entries.push({
      name,
      value: has ? combined[name] : null,
      source: has ? sourceOf(name) : scripted ? BY_SCRIPT : "missing",
      missing: !has && !scripted,
    });
  }
  return entries;
}

/**
 * What went into a step that ran, from what its run recorded: the request as it was then, and the values it was
 * prepared with. A value the run has no record of is named as such, never filled in from today.
 */
export function describeRunInputs(
  step: FlowStep,
  node: RunRequestNode,
  items: FlowItems,
  steps: readonly FlowStep[],
  numbers: ReadonlyMap<string, number>,
): StepInputEntry[] {
  const then = step.child?.suite.cases[0];
  const def = then?.request ?? items.findRequest(node.requestId);
  const taken = new Set(step.notes.flatMap((n) => /^Set \{\{(.+?)\}\} for this step: /.exec(n)?.[1] ?? []));
  const values: Vars = stepLastCall(step)?.vars ?? step.varsBefore;

  const made = setByScript(def);
  const names = new Set(taken);
  if (def) for (const p of requestPlaceholders(def)) names.add(p);
  for (const a of then?.assertions ?? node.assertions ?? []) {
    if (a.enabled) for (const p of findPlaceholders(a.expected)) names.add(p);
  }

  const sourceOf = (name: string) => {
    if (Object.hasOwn(step.varsBefore, name) && step.varsBefore[name] === values[name]) {
      let by: FlowStep | null = null;
      for (const s of steps) {
        if (s.index < step.index && Object.hasOwn(s.varsAfter, name) && s.varsAfter[name] !== s.varsBefore[name] && (!by || s.index > by.index)) by = s;
      }
      const number = by ? numbers.get(by.nodeId) : undefined;
      return number === undefined ? "from earlier in that run" : `from step ${number}`;
    }
    if (made.has(name)) return BY_SCRIPT;
    if (taken.has(name)) return "set on this step";
    return step.row === undefined ? "from environment" : "from the row or environment";
  };

  return [...names].map((name) =>
    Object.hasOwn(values, name)
      ? { name, value: values[name], source: sourceOf(name), missing: false }
      : { name, value: null, source: "no value kept by that run", missing: true },
  );
}

/** Checks whether a Run request step has everything needed to send on its own with the last run's values. */
export function planSingleStepSend(
  node: RunRequestNode,
  flow: Flow,
  items: FlowItems,
  envVars: Vars,
  steps: readonly FlowStep[] | undefined,
  numbers: ReadonlyMap<string, number>,
): SingleStepPlan {
  const def = items.findRequest(node.requestId);
  const inputs = describeStepInputs(node, flow, items, envVars, steps, numbers);
  if (!def) {
    const why = node.requestId ? "Its saved request was deleted. Pick another request first." : "Pick a saved request first.";
    return { ok: false, missing: [], why, inputs };
  }
  const recorded = { ...rowVarsFromRun(steps, node, flow), ...flowVarsFromRun(steps, node.id) };
  // A saved run holds a mask in place of a secret. It must never be sent as if it was the value.
  const hidden = Object.keys(recorded).filter((name) => recorded[name].includes(SECRET_MASK));
  const runVars = Object.fromEntries(Object.entries(recorded).filter(([name]) => !hidden.includes(name)));
  const combined: Vars = { ...envVars, ...runVars };
  const missing: string[] = [];
  const addMissing = (name: string) => {
    if (!missing.includes(name)) missing.push(name);
  };

  const resolvedTakes: Vars = {};
  for (const take of node.takes ?? []) {
    const name = take.name.trim();
    if (!name) continue;
    const refs = findPlaceholders(take.value);
    const lacking = refs.filter((ref) => !Object.prototype.hasOwnProperty.call(combined, ref));
    if (lacking.length > 0) {
      for (const l of lacking) addMissing(l);
    } else {
      resolvedTakes[name] = applyTemplate(take.value, combined);
    }
  }

  const sendVars: Vars = { ...runVars, ...resolvedTakes };
  const effective: Vars = { ...envVars, ...sendVars };
  const made = setByScript(def);
  for (const p of requestPlaceholders(def)) {
    if (!made.has(p) && !Object.prototype.hasOwnProperty.call(effective, p)) addMissing(p);
  }

  if (missing.length > 0) {
    const list = missing.map((m) => `{{${m}}}`).join(", ");
    const secret = missing.filter((m) => hidden.includes(m)).map((m) => `{{${m}}}`).join(", ");
    const why = secret
      ? `Cannot send this step: ${secret} was hidden when the run was saved. Run the flow again first.`
      : steps && steps.length > 0
      ? `Cannot send this step: missing ${list}. Run the flow or set ${missing.length === 1 ? "it" : "them"} in the environment.`
      : `Cannot send this step: missing ${list}. Run the flow once first so earlier steps produce ${missing.length === 1 ? "it" : "them"}.`;
    return { ok: false, missing, why, inputs };
  }
  // What is shown for this send is what it sends, also where the run's own value was hidden.
  const fromEnv = (name: string) => {
    const take = node.takes?.find((t) => t.name.trim() === name);
    const refs = take ? findPlaceholders(take.value) : [name];
    return refs.length === 1 && hidden.includes(refs[0]);
  };
  const used = inputs.map((entry) =>
    Object.hasOwn(effective, entry.name)
      ? { ...entry, value: effective[entry.name], missing: false, ...(fromEnv(entry.name) ? { source: "from environment" } : {}) }
      : entry,
  );
  return { ok: true, def, vars: sendVars, inputs: used };
}

/** Reads the kept value from the last run for a step's keep rule, or null if not kept. */
export function keptValueFromStep(step: FlowStep | null, keepName: string): { found: boolean; value: string | null } | null {
  if (!step) return null;
  const name = keepName.trim();
  if (!name) return null;
  if (Object.prototype.hasOwnProperty.call(step.varsAfter, name)) {
    return { found: true, value: step.varsAfter[name] };
  }
  if (step.status === "failed") return { found: false, value: null };
  return null;
}

/** Formats the sent request line cleanly, e.g. "GET /echo/get?name=London". */
export function formatSentLine(outcome: SendOutcome | null | undefined, mask: (s: string) => string): string | null {
  if (!outcome) return null;
  const rawUrl = outcome.request.url;
  let shown = rawUrl;
  try {
    const u = new URL(rawUrl);
    shown = `${u.pathname}${u.search}` || rawUrl;
  } catch {
    shown = rawUrl;
  }
  return `${outcome.request.method} ${mask(shown)}`;
}

/** Formats a response body for display in the right-hand step panel (pretty JSON when valid). */
export function formatResponseBody(outcome: SendOutcome | null | undefined, mask: (s: string) => string, maxChars = 8000): string | null {
  if (!outcome) return null;
  if (!outcome.ok) return mask(outcome.error);
  const raw = outcome.response.body;
  if (!raw) return "(empty body)";
  let text = raw;
  try {
    text = JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    text = raw;
  }
  const masked = mask(text);
  if (masked.length <= maxChars) return masked;
  return `${masked.slice(0, maxChars)}\n… (${(masked.length - maxChars).toLocaleString("en-US")} more characters)`;
}

/** Extracts the last CaseResult of a step from a FlowStep. */
export function stepLastCall(step: FlowStep | null): CaseResult | null {
  if (!step?.child?.results.length) return null;
  return step.child.results[step.child.results.length - 1] ?? null;
}

/** Plain summary of a step's keep path for display. */
export function keepPathText(path: string): string {
  return displayKeepPath(path);
}

/** Finds a step's last check result by assertion id, when available in the shown run. */
export function checkPassedInStep(step: FlowStep | null, assertionName: string, index: number): boolean | null {
  const call = stepLastCall(step);
  if (!call) return null;
  const match = call.checks.find((c) => c.name === assertionName) ?? call.checks[index];
  return match ? match.passed : null;
}

/** Helper to get a short readable title for a node in the detail panel. */
export function stepDetailSubtitle(node: FlowNode, items: FlowItems, envName: string): string {
  let name = node.label?.trim() || "";
  if (!name) {
    if (node.type === "run-request") name = items.findRequest(node.requestId)?.name || "Request";
    else if (node.type === "run-suite") name = items.suites.find((s) => s.id === node.suiteId)?.name || "Suite";
    else if (node.type === "run-case") {
      const s = items.suites.find((x) => x.id === node.suiteId);
      const c = s?.cases.find((x) => x.id === node.caseId);
      name = c ? `${s!.name} › ${c.name}` : "Case";
    }
  }
  if (!name) return envName ? `on ${envName}` : "";
  return envName ? `${name} on ${envName}` : name;
}
