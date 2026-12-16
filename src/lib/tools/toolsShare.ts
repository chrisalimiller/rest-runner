import { locate, type Collection } from "../collections";
import type { Environment } from "../environments";
import { newId } from "../ids";
import { isCredentialHeader, redactRunForStorage } from "../redactStorage";
import { requestPlaceholders } from "../request";
import { findPlaceholders } from "../template";
import type { RequestDef, ResponseResult } from "../types";
import { isInputRef } from "./inputs";
import { isImageResponse } from "./responseValue";
import type { CallResult, CallState, EachResult, ListPick, LookupRecord, PageRun, Tool } from "./types";


export interface ToolNeed {
  /** The variable's name, as written in `{{name}}`. */
  name: string;
  /** The names of the calls whose request uses it. */
  usedBy: string[];
  /** The exporter keeps it secret: the importer is asked for it in a hidden field and it is stored in the keychain. */
  secret: boolean;
}

export interface ToolsNeeds {
  variables: ToolNeed[];
}

/** Pagination fills `{{__page_N}}` itself; it is not a variable anybody sets. */
const PAGE_VARIABLE = /^__page_\d+$/;

/**
 * Every `{{name}}` the requests of these tools use that nothing in the tool fills: not an input (or a part of a date range), not a
 * derived value, not a page variable, and not mapped to a call field or a fixed value. What is left comes from the environment.
 * Only names are listed. `secret` is true when any of the given environments keeps a variable of that name secret.
 */
export function toolsNeeds(tools: readonly Tool[], collections: Collection[], environments: readonly Environment[] = []): ToolsNeeds {
  const secretNames = new Set(environments.flatMap((e) => e.vars.filter((v) => v.secret && v.key.trim() !== "").map((v) => v.key.trim())));
  const found = new Map<string, string[]>();
  for (const tool of tools) {
    for (const call of tool.calls) {
      const located = locate(collections, call.requestId);
      const def: RequestDef | null = located?.kind === "request" ? located.node.request : located?.kind === "example" ? located.example.request : null;
      if (!def) continue;
      for (const name of requestPlaceholders(def)) {
        const m = call.mappings[name];
        const mapped = !!m && (m.input !== undefined || m.call !== undefined || (m.fixed !== undefined && m.fixed !== ""));
        if (mapped || PAGE_VARIABLE.test(name) || isInputRef(tool, name)) continue;
        const users = found.get(name) ?? [];
        const label = call.name || def.name || "(unnamed call)";
        if (!users.includes(label)) users.push(label);
        found.set(name, users);
      }
    }
  }
  return { variables: [...found].map(([name, usedBy]) => ({ name, usedBy, secret: secretNames.has(name) })) };
}

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.length > 0 && x.length <= max;

const MAX_NEEDS = 200;
const MAX_USERS = 50;

/** Reads the `needs` of a file: whatever is not the expected shape is dropped, never thrown on. */
export function cleanNeeds(raw: unknown): ToolNeed[] {
  const list = isObject(raw) && Array.isArray(raw.variables) ? raw.variables : [];
  const out: ToolNeed[] = [];
  for (const v of list.slice(0, MAX_NEEDS * 2)) {
    if (!isObject(v) || !isText(v.name, 200) || /[{}]/.test(v.name) || v.name.trim() === "") continue;
    const name = v.name.trim();
    if (out.some((o) => o.name === name)) continue;
    const usedBy = (Array.isArray(v.usedBy) ? v.usedBy : []).filter((u): u is string => isText(u, 200)).slice(0, MAX_USERS);
    out.push({ name, usedBy, secret: v.secret === true });
    if (out.length >= MAX_NEEDS) break;
  }
  return out;
}

/** The needs of one imported tool: those its calls use. A need with no callers listed belongs to every tool. */
export function needsOfTool(tool: Pick<Tool, "calls">, needs: readonly ToolNeed[]): ToolNeed[] {
  const names = new Set(tool.calls.map((c) => c.name));
  return needs.filter((n) => n.usedBy.length === 0 || n.usedBy.some((u) => names.has(u)));
}

/** A variable the environment has with a value (one that is switched off or empty does not count). */
export function isDefinedIn(env: Environment | undefined | null, name: string): boolean {
  return !!env && env.vars.some((v) => v.enabled && v.key.trim() === name && v.value !== "");
}


