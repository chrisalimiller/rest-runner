import { stripJsonComments } from "./jsonFormat";
import type { Vars } from "./template";
import type { RequestDef } from "./types";

export function isGraphqlRequest(def: Pick<RequestDef, "bodyMode">): boolean {
  return def.bodyMode === "graphql";
}

/** True when any object inside `value` (a collection, suite, flow or tool list, however nested) is a GraphQL request. */
export function containsGraphql(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(containsGraphql);
  const o = value as Record<string, unknown>;
  if (o.bodyMode === "graphql") return true;
  return Object.values(o).some(containsGraphql);
}

export type GraphqlPiece = { text: string; kind: "code" | "string" | "block" | "comment" };

/** Splits GraphQL text into code, "strings", """block strings""" and # comments, so each can be treated by its own rules. */
export function splitGraphql(input: string): GraphqlPiece[] {
  const out: GraphqlPiece[] = [];
  let i = 0;
  let codeStart = 0;
  const flushCode = (end: number) => {
    if (end > codeStart) out.push({ text: input.slice(codeStart, end), kind: "code" });
  };
  while (i < input.length) {
    const ch = input[i];
    if (ch === "#") {
      flushCode(i);
      let end = i;
      while (end < input.length && input[end] !== "\n" && input[end] !== "\r") end += 1;
      out.push({ text: input.slice(i, end), kind: "comment" });
      i = codeStart = end;
    } else if (ch === '"') {
      flushCode(i);
      if (input.startsWith('"""', i)) {
        let end = i + 3;
        while (end < input.length && !(input.startsWith('"""', end) && input[end - 1] !== "\\")) end += 1;
        end = Math.min(input.length, end + 3);
        out.push({ text: input.slice(i, end), kind: "block" });
        i = codeStart = end;
      } else {
        let end = i + 1;
        while (end < input.length && input[end] !== '"' && input[end] !== "\n") end += input[end] === "\\" ? 2 : 1;
        end = Math.min(input.length, end + 1);
        out.push({ text: input.slice(i, end), kind: "string" });
        i = codeStart = end;
      }
    } else {
      i += 1;
    }
  }
  flushCode(input.length);
  return out;
}

export const GRAPHQL_PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g;

/**
 * Fills {{placeholders}} in GraphQL text. A value inside a "string" is escaped like JSON, one inside a
 * """block string""" has any """ escaped, and one anywhere else is inserted as written. # comments are left alone.
 */
export function applyGraphqlTemplate(input: string, vars: Vars, unfilled?: Set<string>): string {
  return splitGraphql(input)
    .map((p) => {
      if (p.kind === "comment") return p.text;
      return p.text.replace(GRAPHQL_PLACEHOLDER, (match, name: string) => {
        if (!Object.prototype.hasOwnProperty.call(vars, name)) {
          unfilled?.add(name);
          return match;
        }
        const value = vars[name];
        if (p.kind === "string") return JSON.stringify(value).slice(1, -1);
        if (p.kind === "block") {
          // A block string has no escape for a backslash, but \""" ends up as an escaped triple quote. So triple quotes get
          // escaped, and a value that ends in a backslash gets a space after it so it cannot escape the closing quotes.
          const escaped = value.split('"""').join('\\"""');
          return escaped.endsWith("\\") ? `${escaped} ` : escaped;
        }
        return value;
      });
    })
    .join("");
}

/** The query without its # comments, for finding placeholders that will actually be sent. */
export function graphqlWithoutComments(input: string): string {
  return splitGraphql(input)
    .filter((p) => p.kind !== "comment")
    .map((p) => p.text)
    .join("");
}

export class GraphqlVariablesError extends Error {}

/** The query with its variables and operation name as the JSON body GraphQL servers read. Throws a readable error when the variables are not a JSON object. */
export function buildGraphqlBody(def: Pick<RequestDef, "body" | "graphqlVariables" | "graphqlOperationName">, vars: Vars, fill: (s: string) => string, unfilled?: Set<string>): string {
  const parts = [`"query":${JSON.stringify(applyGraphqlTemplate(def.body, vars, unfilled))}`];
  const variables = fill(stripJsonComments(def.graphqlVariables ?? "")).trim();
  if (variables !== "") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(variables);
    } catch {
      throw new GraphqlVariablesError("GraphQL variables are not valid JSON.");
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new GraphqlVariablesError("GraphQL variables must be a JSON object.");
    // The filled text is sent as written, so large numbers keep every digit.
    parts.push(`"variables":${variables}`);
  }
  const operation = (def.graphqlOperationName ?? "").trim();
  if (operation !== "") parts.push(`"operationName":${JSON.stringify(operation)}`);
  return `{${parts.join(",")}}`;
}

/** Throws when a file says it needs a newer file format than this app reads. */
export function assertFileVersionReadable(version: unknown, newest: number): void {
  if (typeof version === "number" && version > newest) throw new Error("This file needs a newer REST Runner.");
}

export interface GraphqlParts {
  query: string;
  /** The variables as pretty JSON, or "" when there are none. */
  variables: string;
  operationName: string;
}

/**
 * Reads a JSON body of the shape GraphQL servers take: an object with a `query` string and optionally `variables` (an object)
 * and `operationName`. Returns null for anything else (other keys such as `extensions`, an array of queries, text that is not JSON),
 * so such a body stays plain JSON.
 */
export function graphqlPartsFromJson(text: string): GraphqlParts | null {
  // Numbers with more than 15 digits would lose digits in the round trip through JSON.parse.
  if (/\d{16,}/.test(text)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonComments(text));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== "query" && k !== "variables" && k !== "operationName")) return null;
  if (typeof o.query !== "string" || o.query.trim() === "") return null;
  const variables = o.variables;
  if (variables !== undefined && variables !== null && (typeof variables !== "object" || Array.isArray(variables))) return null;
  const operationName = o.operationName;
  if (operationName !== undefined && operationName !== null && typeof operationName !== "string") return null;
  return {
    query: o.query,
    variables: variables ? JSON.stringify(variables, null, 2) : "",
    operationName: operationName ?? "",
  };
}

/** The same request with its GraphQL body turned into the JSON body that is sent (query, variables, operationName). */
export function graphqlToJsonRequest(def: RequestDef): RequestDef {
  const out: Record<string, unknown> = { query: def.body };
  const variables = stripJsonComments(def.graphqlVariables ?? "").trim();
  if (variables !== "") {
    try {
      out.variables = JSON.parse(variables);
    } catch {
      out.variables = variables;
    }
  }
  if ((def.graphqlOperationName ?? "").trim() !== "") out.operationName = def.graphqlOperationName!.trim();
  const { graphqlVariables: _v, graphqlOperationName: _o, graphqlErrorsFail: _e, ...rest } = def;
  return { ...rest, bodyMode: "json", body: JSON.stringify(out, null, 2) };
}
