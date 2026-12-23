import { buildGraphqlBody, GraphqlVariablesError, graphqlWithoutComments } from "./graphql";
import { stripJsonComments } from "./jsonFormat";
import { applyJsonTemplate, applyTemplate, findPlaceholders, type Vars } from "./template";
import type { AuthConfig, KeyValue, PreparedRequest, RequestDef } from "./types";

function activeRows(rows: KeyValue[], fill: (text: string) => string): [string, string][] {
  return rows
    .filter((r) => r.enabled && r.key.trim() !== "")
    .map((r) => [fill(r.key.trim()), fill(r.value)]);
}

function encodePairs(pairs: [string, string][]): string {
  return pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/** Adds http:// when the URL has no scheme, like Postman does. */
export function normalizeUrl(url: string): string {
  const trimmed = url.trim();
  if (trimmed === "") return trimmed;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

export function appendQuery(url: string, pairs: [string, string][]): string {
  if (pairs.length === 0) return url;
  const hashIndex = url.indexOf("#");
  const base = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : url.slice(hashIndex);
  const sep = base.includes("?") ? (base.endsWith("?") || base.endsWith("&") ? "" : "&") : "?";
  return `${base}${sep}${encodePairs(pairs)}${hash}`;
}

function hasHeader(headers: [string, string][], name: string): boolean {
  const lower = name.toLowerCase();
  return headers.some(([k]) => k.toLowerCase() === lower);
}

class InvalidRequestUnicode extends Error {}

function checkUnicode(text: string, part: string): string {
  // In Unicode mode this range matches only unpaired UTF-16 surrogates.
  if (/[\uD800-\uDFFF]/u.test(text)) throw new InvalidRequestUnicode(`${part} contains invalid Unicode.`);
  return text;
}

/** Fills in placeholders, applies auth and body settings, and returns what will be sent. */
export function prepareRequest(def: RequestDef, vars: Vars = {}, unfilled?: Set<string>): PreparedRequest {
  try {
    return buildRequest(def, vars, unfilled);
  } catch (err) {
    const error = err instanceof InvalidRequestUnicode ? err.message : "The request could not be prepared.";
    return { method: def.method, url: def.url, headers: [], error };
  }
}

function buildRequest(def: RequestDef, vars: Vars, unfilled?: Set<string>): PreparedRequest {
  const record = (text: string) => {
    if (!unfilled) return;
    for (const name of findPlaceholders(text)) unfilled.add(name);
  };
  const fill = (part: string) => (text: string) => {
    const filled = checkUnicode(applyTemplate(checkUnicode(text, part), vars), part);
    record(filled);
    return filled;
  };
  // Validate only values actually substituted, before the formatter can escape a lone surrogate.
  const escapedVars = (part: string, recordValue?: (text: string) => void): Vars => new Proxy(vars, {
    get(target, key, receiver) {
      const value = checkUnicode(Reflect.get(target, key, receiver), part);
      recordValue?.(value);
      return value;
    },
  });
  const fillJson = (part: string) => (text: string) => {
    const filled = applyJsonTemplate(checkUnicode(text, part), escapedVars(part));
    record(filled);
    return filled;
  };

  const url = normalizeUrl(fill("The URL")(def.url));
  const query = activeRows(def.params, fill("The query"));
  const headers = activeRows(def.headers, fill("A request header"));
  const auth = withAuthDefaults(def.auth);
  const fillAuth = fill("The request authentication");
  const credentialHeaders: string[] = [];

  switch (auth.type) {
    case "bearer":
      if (!hasHeader(headers, "Authorization")) {
        headers.push(["Authorization", `Bearer ${fillAuth(auth.token)}`]);
      }
      break;
    case "basic":
      if (!hasHeader(headers, "Authorization")) {
        const creds = `${fillAuth(auth.username)}:${fillAuth(auth.password)}`;
        headers.push(["Authorization", `Basic ${toBase64(creds)}`]);
      }
      break;
    case "apikey": {
      const part = auth.addTo === "header" ? "The request authentication" : "The query";
      const key = checkUnicode(applyTemplate(checkUnicode(auth.key, part), vars), part).trim();
      if (key !== "") {
        if (auth.addTo === "header") {
          credentialHeaders.push(key);
          if (!hasHeader(headers, key)) {
            record(key);
            headers.push([key, fillAuth(auth.value)]);
          }
        } else {
          record(key);
          query.push([key, fill(part)(auth.value)]);
        }
      }
      break;
    }
    case "none":
      break;
  }

  let body: string | undefined;
  let graphql: PreparedRequest["graphql"];
  let error: string | undefined;
  const allowsBody = def.method !== "GET" && def.method !== "HEAD";
  if (allowsBody) {
    if (def.bodyMode === "graphql") {
      graphql = { errorsFail: def.graphqlErrorsFail !== false };
      try {
        const part = "The GraphQL body";
        body = buildGraphqlBody({
          ...def,
          body: checkUnicode(def.body, part),
          graphqlOperationName: fill("The GraphQL operation name")(def.graphqlOperationName ?? ""),
        }, escapedVars(part, record), fillJson("The GraphQL variables"), unfilled);
      } catch (err) {
        if (err instanceof InvalidRequestUnicode) throw err;
        error = err instanceof GraphqlVariablesError ? err.message : "GraphQL variables could not be prepared.";
      }
      if (!hasHeader(headers, "Content-Type")) headers.push(["Content-Type", "application/json"]);
    } else if (def.bodyMode === "json" || def.bodyMode === "text") {
      body = def.bodyMode === "json" ? fillJson("The JSON body")(stripJsonComments(def.body)) : fill("The text body")(def.body);
      if (!hasHeader(headers, "Content-Type")) {
        headers.push(["Content-Type", def.bodyMode === "json" ? "application/json" : "text/plain"]);
      }
    } else if (def.bodyMode === "urlencoded") {
      body = encodePairs(activeRows(def.formBody, fill("The form body")));
      if (!hasHeader(headers, "Content-Type")) {
        headers.push(["Content-Type", "application/x-www-form-urlencoded"]);
      }
    }
  }

  return { method: def.method, url: appendQuery(url, query), headers, body, ...(credentialHeaders.length ? { credentialHeaders } : {}), ...(def.noCertificate ? { noCertificate: true } : {}), ...(graphql ? { graphql } : {}), ...(error ? { error } : {}) };
}

/** Lists the {{placeholders}} a request uses in the parts that will actually be sent. */
export function requestPlaceholders(def: RequestDef): string[] {
  const parts: string[] = [def.url];
  const addRows = (rows: KeyValue[]) => {
    for (const r of rows) if (r.enabled && r.key.trim() !== "") parts.push(r.key, r.value);
  };
  addRows(def.params);
  addRows(def.headers);
  const allowsBody = def.method !== "GET" && def.method !== "HEAD";
  if (allowsBody && def.bodyMode === "graphql") parts.push(graphqlWithoutComments(def.body), stripJsonComments(def.graphqlVariables ?? ""), def.graphqlOperationName ?? "");
  if (allowsBody && (def.bodyMode === "json" || def.bodyMode === "text")) parts.push(def.bodyMode === "json" ? stripJsonComments(def.body) : def.body);
  if (allowsBody && def.bodyMode === "urlencoded") addRows(def.formBody);
  const a = def.auth;
  if (a.type === "bearer") parts.push(a.token);
  if (a.type === "basic") parts.push(a.username, a.password);
  if (a.type === "apikey") parts.push(a.key, a.value);
  return [...new Set(parts.flatMap(findPlaceholders))];
}

/** The placeholders `requestPlaceholders` finds that have no value in `vars` (use the same vars Send uses). */
export function unresolvedPlaceholders(def: RequestDef, vars: Vars): string[] {
  return requestPlaceholders(def).filter((name) => !Object.prototype.hasOwnProperty.call(vars, name));
}

/** The header name an API key goes in when no key name is entered. */
export const DEFAULT_API_KEY_HEADER = "X-API-Key";

/** Auth as it is sent: an API key with no name goes in the `X-API-Key` header. */
export function withAuthDefaults(auth: AuthConfig): AuthConfig {
  if (auth.type === "apikey" && auth.addTo === "header" && auth.key.trim() === "") return { ...auth, key: DEFAULT_API_KEY_HEADER };
  return auth;
}