/** One call's saved answer is dropped when its bodies together are longer than this many characters. */
export const SAMPLE_CALL_CAP = 256 * 1024;

/** The last successful answer of each of a tool's calls, in the form of a saved lookup. */
export interface ToolSample {
  toolId: string;
  /** When the newest of these answers was received. */
  takenAt: string;
  /** What was typed in the lookup that gave `takenAt`'s answers. */
  inputs: Record<string, string>;
  /** In the order of the tool's calls. Only calls that have a successful answer are here. */
  results: CallResult[];
}

export interface OmittedSample {
  tool: string;
  call: string;
  reason: "image" | "too-large" | "credential";
}

const isSuccess = (status: number | undefined) => status !== undefined && status >= 200 && status < 300;
const succeeded = (r: Pick<EachResult, "state" | "status">) => r.state === "done" && isSuccess(r.status);

/** A call that has a good answer: it got a 2xx, or (a call that runs once per item) at least one of its items did. */
function hasGoodAnswer(r: CallResult): boolean {
  return r.each ? r.each.some(succeeded) : succeeded(r);
}

/** Set-Cookie and credentials in response headers are not for sharing. */
const privateHeader = (name: string) => isCredentialHeader(name) || /^set-cookie2?$/i.test(name.trim());

type Bodied = { response?: ResponseResult };

/** The response as text only (a body kept as bytes is dropped: images are left out of a sample, other bytes are text already). */
function plainResponse(res: ResponseResult): ResponseResult {
  const { bodyBase64: _bytes, addedHeaders: _added, ...rest } = res;
  return { ...rest, headers: res.headers.filter(([k]) => !privateHeader(k)) };
}

const CREDENTIAL_FIELDS = /^(?:(?:access|refresh|id|session|auth|bearer|client|csrf|xsrf)?token|authorization|proxyauthorization|cookie|setcookie|sessionid|password|passwd|clientsecret|secret|apikey|privatekey|credential|credentials|passphrase)$/i;

function hasCredentialFields(body: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return false;
  }
  const pending = [parsed];
  while (pending.length > 0) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      for (const entry of value) pending.push(entry);
    } else if (isObject(value)) {
      for (const [name, entry] of Object.entries(value)) {
        if (CREDENTIAL_FIELDS.test(name.replace(/[^a-z0-9]/gi, ""))) return true;
        pending.push(entry);
      }
    }
  }
  return false;
}

// A credential supplied by a tool input or response can be echoed by other calls in the lookup.
function hasRuntimeCredentials(tool: Tool, collections: Collection[]): boolean {
  return tool.calls.some((call) => {
    const found = locate(collections, call.requestId);
    const request = found?.kind === "request" ? found.node.request : found?.kind === "example" ? found.example.request : undefined;
    if (!request) return true;
    const auth = request.auth;
    const templates = request.headers.filter((header) => header.enabled && (privateHeader(header.key) || findPlaceholders(header.key).length > 0)).map((header) => header.value);
    if (auth?.type === "bearer") templates.push(auth.token);
    if (auth?.type === "basic") templates.push(auth.username, auth.password);
    if (auth?.type === "apikey") templates.push(auth.value);
    return templates.flatMap(findPlaceholders).some((name) => {
      const mapping = call.mappings[name];
      return mapping?.input !== undefined || mapping?.call !== undefined || mapping?.fixed !== undefined || isInputRef(tool, name);
    });
  });
}

function bodyChars(item: Bodied): number {
  return item.response?.body.length ?? 0;
}

/** Why this answer cannot go in a file, or null: it holds an image, or its bodies together are over the cap. */
function unfit(result: CallResult): OmittedSample["reason"] | null {
  const bodies: Bodied[] = result.each ? [result, ...result.each] : [result];
  if (bodies.some((item) => item.response && hasCredentialFields(item.response.body))) return "credential";
  if (bodies.some((b) => b.response && isImageResponse(b.response))) return "image";
  return bodies.reduce((n, b) => n + bodyChars(b), 0) > SAMPLE_CALL_CAP ? "too-large" : null;
}

