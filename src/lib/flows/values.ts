import { checkCapturePath, MAX_CAPTURE_LABEL, MAX_CAPTURE_PARSE_CHARS, MAX_CAPTURE_PATH } from "../capture";
import { parseCsv } from "../csv";
import { newId } from "../ids";
import { requestPlaceholders } from "../request";
import { isPlainObject } from "../storage";
import { findPlaceholders, type Vars } from "../template";
import { parsePath, readSteps } from "../testing/jsonPath";
import { detectVarSets } from "../testing/varsDetect";
import type { ResponseResult } from "../types";
import type { FlowItems } from "./items";
import { loopBodyIds } from "./progress";
import type { Flow, Keep, RunRequestNode, Take } from "./types";

export const MAX_FLOW_KEEPS = 20;
export const MAX_FLOW_TAKES = 20;
export const MAX_FLOW_VALUE_NAME = MAX_CAPTURE_LABEL;
export const MAX_FLOW_KEEP_PATH = MAX_CAPTURE_PATH;

/** The path without its leading `$` or `$.`, as shown to the user (e.g. `json.city`). */
export function displayKeepPath(path: string): string {
  const p = path.trim();
  if (p.startsWith("$.")) return p.slice(2);
  if (p.startsWith("$")) return p.slice(1);
  return p;
}

/** Plain-language description of a keep rule: "Keep json.city as {{name}}". */
export function describeKeep(keep: Pick<Keep, "path" | "name">): string {
  const path = displayKeepPath(keep.path);
  const name = keep.name.trim();
  if (path && name) return `Keep ${path} as {{${name}}}`;
  if (path) return `Keep ${path}`;
  if (name) return `Keep as {{${name}}}`;
  return "Keep a value";
}

/** Plain-language description of a value kept during a run: "Kept json.city as {{name}}: London". */
export function describeKept(path: string, name: string, value: string): string {
  const shown = displayKeepPath(path);
  const text = value === "" ? "(empty)" : value;
  return `Kept ${shown} as {{${name}}}: ${text}`;
}

/** Plain-language description of a value set for one step: "Set {{name}} for this step: London". */
export function describeTaken(name: string, value: string): string {
  const text = value === "" ? "(empty)" : value;
  return `Set {{${name}}} for this step: ${text}`;
}

const NOTE_LIMIT = 600;

