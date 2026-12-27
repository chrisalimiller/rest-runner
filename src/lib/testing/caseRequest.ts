import type { Collection, TreeNode } from "../collections";
import { newRequest } from "../defaults";
import { isPlainObject } from "../storage";
import { isHttpMethod, type RequestDef } from "../types";
import { newId } from "../ids";
import { BODY_FIELDS, differingParts, partsOf, REQUEST_PARTS, type RequestPart } from "./requestSame";
import type { CaseRequest, RequestOverrides, SavedCase, SavedSuite, TestCase, TestSuite } from "./types";

export type FindRequest = (id: string) => RequestDef | null;

/** Saved requests and examples by id. An example is named after its request too, as in the pickers. */
export function requestFinder(collections: readonly Collection[]): FindRequest {
  const byId = new Map<string, RequestDef>();
  const add = (id: string, request: RequestDef) => void (byId.has(id) || byId.set(id, request));
  const walk = (items: TreeNode[]) => {
    for (const item of items) {
      if (item.kind === "folder") {
        walk(item.items);
        continue;
      }
      add(item.id, item.request);
      for (const ex of item.examples) add(ex.id, { ...ex.request, name: `${item.request.name} – ${ex.name}` });
    }
  };
  for (const c of collections) walk(c.items);
  return (id) => byId.get(id) ?? null;
}

export function applyOverrides(source: RequestDef, o: RequestOverrides, id: string): RequestDef {
  const { method, url, params, headers, auth, body, scripts, noCertificate } = o;
  const out: RequestDef = { ...source, id };
  if (method !== undefined) out.method = method;
  if (url !== undefined) out.url = url;
  if (params) out.params = params;
  if (headers) out.headers = headers;
  if (auth) out.auth = auth;
  if (body) {
    // Omitted fields in a body override must stay omitted.
    for (const k of BODY_FIELDS) delete (out as Partial<RequestDef>)[k];
    Object.assign(out, body);
  }
  if (scripts) {
    out.preScript = scripts.pre;
    out.postScript = scripts.post;
  }
  if (noCertificate !== undefined) out.noCertificate = noCertificate;
  return out;
}

function linkOrOwn(request: RequestDef, requestId: string, source: RequestDef, overrides: RequestOverrides): CaseRequest {
  // Check overrides after a JSON round trip, as they will be read from storage.
  const stored = JSON.parse(JSON.stringify(overrides)) as RequestOverrides;
  return differingParts(applyOverrides(source, stored, request.id), request).length === 0 ? { kind: "linked", requestId, overrides: stored } : { kind: "own", request };
}

export function linkRequest(request: RequestDef, sourceId: string | undefined, find: FindRequest): CaseRequest {
  if (typeof sourceId !== "string") return { kind: "own", request };
  const source = find(sourceId);
  if (!source) return { kind: "own", request };
  const parts = partsOf(request);
  return linkOrOwn(request, sourceId, source, Object.fromEntries(differingParts(request, source).map((p) => [p, parts[p]])));
}

export function migrateCase(old: TestCase, find: FindRequest): SavedCase {
  const { request, sourceRequestId, blocked, ...rest } = old;
  // A copy of a case that cannot be sent must not start to send an empty request.
  if (blocked && sourceRequestId) return { ...rest, request: { kind: "linked", requestId: sourceRequestId, overrides: {} } };
  return { ...rest, request: linkRequest(request, sourceRequestId, find) };
}

export const REQUEST_MISSING = "Its request is missing";

export function resolveCase(c: SavedCase, find: FindRequest): TestCase {
  const { request: r, ...rest } = c;
  if (r.kind === "own") return { ...rest, request: r.request };
  const source = find(r.requestId);
  if (source) return { ...rest, request: applyOverrides(source, r.overrides, c.id), sourceRequestId: r.requestId };
  // Left out, a setup case would be skipped and the cases after it sent.
  return { ...rest, request: applyOverrides({ ...newRequest(), name: c.name }, r.overrides, c.id), sourceRequestId: r.requestId, blocked: REQUEST_MISSING };
}

export const resolveSuite = (suite: SavedSuite, find: FindRequest): TestSuite => ({ ...suite, cases: suite.cases.map((c) => resolveCase(c, find)) });

export function resolveSuites(suites: SavedSuite[], collections: readonly Collection[]): TestSuite[] {
  const find = requestFinder(collections);
  return suites.map((s) => resolveSuite(s, find));
}