/** The answer as it goes in a file: no request (it holds the exporter's addresses), no bytes, no cookies; only what a block reads. */
function forFile(result: CallResult): CallResult {
  const strip = <T extends Bodied>(item: T): T => (item.response ? { ...item, response: plainResponse(item.response) } : item);
  const { request: _request, ...rest } = strip(result);
  return { ...rest, ...(rest.each ? { each: rest.each.map((e) => { const { request: _r, ...more } = strip(e); return more; }) } : {}) };
}

/**
 * The sample of each tool: for every call, its newest answer that came back 2xx, from the tool's saved lookups (newest first by time).
 * An answer that is an image or too large is left out (and listed in `omitted`). Secrets are masked with the app's own redaction.
 * A tool with no usable answer gets no sample.
 */
export function buildSamples(tools: readonly Tool[], lookups: Record<string, readonly LookupRecord[]>, secrets: readonly string[], collections?: Collection[]): { samples: ToolSample[]; omitted: OmittedSample[] } {
  const samples: ToolSample[] = [];
  const omitted: OmittedSample[] = [];
  for (const tool of tools) {
    const records = [...(lookups[tool.id] ?? [])].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    const results: CallResult[] = [];
    let from: LookupRecord | null = null;
    const usesRuntimeCredentials = collections !== undefined && hasRuntimeCredentials(tool, collections);
    for (const call of tool.calls) {
      for (const record of records) {
        const found = record.results.find((r) => r.callId === call.id && hasGoodAnswer(r));
        if (!found) continue;
        const reason = usesRuntimeCredentials ? "credential" : unfit(found);
        if (reason) omitted.push({ tool: tool.name, call: call.name, reason });
        else {
          results.push(forFile(found));
          if (!from || record.startedAt > from.startedAt) from = record;
        }
        break;
      }
    }
    if (results.length === 0 || !from) continue;
    samples.push(redactRunForStorage({ toolId: tool.id, takenAt: from.startedAt, inputs: { ...from.inputs }, results }, secrets));
  }
  return { samples, omitted };
}


const CALL_STATES: readonly string[] = ["done", "skipped", "network-error", "stopped"] satisfies CallState[];
const MAX_HEADERS = 200;

function cleanResponse(raw: unknown): ResponseResult | null {
  if (!isObject(raw) || typeof raw.body !== "string" || raw.body.length > SAMPLE_CALL_CAP) return null;
  if (typeof raw.status !== "number" || !Number.isInteger(raw.status) || raw.status < 100 || raw.status > 599) return null;
  const headers = (Array.isArray(raw.headers) ? raw.headers : [])
    .filter((h): h is [string, string] => Array.isArray(h) && h.length === 2 && typeof h[0] === "string" && typeof h[1] === "string")
    .slice(0, MAX_HEADERS);
  const finite = (x: unknown, fallback: number) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : fallback);
  return { status: raw.status, statusText: typeof raw.statusText === "string" ? raw.statusText : "", headers, body: raw.body, sizeBytes: finite(raw.sizeBytes, raw.body.length), durationMs: finite(raw.durationMs, 0) };
}

const optText = (x: unknown): string | undefined => (typeof x === "string" ? x : undefined);
const optCount = (x: unknown): number | undefined => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : undefined);

function cleanEach(raw: unknown): EachResult[] {
  const out: EachResult[] = [];
  for (const e of Array.isArray(raw) ? raw : []) {
    const index = isObject(e) ? optCount(e.index) : undefined;
    if (!isObject(e) || index === undefined || typeof e.state !== "string" || !CALL_STATES.includes(e.state)) continue;
    const response = cleanResponse(e.response) ?? undefined;
    if (e.state === "done" && !response) continue;
    out.push({
      index,
      state: e.state as CallState,
      ...(optText(e.key) !== undefined ? { key: optText(e.key) } : {}),
      ...(optText(e.message) !== undefined ? { message: optText(e.message) } : {}),
      ...(optText(e.error) !== undefined ? { error: optText(e.error) } : {}),
      ...(response ? { response, status: response.status } : {}),
    });
  }
  return out;
}

