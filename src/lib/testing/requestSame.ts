import type { RequestDef } from "../types";
import type { RequestBodyPart, RequestOverrides } from "./types";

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

// The editor leaves these behind once the field was used.
const isDefault = (key: string, x: unknown): boolean => (key === "graphqlVariables" && x === "") || (key === "graphqlOperationName" && x === "") || (key === "graphqlErrorsFail" && x === true);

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

export const samePart = (a: unknown, b: unknown, exact = false) => a === b || JSON.stringify(normal(a, exact)) === JSON.stringify(normal(b, exact));

// Rows that are off count: they are the user's. Blank rows and default body fields, which the editor adds, are never sent and no script sees them. They count only when `exact`.
export function differingParts(a: RequestDef, b: RequestDef, exact = false): RequestPart[] {
  const x = partsOf(a);
  const y = partsOf(b);
  return REQUEST_PARTS.filter((p) => !samePart(x[p], y[p], exact));
}

export function sameRequest(copy: RequestDef, saved: RequestDef): boolean {
  return copy.name === saved.name && differingParts(copy, saved).length === 0;
}