/** A kept or set note cut to a readable length. Give it the masked text: cutting first could leave part of a secret visible. */
export function shortNote(note: string): string {
  if (note.length <= NOTE_LIMIT || !/^(Kept |Set \{\{)/.test(note)) return note;
  const last = note.charCodeAt(NOTE_LIMIT - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? NOTE_LIMIT - 1 : NOTE_LIMIT;
  return `${note.slice(0, end)}… (${(note.length - end).toLocaleString("en-US")} more characters)`;
}

/** Why a keep path cannot be used, or null when it can. */
export function checkKeepPath(path: string): string | null {
  const problem = checkCapturePath(path);
  if (problem) {
    return problem === "Only the response body can be captured, not a header."
      ? "Only the response body can be kept, not a header."
      : problem;
  }
  try {
    if (parsePath(path).length === 0) return "Enter a path such as $.data.status.";
  } catch (e) {
    return e instanceof Error ? e.message : "This path cannot be read.";
  }
  return null;
}

/** Why a keep or take variable name cannot be used, or null when it can. */
export function checkValueName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === "") return "Enter a variable name.";
  if (trimmed.length > MAX_FLOW_VALUE_NAME) return `A variable name can have at most ${MAX_FLOW_VALUE_NAME} characters.`;
  // {{a{b}} can never be filled, and a plain object does not hold a value under __proto__.
  if (/[{}]/.test(trimmed)) return "A variable name cannot contain { or }.";
  if (trimmed === "__proto__") return "__proto__ cannot be used as a variable name.";
  return null;
}

/** Keeps usable keep entries and drops malformed ones. Keeps empty drafts while editing. */
export function cleanKeeps(input: unknown): Keep[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: Keep[] = [];
  for (const item of input) {
    if (out.length >= MAX_FLOW_KEEPS) break;
    if (!isPlainObject(item) || typeof item.id !== "string" || item.id === "" || seen.has(item.id)) continue;
    if (typeof item.name !== "string" || typeof item.path !== "string") continue;
    seen.add(item.id);
    out.push({
      id: item.id,
      name: item.name.slice(0, MAX_FLOW_VALUE_NAME),
      path: item.path.slice(0, MAX_FLOW_KEEP_PATH),
    });
  }
  return out;
}

/** Keeps usable take entries and drops malformed ones. Keeps empty drafts while editing. */
export function cleanTakes(input: unknown): Take[] {
  if (!Array.isArray(input)) return [];
  const out: Take[] = [];
  for (const item of input) {
    if (out.length >= MAX_FLOW_TAKES) break;
    if (!isPlainObject(item) || typeof item.name !== "string" || typeof item.value !== "string") continue;
    out.push({
      name: item.name.slice(0, MAX_FLOW_VALUE_NAME),
      value: item.value,
    });
  }
  return out;
}

/** True when a flow uses keeps or takes on any Run request step. */
export function flowUsesValues(flow: Flow): boolean {
  return flow.nodes.some((n) => n.type === "run-request" && ((n.keeps?.length ?? 0) > 0 || (n.takes?.length ?? 0) > 0));
}

/* ---------- Pure editing helpers (shared by Map settings and Steps) ---------- */

export function newKeep(path = "", name = ""): Keep {
  return { id: newId(), path: path.slice(0, MAX_FLOW_KEEP_PATH), name: name.slice(0, MAX_FLOW_VALUE_NAME) };
}

export function newTake(name = "", value = ""): Take {
  return { name: name.slice(0, MAX_FLOW_VALUE_NAME), value };
}

function withKeeps(node: RunRequestNode, keeps: Keep[]): RunRequestNode {
  if (keeps.length === 0) {
    const { keeps: _drop, ...rest } = node;
    return rest;
  }
  return { ...node, keeps };
}

function withTakes(node: RunRequestNode, takes: Take[]): RunRequestNode {
  if (takes.length === 0) {
    const { takes: _drop, ...rest } = node;
    return rest;
  }
  return { ...node, takes };
}

/** A variable name that does not clash with names already kept on this step. */
export function freeKeepName(keeps: readonly Keep[], base: string): string {
  const clean = base.trim().slice(0, MAX_FLOW_VALUE_NAME) || "value";
  const taken = new Set(keeps.map((k) => k.name.trim()).filter(Boolean));
  if (!taken.has(clean)) return clean;
  for (let n = 2; ; n++) {
    const suffix = String(n);
    const candidate = `${clean.slice(0, MAX_FLOW_VALUE_NAME - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export function addKeep(node: RunRequestNode, keep?: Partial<Pick<Keep, "path" | "name">>): RunRequestNode {
  const list = node.keeps ?? [];
  if (list.length >= MAX_FLOW_KEEPS) return node;
  return withKeeps(node, [...list, newKeep(keep?.path, keep?.name)]);
}

/** Adds a value chosen in the picker, reusing a blank draft row if one exists and keeping the name unique. */
export function addPickedKeep(node: RunRequestNode, path: string, suggestedName: string): RunRequestNode {
  const list = node.keeps ?? [];
  const name = freeKeepName(list, suggestedName);
  const blank = list.findIndex((k) => k.path.trim() === "" && k.name.trim() === "");
  if (blank !== -1) {
    return withKeeps(
      node,
      list.map((k, i) => (i === blank ? { ...k, path: path.slice(0, MAX_FLOW_KEEP_PATH), name } : k)),
    );
  }
  if (list.length >= MAX_FLOW_KEEPS) return node;
  return withKeeps(node, [...list, newKeep(path, name)]);
}

export function updateKeep(node: RunRequestNode, id: string, patch: Partial<Pick<Keep, "path" | "name">>): RunRequestNode {
  const list = node.keeps ?? [];
  return withKeeps(
    node,
    list.map((k) =>
      k.id === id
        ? {
            ...k,
            ...(patch.path !== undefined ? { path: patch.path.slice(0, MAX_FLOW_KEEP_PATH) } : {}),
            ...(patch.name !== undefined ? { name: patch.name.slice(0, MAX_FLOW_VALUE_NAME) } : {}),
          }
        : k,
    ),
  );
}

export function renameKeep(node: RunRequestNode, id: string, name: string): RunRequestNode {
  return updateKeep(node, id, { name });
}

export function removeKeep(node: RunRequestNode, id: string): RunRequestNode {
  return withKeeps(node, (node.keeps ?? []).filter((k) => k.id !== id));
}

export function addTake(node: RunRequestNode, take?: Partial<Take>): RunRequestNode {
  const list = node.takes ?? [];
  if (list.length >= MAX_FLOW_TAKES) return node;
  return withTakes(node, [...list, newTake(take?.name, take?.value)]);
}

export function updateTake(node: RunRequestNode, index: number, patch: Partial<Take>): RunRequestNode {
  const list = node.takes ?? [];
  if (index < 0 || index >= list.length) return node;
  return withTakes(
    node,
    list.map((t, i) =>
      i === index
        ? {
            ...t,
            ...(patch.name !== undefined ? { name: patch.name.slice(0, MAX_FLOW_VALUE_NAME) } : {}),
            ...(patch.value !== undefined ? { value: patch.value } : {}),
          }
        : t,
    ),
  );
}

export function renameTake(node: RunRequestNode, index: number, name: string): RunRequestNode {
  return updateTake(node, index, { name });
}

export function removeTake(node: RunRequestNode, index: number): RunRequestNode {
  return withTakes(node, (node.takes ?? []).filter((_, i) => i !== index));
}

/* ---------- Evaluating keeps from a live response (never masks, never cuts) ---------- */

export interface KeptValue {
  id: string;
  name: string;
  path: string;
  value: string;
}

export type KeepsEvaluation =
  | { ok: true; kept: KeptValue[] }
  | { ok: false; reason: string };

/**
 * Reads every keep from the live response without masking or truncating.
 * Fails as soon as any keep is missing, null, non-scalar, or the answer is unusable.
 */
export function evaluateKeeps(keeps: readonly Keep[], response: ResponseResult | null | undefined): KeepsEvaluation {
  if (keeps.length === 0) return { ok: true, kept: [] };
  const firstName = keeps[0].name.trim() || displayKeepPath(keeps[0].path) || "value";
  if (!response) return { ok: false, reason: `${firstName} cannot be kept: no answer came back` };
  if (response.bodyBase64 !== undefined) return { ok: false, reason: `${firstName} cannot be kept: the answer is not text` };
  const size = Math.max(response.body.length, response.sizeBytes ?? 0);
  if (size > MAX_CAPTURE_PARSE_CHARS) return { ok: false, reason: `${firstName} cannot be kept: the answer is too large` };
  if (response.body.trim() === "") return { ok: false, reason: `${firstName} cannot be kept: the answer is empty` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(response.body);
  } catch {
    return { ok: false, reason: `${firstName} cannot be kept: the answer is not JSON` };
  }

  const kept: KeptValue[] = [];
  for (const keep of keeps) {
    const name = keep.name.trim();
    const rawPath = keep.path.trim();
    const shown = displayKeepPath(rawPath);
    const label = name || shown || "value";
    if (!name) return { ok: false, reason: "A kept value has no variable name" };
    if (checkKeepPath(rawPath) !== null) return { ok: false, reason: `${label} cannot be kept: invalid path (${shown || rawPath})` };
    let steps: (string | number)[];
    try {
      steps = parsePath(rawPath);
    } catch {
      return { ok: false, reason: `${label} cannot be kept: invalid path (${shown || rawPath})` };
    }
    const value = readSteps(parsed, steps);
    const detail = shown && shown !== label ? ` (${shown})` : "";
    if (value === undefined) return { ok: false, reason: `${label} is not in the answer${detail}` };
    if (value === null) return { ok: false, reason: `${label} is null in the answer${detail}` };
    if (Array.isArray(value)) return { ok: false, reason: `${label}${detail} is a list, not a single value` };
    if (typeof value === "object") return { ok: false, reason: `${label}${detail} is an object, not a single value` };
    if (typeof value === "number" && !Number.isFinite(value)) return { ok: false, reason: `${label}${detail} is not a usable number` };
    // JSON.parse has rounded such a number already, so the next request would send another one.
    if (typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)) return { ok: false, reason: `${label}${detail} has more digits than the app can keep` };
    kept.push({ id: keep.id, name, path: rawPath, value: typeof value === "string" ? value : String(value) });
  }
  return { ok: true, kept };
}

/* ---------- Suggestions and variable references ---------- */

const VAR_READ = /\brr\s*\.\s*vars\s*\.\s*(?:get|has)\s*\(\s*(["'`])((?:(?!\1)[^\\\n]|\\.)+)\1\s*\)/g;
const VAR_ALL_OR_DYNAMIC = /\brr\s*\.\s*vars\s*\.\s*(?:all\s*\(|(?:get|has)\s*\(\s*[^"'`)\s])/;

/** Variable names explicitly read in a script, plus whether it reads variables dynamically. */
export function detectVarReads(script: string): { names: Set<string>; dynamic: boolean } {
  const names = new Set<string>();
  if (!script || script.trim() === "") return { names, dynamic: false };
  for (const m of script.matchAll(VAR_READ)) {
    if (m[1] === "`" && m[2].includes("${")) return { names, dynamic: true };
    names.add(m[2]);
  }
  return { names, dynamic: VAR_ALL_OR_DYNAMIC.test(script) };
}

/** True when `nodeId` can run more than once (inside a loop, or reachable from itself in the graph). */
export function nodeCanRepeat(flow: Flow, nodeId: string): boolean {
  for (const n of flow.nodes) {
    if (n.type === "loop" && loopBodyIds(flow, n.id).has(nodeId)) return true;
  }
  const seen = new Set<string>();
  const queue: string[] = [];
  const next = new Map<string, string[]>();
  for (const e of flow.edges) {
    const list = next.get(e.source);
    if (list) list.push(e.target);
    else next.set(e.source, [e.target]);
  }
  const visit = (id: string) => {
    for (const target of next.get(id) ?? []) {
      if (seen.has(target)) continue;
      seen.add(target);
      queue.push(target);
    }
  };
  visit(nodeId);
  for (let i = 0; i < queue.length; i++) {
    if (queue[i] === nodeId) return true;
    visit(queue[i]);
  }
  return false;
}

/** Names a node reads from flow/environment variables (excluding names filled by its own takes). */
export function nodeReadVars(node: Flow["nodes"][number], items: FlowItems): { names: Set<string>; dynamic: boolean } {
  const names = new Set<string>();
  let dynamic = false;
  const addScript = (code?: string) => {
    if (!code) return;
    const r = detectVarReads(code);
    for (const n of r.names) names.add(n);
    if (r.dynamic) dynamic = true;
  };
  if (node.type === "run-request") {
    const taken = new Set((node.takes ?? []).map((t) => t.name.trim()).filter(Boolean));
    for (const t of node.takes ?? []) for (const p of findPlaceholders(t.value)) names.add(p);
    const req = items.findRequest(node.requestId);
    if (req) {
      for (const p of requestPlaceholders(req)) if (!taken.has(p)) names.add(p);
      addScript(req.preScript);
      addScript(req.postScript);
    }
    for (const a of node.assertions ?? []) {
      if (!a.enabled) continue;
      for (const p of findPlaceholders(a.expected)) if (!taken.has(p)) names.add(p);
    }
  } else if (node.type === "run-case") {
    const c = items.suites.find((s) => s.id === node.suiteId)?.cases.find((x) => x.id === node.caseId);
    if (c) {
      for (const p of requestPlaceholders(c.request)) names.add(p);
      for (const a of c.assertions) if (a.enabled) for (const p of findPlaceholders(a.expected)) names.add(p);
      addScript(c.request.preScript);
      addScript(c.request.postScript);
      addScript(c.preScript);
      addScript(c.postScript);
    }
  } else if (node.type === "run-suite") {
    const suite = items.suites.find((s) => s.id === node.suiteId);
    if (suite) {
      for (const c of suite.cases) {
        if (!c.enabled) continue;
        for (const p of requestPlaceholders(c.request)) names.add(p);
        for (const a of c.assertions) if (a.enabled) for (const p of findPlaceholders(a.expected)) names.add(p);
        addScript(c.request.preScript);
        addScript(c.request.postScript);
        addScript(c.preScript);
        addScript(c.postScript);
      }
    }
  } else if (node.type === "if") {
    if (node.condition.source === "variable" && node.condition.property.trim()) names.add(node.condition.property.trim());
    for (const p of findPlaceholders(node.condition.expected)) names.add(p);
  } else if (node.type === "set-var") {
    for (const p of findPlaceholders(node.value)) names.add(p);
  } else if (node.type === "end-row") {
    for (const p of findPlaceholders(node.reason)) names.add(p);
  }
  return { names, dynamic };
}

/** Placeholders used by a Run request step's saved request and checks, for suggesting "Set for this step" names. */
export function takeNameSuggestions(node: RunRequestNode, items: FlowItems): string[] {
  const out: string[] = [];
  const add = (name: string) => {
    if (name && !out.includes(name)) out.push(name);
  };
  const req = items.findRequest(node.requestId);
  if (req) for (const p of requestPlaceholders(req)) add(p);
  for (const a of node.assertions ?? []) if (a.enabled) for (const p of findPlaceholders(a.expected)) add(p);
  return out;
}

/** Variable names defined in the flow (keeps, Set variable, scripts, and enclosing loop CSV columns). */
export function flowAvailableVars(flow: Flow, nodeId: string, items: FlowItems, envVars: Vars): { names: string[]; vars: Vars } {
  const ordered: string[] = [];
  const vars: Vars = { ...envVars };
  const add = (name: string) => {
    const n = name.trim();
    if (!n) return;
    if (!ordered.includes(n)) ordered.push(n);
    if (!Object.prototype.hasOwnProperty.call(vars, n)) vars[n] = "";
  };
  const repeatSelf = nodeCanRepeat(flow, nodeId);
  for (const n of flow.nodes) {
    if (n.type === "run-request" && (n.id !== nodeId || repeatSelf)) {
      for (const k of n.keeps ?? []) add(k.name);
    }
  }
  for (const n of flow.nodes) {
    if (n.type === "set-var") add(n.name);
    else if (n.type === "run-request") {
      const def = items.findRequest(n.requestId);
      if (def) for (const v of [...detectVarSets(def.preScript ?? ""), ...detectVarSets(def.postScript ?? "")]) add(v.name);
    } else if (n.type === "run-case") {
      const c = items.suites.find((s) => s.id === n.suiteId)?.cases.find((x) => x.id === n.caseId);
      if (c) {
        for (const v of [...detectVarSets(c.request.preScript ?? ""), ...detectVarSets(c.request.postScript ?? ""), ...detectVarSets(c.preScript), ...detectVarSets(c.postScript)]) add(v.name);
      }
    } else if (n.type === "run-suite") {
      const s = items.suites.find((x) => x.id === n.suiteId);
      if (s) {
        for (const c of s.cases) {
          if (!c.enabled) continue;
          for (const v of [...detectVarSets(c.request.preScript ?? ""), ...detectVarSets(c.request.postScript ?? ""), ...detectVarSets(c.preScript), ...detectVarSets(c.postScript)]) add(v.name);
        }
      }
    } else if (n.type === "loop" && n.data && loopBodyIds(flow, n.id).has(nodeId)) {
      for (const h of parseCsv(n.data.text).headers) add(h);
    }
  }
  for (const name of Object.keys(envVars)) add(name);
  return { names: ordered, vars };
}

/** Suggested {{variable}} values for "Set for this step". */
export function takeValueSuggestions(flow: Flow, nodeId: string, items: FlowItems, envVars: Vars): string[] {
  return flowAvailableVars(flow, nodeId, items, envVars).names.map((n) => `{{${n}}}`);
}
