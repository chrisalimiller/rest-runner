import { newRequest } from "../defaults";
import { locate, type Collection } from "../collections";
import { isHttpMethod, type AuthConfig, type HttpMethod, type KeyValue, type RequestDef } from "../types";
import { cleanSuites } from "./suites";
import type { TestCase, TestSuite } from "./types";

/**
 * PROTOTYPE for the beta plan, sections 1.2 and 2: a case links to its saved request and stores what differs.
 * Nothing in the app uses this yet.
 */

export type RequestBodyPart = Pick<RequestDef, "bodyMode" | "body" | "formBody" | "graphqlVariables" | "graphqlOperationName" | "graphqlErrorsFail">;

/** A missing part follows the saved request. A present part replaces it whole. */
export interface RequestOverrides {
  method?: HttpMethod;
  url?: string;
  params?: KeyValue[];
  headers?: KeyValue[];
  body?: RequestBodyPart;
  auth?: AuthConfig;
  scripts?: { pre: string; post: string };
  noCertificate?: boolean;
}

export type CaseRequest = { kind: "linked"; requestId: string; overrides: RequestOverrides } | { kind: "own"; request: RequestDef };
export type SavedCase = Omit<TestCase, "request" | "sourceRequestId"> & { request: CaseRequest };
export type SavedSuite = Omit<TestSuite, "cases"> & { cases: SavedCase[] };
export type ResolvedCase = { ok: true; testCase: TestCase } | { ok: false; case: SavedCase; reason: "request-missing" };

export type FindRequest = (id: string) => RequestDef | null;

/** A request or an example by id. A collection or folder with that id is not a request. */
export function requestFinder(collections: Collection[]): FindRequest {
  return (id) => {
    const at = locate(collections, id);
    return at?.kind === "request" ? at.node.request : at?.kind === "example" ? at.example.request : null;
  };
}

const BODY_KEYS = ["bodyMode", "body", "formBody", "graphqlVariables", "graphqlOperationName", "graphqlErrorsFail"] as const;

function bodyPart(r: RequestDef): RequestBodyPart {
  const out: Record<string, unknown> = {};
  for (const k of BODY_KEYS) if (r[k] !== undefined) out[k] = structuredClone(r[k]);
  return out as unknown as RequestBodyPart;
}

/** Every part, as an override would store it. */
function partsOf(r: RequestDef): Required<RequestOverrides> {
  return {
    method: r.method,
    url: r.url,
    params: structuredClone(r.params),
    headers: structuredClone(r.headers),
    body: bodyPart(r),
    auth: structuredClone(r.auth),
    scripts: { pre: r.preScript ?? "", post: r.postScript ?? "" },
    noCertificate: r.noCertificate ?? false,
  };
}

export const REQUEST_PARTS = ["method", "url", "params", "headers", "body", "auth", "scripts", "noCertificate"] as const;
export type RequestPart = (typeof REQUEST_PARTS)[number];

/** Key order and row ids do not count; everything else does, disabled rows and unused body fields included. */
function comparable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => comparable(x && typeof x === "object" && "key" in x ? { ...x, id: undefined } : x));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, comparable(x)]));
  return v;
}

/** The parts in which two requests differ. `skip` exists only so that a test can prove it notices a forgotten part. */
export function differingParts(a: RequestDef, b: RequestDef, skip?: RequestPart): RequestPart[] {
  const x = partsOf(a);
  const y = partsOf(b);
  return REQUEST_PARTS.filter((p) => p !== skip && JSON.stringify(comparable(x[p])) !== JSON.stringify(comparable(y[p])));
}

export function applyOverrides(source: RequestDef, o: RequestOverrides, id: string): RequestDef {
  const out: RequestDef = { ...structuredClone(source), id };
  if (o.method !== undefined) out.method = o.method;
  if (o.url !== undefined) out.url = o.url;
  if (o.params) out.params = structuredClone(o.params);
  if (o.headers) out.headers = structuredClone(o.headers);
  if (o.auth) out.auth = structuredClone(o.auth);
  if (o.body) {
    // Replaced whole. A spread would let the saved request's graphqlVariables through where the case has none,
    // and only after a reload, because JSON drops the undefined field.
    for (const k of BODY_KEYS) delete (out as Partial<RequestDef>)[k];
    Object.assign(out, structuredClone(o.body));
  }
  if (o.scripts) {
    out.preScript = o.scripts.pre;
    out.postScript = o.scripts.post;
  }
  if (o.noCertificate !== undefined) out.noCertificate = o.noCertificate;
  return out;
}