function cleanPicks(raw: unknown): Record<string, ListPick> | undefined {
  if (!isObject(raw)) return undefined;
  const out: Record<string, ListPick> = {};
  for (const [id, p] of Object.entries(raw)) {
    const index = isObject(p) ? optCount(p.index) : undefined;
    if (isObject(p) && index !== undefined) out[id] = { index, ...(optText(p.key) !== undefined ? { key: optText(p.key) } : {}) };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function cleanPageRun(raw: unknown): PageRun | undefined {
  const pages = isObject(raw) ? optCount(raw.pages) : undefined;
  return isObject(raw) && pages !== undefined ? { pages, ...(optText(raw.stoppedReason) !== undefined ? { stoppedReason: optText(raw.stoppedReason) } : {}) } : undefined;
}

/** One saved answer of a call of `tool`: a finished answer with a response (or per-item answers), nothing else the file may claim. */
function cleanSampleResult(raw: unknown, tool: Pick<Tool, "calls">): CallResult | null {
  if (!isObject(raw) || typeof raw.callId !== "string") return null;
  const call = tool.calls.find((c) => c.id === raw.callId);
  if (!call) return null;
  const each = raw.each === undefined ? undefined : cleanEach(raw.each);
  const response = cleanResponse(raw.response) ?? undefined;
  if (each ? !each.some(succeeded) : !response) return null;
  if (each && each.reduce((n, e) => n + bodyChars(e), 0) > SAMPLE_CALL_CAP) return null;
  const picked = isObject(raw.picked) ? optCount(raw.picked.index) : undefined;
  const picks = cleanPicks(raw.picks);
  const pageRun = cleanPageRun(raw.pageRun);
  const graphqlErrors = Array.isArray(raw.graphqlErrors) ? raw.graphqlErrors.filter((g): g is string => typeof g === "string") : [];
  return {
    callId: call.id,
    name: call.name,
    state: "done",
    ...(each ? { each, eachTotal: Math.max(optCount(raw.eachTotal) ?? 0, each.length) } : { status: response!.status, response }),
    ...(graphqlErrors.length > 0 ? { graphqlErrors } : {}),
    ...(optText(raw.sentAt) !== undefined ? { sentAt: optText(raw.sentAt) } : {}),
    ...(pageRun ? { pageRun } : {}),
    ...(optCount(raw.rowCount) !== undefined ? { rowCount: optCount(raw.rowCount) } : {}),
    ...(picked !== undefined ? { picked: { index: picked } } : {}),
    ...(picks ? { picks } : {}),
  };
}

/** Reads the `samples` of a file for the tools it brought: junk is dropped, one sample per tool, each call at most once. */
export function cleanSamples(raw: unknown, tools: readonly Pick<Tool, "id" | "calls">[]): ToolSample[] {
  const out: ToolSample[] = [];
  for (const s of Array.isArray(raw) ? raw : []) {
    if (!isObject(s) || typeof s.toolId !== "string") continue;
    const tool = tools.find((t) => t.id === s.toolId);
    if (!tool || out.some((o) => o.toolId === tool.id)) continue;
    const seen = new Set<string>();
    const results: CallResult[] = [];
    for (const r of Array.isArray(s.results) ? s.results : []) {
      const clean = cleanSampleResult(r, tool);
      if (!clean || seen.has(clean.callId)) continue;
      seen.add(clean.callId);
      results.push(clean);
    }
    if (results.length === 0) continue;
    const inputs: Record<string, string> = {};
    if (isObject(s.inputs)) for (const [k, v] of Object.entries(s.inputs)) if (typeof v === "string") inputs[k] = v;
    const takenAt = typeof s.takenAt === "string" && !Number.isNaN(Date.parse(s.takenAt)) ? s.takenAt : new Date().toISOString();
    out.push({ toolId: tool.id, takenAt, inputs, results });
  }
  return out;
}

/** An imported sample as the saved lookup it is shown as. `toolId` and `toolName` are the imported tool's, which may differ from the file's. */
export function sampleLookup(sample: ToolSample, toolId: string, toolName: string): LookupRecord {
  return { id: newId(), toolId, toolName, startedAt: sample.takenAt, inputs: { ...sample.inputs }, results: structuredClone(sample.results), stopped: false, sample: true };
}

/** "baseUrl, apiToken (secret)": what the Import dialog says a tool needs. */
export function describeNeeds(needs: readonly ToolNeed[]): string {
  return needs.map((n) => (n.secret ? `${n.name} (secret)` : n.name)).join(", ");
}
