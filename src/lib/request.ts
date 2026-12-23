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

/** Fills in placeholders, applies auth and body settings, and returns what will be sent. */
export function prepareRequest(def: RequestDef, vars: Vars = {}, unfilled?: Set<string>): PreparedRequest {
  try {
    return buildRequest(def, vars, unfilled);
  } catch {
    return { method: def.method, url: def.url, headers: [], error: "The request could not be prepared." };
  }
}

function buildRequest(def: RequestDef, vars: Vars, unfilled?: Set<string>): PreparedRequest {
  const record = (text: string) => {
    if (!unfilled) return;
    for (const name of findPlaceholders(text)) {
      if (!Object.prototype.hasOwnProperty.call(vars, name)) unfilled.add(name);
    }
  };
  const fill = (text: string) => {
    record(text);
    return applyTemplate(text, vars);
  };
  const fillJson = (text: string) => {
    record(text);
    return applyJsonTemplate(text, vars);
  };

  let url = normalizeUrl(fill(def.url));
  const query = activeRows(def.params, fill);
  const headers = activeRows(def.headers, fill);
  const auth = withAuthDefaults(def.auth);
  const credentialHeaders: string[] = [];

  switch (auth.type) {
    case "bearer":
      if (!hasHeader(headers, "Authorization")) {
        headers.push(["Authorization", `Bearer ${fill(auth.token)}`]);
      }
      break;
    case "basic":
      if (!hasHeader(headers, "Authorization")) {
        const creds = `${fill(auth.username)}:${fill(auth.password)}`;
        headers.push(["Authorization", `Basic ${toBase64(creds)}`]);
      }
      break;
    case "apikey": {
      const key = applyTemplate(auth.key, vars).trim();
      if (key !== "") {
        if (auth.addTo === "header") {
          credentialHeaders.push(key);
          if (!hasHeader(headers, key)) {
            record(auth.key);
            headers.push([key, fill(auth.value)]);
          }
        } else {
          record(auth.key);
          query.push([key, fill(auth.value)]);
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
        body = buildGraphqlBody({ ...def, graphqlOperationName: fill(def.graphqlOperationName ?? "") }, vars, fillJson, unfilled);
      } catch (err) {
        error = err instanceof GraphqlVariablesError ? err.message : "GraphQL variables could not be prepared.";
      }
      if (!hasHeader(headers, "Content-Type")) headers.push(["Content-Type", "application/json"]);
    } else if (def.bodyMode === "json" || def.bodyMode === "text") {
      body = def.bodyMode === "json" ? fillJson(stripJsonComments(def.body)) : fill(def.body);
      if (!hasHeader(headers, "Content-Type")) {
        headers.push(["Content-Type", def.bodyMode === "json" ? "application/json" : "text/plain"]);
      }
    } else if (def.bodyMode === "urlencoded") {
      try {
        body = encodePairs(activeRows(def.formBody, fill));
      } catch (err) {
        if (!(err instanceof URIError)) throw err;
        error = "The form body contains invalid Unicode.";
      }
      if (!hasHeader(headers, "Content-Type")) {
        headers.push(["Content-Type", "application/x-www-form-urlencoded"]);
      }
    }
  }

  try {
    url = appendQuery(url, query);
  } catch (err) {
    if (!(err instanceof URIError)) throw err;
    error ??= "The query contains invalid Unicode.";
  }
  return { method: def.method, url, headers, body, ...(credentialHeaders.length ? { credentialHeaders } : {}), ...(def.noCertificate ? { noCertificate: true } : {}), ...(graphql ? { graphql } : {}), ...(error ? { error } : {}) };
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