/** The link (or own request) that sends exactly `request`. */
export function linkRequest(request: RequestDef, sourceId: string | undefined, find: FindRequest, skip?: RequestPart): CaseRequest {
  const own: CaseRequest = { kind: "own", request: structuredClone(request) };
  const source = typeof sourceId === "string" ? find(sourceId) : null;
  if (!source) return own;
  const parts = partsOf(request);
  const overrides = Object.fromEntries(differingParts(request, source, skip).map((p) => [p, parts[p]])) as RequestOverrides;
  // Checked in the form it will have after a reload.
  const linked: CaseRequest = { kind: "linked", requestId: sourceId as string, overrides: JSON.parse(JSON.stringify(overrides)) as RequestOverrides };
  return differingParts(applyOverrides(source, linked.overrides, request.id), request, skip).length === 0 ? linked : own;
}

export function migrateCase(old: TestCase, find: FindRequest, skip?: RequestPart): SavedCase {
  const { request, sourceRequestId, ...rest } = old;
  return { ...rest, request: linkRequest(request, sourceRequestId, find, skip) };
}

export function resolveCase(c: SavedCase, find: FindRequest): ResolvedCase {
  const { request: r, ...rest } = c;
  if (r.kind === "own") return { ok: true, testCase: { ...rest, request: structuredClone(r.request) } };
  const source = find(r.requestId);
  if (!source) return { ok: false, case: c, reason: "request-missing" };
  return { ok: true, testCase: { ...rest, request: applyOverrides(source, r.overrides, c.id), sourceRequestId: r.requestId } };
}

export const REQUEST_MISSING = "Its request is missing";

/**
 * Today's TestSuite, for the unchanged runner. A case whose request is missing must keep its place, or a setup case
 * that cannot run would be skipped and the cases after it sent. A pre-script that throws is the one thing today's
 * runner already treats as "failed, and nothing was sent".
 */
export function resolveSuite(suite: SavedSuite, find: FindRequest): TestSuite {
  return {
    ...suite,
    cases: suite.cases.map((c) => {
      const r = resolveCase(c, find);
      if (r.ok) return r.testCase;
      const { retry: _retry, ...rest } = c;
      void _retry;
      return { ...rest, request: { ...newRequest(), id: c.id, name: c.name }, preScript: `throw new Error(${JSON.stringify(REQUEST_MISSING)})`, postScript: "" };
    }),
  };
}

export function cleanCaseRequest(x: unknown): CaseRequest | null {
  const r = x as CaseRequest | null;
  if (!r || typeof r !== "object") return null;
  if (r.kind === "own") return r.request && typeof r.request.url === "string" && (r.request.method === undefined || isHttpMethod(r.request.method)) ? { kind: "own", request: { ...newRequest(), ...r.request } } : null;
  if (r.kind !== "linked" || typeof r.requestId !== "string") return null;
  const o = (r.overrides ?? {}) as RequestOverrides;
  // A broken override is not dropped alone: the case would then silently send the saved request's part.
  const bad =
    (o.method !== undefined && !isHttpMethod(o.method)) ||
    (o.url !== undefined && typeof o.url !== "string") ||
    [o.params, o.headers].some((rows) => rows !== undefined && !Array.isArray(rows)) ||
    [o.body, o.auth, o.scripts].some((p) => p !== undefined && (!p || typeof p !== "object")) ||
    (o.noCertificate !== undefined && typeof o.noCertificate !== "boolean");
  return bad ? null : { kind: "linked", requestId: r.requestId, overrides: o };
}

/** Reads stored suites of either shape. Cases of the old shape are migrated against `find`. */
export function cleanSavedSuites(input: unknown, find: FindRequest, skip?: RequestPart): SavedSuite[] {
  if (!Array.isArray(input)) return [];
  const linked = new Map<unknown, CaseRequest>();
  const asOld = input.map((s) =>
    s && typeof s === "object" && Array.isArray(s.cases)
      ? {
          ...s,
          cases: s.cases.flatMap((c: { request?: { kind?: unknown } } | null) => {
            if (!c || !(c.request && typeof c.request === "object" && "kind" in c.request)) return [c];
            const request = cleanCaseRequest(c.request);
            if (!request) return [];
            const stand = { ...c, request: { ...newRequest(), id: `stand-in-${linked.size}` } };
            linked.set(stand.request.id, request);
            return [stand];
          }),
        }
      : s,
  );
  return cleanSuites(asOld).map((s) => ({
    ...s,
    cases: s.cases.map((c) => {
      const already = linked.get(c.request.id);
      if (!already) return migrateCase(c, find, skip);
      const { request: _request, sourceRequestId: _source, ...rest } = c;
      void _request;
      void _source;
      return { ...rest, request: already };
    }),
  }));
}
