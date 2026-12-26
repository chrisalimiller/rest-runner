import type { Collection, TreeNode } from "../collections";
import { newRequest } from "../defaults";
import { isPlainObject } from "../storage";
import { isHttpMethod, type RequestDef } from "../types";
import { BODY_FIELDS, differingParts, partsOf } from "./requestSame";
import type { CaseRequest, RequestOverrides, SavedCase, SavedSuite, TestCase, TestSuite } from "./types";

/**
 * A stored case links to its saved request and holds only the parts it changes, or it holds a request of its own.
 * Everything that sends, shows or reports a case works with the whole request, from `resolveCase`.
 */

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
    // Cleared first: a field that is missing from the override must not come from the saved request.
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

/** The link that sends exactly `request`, or `request` itself when no link does. Checked in the form that is read back from storage. */
function linkOrOwn(request: RequestDef, requestId: string, source: RequestDef, overrides: RequestOverrides): CaseRequest {
  const stored = JSON.parse(JSON.stringify(overrides)) as RequestOverrides;
  return differingParts(applyOverrides(source, stored, request.id), request).length === 0 ? { kind: "linked", requestId, overrides: stored } : { kind: "own", request };
}

/** Links a whole request to the saved one it came from. What differs is kept as overrides. */
export function linkRequest(request: RequestDef, sourceId: string | undefined, find: FindRequest): CaseRequest {
  const source = typeof sourceId === "string" ? find(sourceId) : null;
  if (!source) return { kind: "own", request };
  const parts = partsOf(request);
  return linkOrOwn(request, sourceId!, source, Object.fromEntries(differingParts(request, source).map((p) => [p, parts[p]])));
}

/** A case with its whole request, as stored before 0.4 or new in the editor, in the form that is stored now. It sends the same. */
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

/**
 * What to store after an edit of a case that was shown whole. Only the parts that were edited change: one that is now as in the
 * saved request follows it again.
 */
export function editCase(saved: SavedCase, next: TestCase, find: FindRequest): SavedCase {
  const { request, sourceRequestId: _source, blocked: _blocked, ...rest } = next;
  void _source;
  void _blocked;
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

/** `editCase` for every case of a suite. Cases that are new in `next` are linked to the request they were made from. */
export function editSuite(saved: SavedSuite, next: TestSuite, find: FindRequest): SavedSuite {
  const by = new Map(saved.cases.map((c) => [c.id, c]));
  return { ...next, cases: next.cases.map((c) => (by.has(c.id) ? editCase(by.get(c.id)!, c, find) : migrateCase(c, find))) };
}

/** A stored or imported `CaseRequest`, or null when it cannot be used. One broken part is not dropped alone: the case would then send another request. */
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
