import type { RequestDef } from "../types";
import type { RequestBodyPart, RequestOverrides } from "./types";

/** The parts of a request that a case can replace, each one whole. */
export type RequestPart = keyof RequestOverrides;
export const REQUEST_PARTS: RequestPart[] = ["method", "url", "params", "headers", "body", "auth", "scripts", "noCertificate"];

export const BODY_FIELDS: (keyof RequestBodyPart)[] = ["bodyMode", "body", "formBody", "graphqlVariables", "graphqlOperationName", "graphqlErrorsFail"];

/** Every part, as an override stores it. Fields that older saved requests lack count as their empty value. */
export function partsOf(r: RequestDef): Required<RequestOverrides> {
  return {
    method: r.method,
    url: r.url,
    params: r.params,
    headers: r.headers,
    body: Object.fromEntries(BODY_FIELDS.filter((k) => r[k] !== undefined).map((k) => [k, r[k]])) as unknown as RequestBodyPart,
    auth: r.auth,
    scripts: { pre: r.preScript ?? "", post: r.postScript ?? "" },
    noCertificate: r.noCertificate ?? false,
  };
}

const isBlankRow = (x: unknown): boolean => !!x && typeof x === "object" && (x as { key?: unknown }).key === "" && (x as { value?: unknown }).value === "";

/** Body fields that say the same when they are missing. The editor leaves them behind once they were used. */
const isDefault = (key: string, x: unknown): boolean => (key === "graphqlVariables" && x === "") || (key === "graphqlOperationName" && x === "") || (key === "graphqlErrorsFail" && x === true);

/** The value with object keys sorted, and without `undefined` fields and the ids of rows. Not `exact`: also without blank rows and body fields at their default. */
function normal(v: unknown, exact: boolean): unknown {
  if (Array.isArray(v)) return v.filter((x) => exact || !isBlankRow(x)).map((x) => normal(x && typeof x === "object" && "key" in x ? { ...x, id: undefined } : x, exact));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) {
      const x = (v as Record<string, unknown>)[k];
      if (x !== undefined && (exact || !isDefault(k, x))) out[k] = normal(x, exact);
    }
    return out;
  }
  return v;
}

/**
 * The parts in which two requests differ, rows that are off and unused body fields included: scripts can see some of them.
 * The blank rows that the editor adds count only when `exact`.
 */
export function differingParts(a: RequestDef, b: RequestDef, exact = false): RequestPart[] {
  const x = partsOf(a);
  const y = partsOf(b);
  return REQUEST_PARTS.filter((p) => x[p] !== y[p] && JSON.stringify(normal(x[p], exact)) !== JSON.stringify(normal(y[p], exact)));
}

/** True when a case sends its saved request as it is, under the same name. */
export function sameRequest(copy: RequestDef, saved: RequestDef): boolean {
  return copy.name === saved.name && differingParts(copy, saved).length === 0;
}
