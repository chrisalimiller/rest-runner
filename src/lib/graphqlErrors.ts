import type { PreparedRequest, ResponseResult } from "./types";

/** One entry of a GraphQL response's `errors` array. */
export interface GraphqlError {
  message: string;
  /** The field path, joined with dots, e.g. "user.orders.0.total". */
  path?: string;
  /** `extensions.code`, when the server sent one. */
  code?: string;
}

export interface GraphqlErrorsFound {
  errors: GraphqlError[];
  /** The response also carried non-null `data`, so some of the query worked. */
  partialData: boolean;
}

function textOf(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return undefined;
}

/**
 * Reads a response body for a non-empty `errors` array, the way GraphQL servers report failures with a 200 status.
 * Returns null when the body is not JSON, has no `errors`, or the array is empty.
 */
export function findGraphqlErrors(body: string): GraphqlErrorsFound | null {
  if (!body.includes('"errors"')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const root = parsed as Record<string, unknown>;
  if (!Array.isArray(root.errors) || root.errors.length === 0) return null;
  const errors: GraphqlError[] = root.errors.map((e) => {
    if (!e || typeof e !== "object") return { message: textOf(e) ?? "Unknown error" };
    const o = e as Record<string, unknown>;
    const out: GraphqlError = { message: textOf(o.message) ?? "Unknown error" };
    if (Array.isArray(o.path) && o.path.length) out.path = o.path.map((p) => String(p)).join(".");
    const ext = o.extensions;
    const code = ext && typeof ext === "object" ? textOf((ext as Record<string, unknown>).code) : undefined;
    if (code) out.code = code;
    return out;
  });
  return { errors, partialData: root.data !== null && root.data !== undefined };
}

/** The GraphQL errors of a response, when the request is a GraphQL one. Null for other requests, and when the response has none. */
export function graphqlErrorsOf(request: Pick<PreparedRequest, "graphql">, response: Pick<ResponseResult, "body">): GraphqlErrorsFound | null {
  return request.graphql ? findGraphqlErrors(response.body) : null;
}

/** The errors that should fail the call: present, and the request does not accept them. */
export function failingGraphqlErrors(request: Pick<PreparedRequest, "graphql">, response: Pick<ResponseResult, "body">): GraphqlErrorsFound | null {
  if (!request.graphql?.errorsFail) return null;
  return graphqlErrorsOf(request, response);
}

export function describeGraphqlError(e: GraphqlError): string {
  const where = e.path ? ` (at ${e.path})` : "";
  const code = e.code ? ` [${e.code}]` : "";
  return `${e.message}${where}${code}`;
}

/** A short sentence for notes and failure reasons: the first message or two, and how many more. */
export function summarizeGraphqlErrors(found: GraphqlErrorsFound, maxShown = 2): string {
  const shown = found.errors.slice(0, maxShown).map(describeGraphqlError).join("; ");
  const more = found.errors.length - maxShown;
  return more > 0 ? `${shown}; and ${more} more` : shown;
}

/** The GraphQL error messages of a call, for a one-line display. Empty for non-GraphQL calls. */
export function graphqlErrorMessages(found: GraphqlErrorsFound | null): string[] {
  return found ? found.errors.map(describeGraphqlError) : [];
}

/** "query getUser" or "mutation" for a sent GraphQL request, read from its JSON body. Null when it is not a GraphQL request or the body cannot be read. */
export function graphqlOperationLabel(request: Pick<PreparedRequest, "graphql" | "body">): string | null {
  if (!request.graphql || !request.body) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(request.body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const o = parsed as Record<string, unknown>;
  const query = typeof o.query === "string" ? o.query : "";
  const wanted = typeof o.operationName === "string" ? o.operationName : "";
  const clean = query.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|#[^\n]*/g, " ");
  const ops = [...clean.matchAll(/(?:^|[}\s])(query|mutation|subscription)\b\s*([A-Za-z_]\w*)?/g)].map((m) => ({ type: m[1], name: m[2] ?? "" }));
  const op = (wanted ? ops.find((x) => x.name === wanted) : undefined) ?? ops[0];
  if (!op) return /^\s*\{/.test(clean) ? "query" : null;
  return op.name ? `${op.type} ${op.name}` : op.type;
}

/** CSS for graphqlErrorsHtml, for the style block of an HTML report. */
export const GRAPHQL_REPORT_CSS =
  ".gql-errors { margin: 8px 0; padding: 8px 12px; border: 1px solid var(--bad); border-radius: 6px; } .gql-errors.accepted { border-color: var(--border); } .gql-errors p { margin: 0; } .gql-errors ul { margin: 4px 0 0; padding-left: 18px; font-family: ui-monospace, monospace; font-size: 12px; overflow-wrap: anywhere; }";

/** The errors strip above a response body in an HTML report. Empty for non-GraphQL requests and responses without errors. `esc` escapes text for HTML. */
export function graphqlErrorsHtml(request: Pick<PreparedRequest, "graphql">, body: string, esc: (s: string) => string): string {
  const found = graphqlErrorsOf(request, { body });
  if (!found || !request.graphql) return "";
  const n = found.errors.length;
  const verdict = `${request.graphql.errorsFail ? "counted as a failure" : "accepted for this request"}${found.partialData ? " · partial data was returned too" : ""}`;
  return `<div class="gql-errors ${request.graphql.errorsFail ? "fails" : "accepted"}"><p><strong>${n} GraphQL ${n === 1 ? "error" : "errors"}</strong> <span class="muted">· ${esc(verdict)}</span></p><ul>${found.errors.map((e) => `<li>${esc(describeGraphqlError(e))}</li>`).join("")}</ul></div>`;
}