// Editing a part back to the saved value clears its override.
export function editCase(saved: SavedCase, next: TestCase, find: FindRequest): SavedCase {
  const { request, sourceRequestId: _source, blocked: _blocked, ...rest } = next;
  const was = saved.request;
  const edited = differingParts(request, resolveCase(saved, find).request, true);
  if (was.kind === "own") return { ...rest, request: { kind: "own", request } };
  if (edited.length === 0) return { ...rest, request: was };
  const source = find(was.requestId);
  if (!source) return { ...rest, request: { kind: "own", request } };
  const parts = partsOf(request);
  const differs = new Set(differingParts(request, source));
  const overrides: RequestOverrides = { ...was.overrides };
  for (const p of edited) {
    if (differs.has(p)) Object.assign(overrides, { [p]: parts[p] });
    else delete overrides[p];
  }
  return { ...rest, request: linkOrOwn(request, was.requestId, source, overrides) };
}

export function editSuite(saved: SavedSuite, next: TestSuite, find: FindRequest): SavedSuite {
  const by = new Map(saved.cases.map((c) => [c.id, c]));
  return { ...next, cases: next.cases.map((c) => (by.has(c.id) ? editCase(by.get(c.id)!, c, find) : migrateCase(c, find))) };
}

export const PART_NAMES: Record<RequestPart, string> = { method: "method", url: "URL", params: "params", headers: "headers", body: "body", auth: "auth", scripts: "scripts", noCertificate: "client certificate" };

/** The parts that a linked case holds itself, instead of following its saved request. */
export const overriddenParts = ({ request: r }: SavedCase): RequestPart[] => (r.kind === "linked" ? REQUEST_PARTS.filter((p) => r.overrides[p] !== undefined) : []);

export interface TakenParts {
  requestId: string;
  overrides: RequestOverrides;
  /** The saved request at that moment. */
  source?: RequestDef;
}

/** The case follows its saved request in these parts again. `taken` is for `restoreParts`. */
export function resetParts(c: SavedCase, parts: readonly RequestPart[], source?: RequestDef): { testCase: SavedCase; taken: TakenParts | null } {
  const r = c.request;
  if (r.kind !== "linked") return { testCase: c, taken: null };
  const [overrides, out]: RequestOverrides[] = [{ ...r.overrides }, {}];
  for (const p of parts) {
    if (overrides[p] === undefined) continue;
    Object.assign(out, { [p]: overrides[p] });
    delete overrides[p];
  }
  return { testCase: { ...c, request: { ...r, overrides } }, taken: { requestId: r.requestId, overrides: out, source } };
}

/** Undo of `resetParts`. A part that was changed again since keeps that change. */
export function restoreParts(c: SavedCase, { requestId, overrides, source }: TakenParts): SavedCase {
  const r = c.request;
  // The saved request was deleted since, so the case has a copy of it. A part that differs from what the reset gave was changed since.
  if (r.kind === "own") {
    const newer = new Set(source ? differingParts(r.request, source) : []);
    const back = Object.fromEntries(Object.entries(overrides).filter(([p]) => !newer.has(p as RequestPart)));
    return { ...c, request: { kind: "own", request: applyOverrides(r.request, back, r.request.id) } };
  }
  return r.requestId === requestId ? { ...c, request: { ...r, overrides: { ...overrides, ...r.overrides } } } : c;
}

/** For a case whose request is missing: it follows this one, and keeps its own parts. */
export const linkCaseTo = (c: SavedCase, requestId: string): SavedCase => (c.request.kind === "linked" ? { ...c, request: { ...c.request, requestId } } : c);

/** A copy with fresh ids, for "Duplicate". */
export function duplicateCase(c: SavedCase): SavedCase {
  const copy = structuredClone(c);
  const request: CaseRequest = copy.request.kind === "own" ? { kind: "own", request: { ...copy.request.request, id: newId() } } : copy.request;
  return { ...copy, id: newId(), name: `${c.name} copy`, request, assertions: copy.assertions.map((a) => ({ ...a, id: newId() })) };
}

// Dropping one invalid override could make the case send a different request.
export function cleanCaseRequest(x: unknown): CaseRequest | null {
  if (!isPlainObject(x)) return null;
  if (x.kind === "own") {
    const r = x.request as Partial<RequestDef> | null;
    return r && typeof r === "object" && typeof r.url === "string" && (r.method === undefined || isHttpMethod(r.method)) ? { kind: "own", request: { ...newRequest(), ...r } } : null;
  }
  if (x.kind !== "linked" || typeof x.requestId !== "string") return null;
  const o = x.overrides ?? {};
  if (!isPlainObject(o)) return null;
  const valid: Record<keyof RequestOverrides, (v: unknown) => boolean> = {
    method: isHttpMethod,
    url: (v) => typeof v === "string",
    params: Array.isArray,
    headers: Array.isArray,
    body: isPlainObject,
    auth: isPlainObject,
    scripts: (v) => isPlainObject(v) && typeof v.pre === "string" && typeof v.post === "string",
    noCertificate: (v) => typeof v === "boolean",
  };
  const ok = (Object.keys(valid) as (keyof RequestOverrides)[]).every((k) => o[k] === undefined || valid[k](o[k]));
  return ok ? { kind: "linked", requestId: x.requestId, overrides: o as RequestOverrides } : null;
}
