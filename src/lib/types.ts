import type { CertificateUse } from "./certificates";
import type { ScriptOutput } from "./testing/types";

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];
export function isHttpMethod(value: unknown): value is HttpMethod {
  return (HTTP_METHODS as readonly unknown[]).includes(value);
}

export interface KeyValue {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
  /** Environment variables only: the value is masked on screen and left out of exports. Missing means not secret. */
  secret?: boolean;
}

export type BodyMode = "none" | "json" | "text" | "urlencoded" | "graphql";

export type AuthConfig =
  | { type: "none" }
  | { type: "bearer"; token: string }
  | { type: "basic"; username: string; password: string }
  | { type: "apikey"; key: string; value: string; addTo: "header" | "query" };

/** A request as the user edits it. Values may contain {{placeholders}}. */
export interface RequestDef {
  id: string;
  name: string;
  method: HttpMethod;
  url: string;
  params: KeyValue[];
  headers: KeyValue[];
  bodyMode: BodyMode;
  /** The raw body. For a GraphQL request, the query text. */
  body: string;
  formBody: KeyValue[];
  auth: AuthConfig;
  /** GraphQL only: the variables as JSON text, with {{placeholders}} (comments allowed like a JSON body). */
  graphqlVariables?: string;
  /** GraphQL only: which operation to run when the query holds several. */
  graphqlOperationName?: string;
  /** GraphQL only: a 200 response with an `errors` array fails the call. Missing means it does. */
  graphqlErrorsFail?: boolean;
  /** JavaScript run before the request is sent (same `rr` API as test cases). Missing on older saved requests. */
  preScript?: string;
  /** JavaScript run after the response arrives. */
  postScript?: string;
  /** Send without the client certificate that would match this URL (CAs still apply). Missing means use it. */
  noCertificate?: boolean;
}

/** A request with placeholders filled in and auth applied, ready to send. */
export interface PreparedRequest {
  method: HttpMethod;
  url: string;
  headers: [string, string][];
  body?: string;
  /** Resolved authentication header names, removed on an origin change. */
  credentialHeaders?: string[];
  /** Mirrors RequestDef.noCertificate. */
  noCertificate?: boolean;
  /** Set for GraphQL requests, so runners can apply the errors rule without the RequestDef. */
  graphql?: { errorsFail: boolean };
  /** Why the request cannot be sent (for example GraphQL variables that are not valid JSON). Sending it fails with this message. */
  error?: string;
}

/** Base64 text of bytes. Made only by src/lib/responseBody.ts, so a plain string cannot be mistaken for one. */
export type Base64 = string & { readonly __brand: "base64" };

export interface ResponseResult {
  status: number;
  statusText: string;
  headers: [string, string][];
  /** The body as text. Bytes that are not UTF-8 show as U+FFFD, as they always have. */
  body: string;
  /**
   * The exact bytes of the body, only when they are not UTF-8 text (an image, a zip, a Latin-1 page). Read it through
   * responseBody.ts. Features that keep only text (history, saved runs) drop it with `textOnly`.
   */
  bodyBase64?: Base64;
  sizeBytes: number;
  durationMs: number;
  /** Headers the desktop app added itself (User-Agent, Accept) because the request had none. */
  addedHeaders?: [string, string][];
}

export type SendOutcome =
  | { ok: true; request: PreparedRequest; response: ResponseResult; sentAt: string; certificate?: CertificateUse; finalUrl?: string }
  | { ok: false; request: PreparedRequest; error: string; durationMs: number; sentAt: string; certificate?: CertificateUse };

export interface HistoryEntry {
  id: string;
  method: HttpMethod;
  url: string;
  status: number | null;
  sentAt: string;
  def: RequestDef;
  /** Added later; older entries don't have these. */
  durationMs?: number;
  /** Name of the environment selected when it was sent. Older entries don't have it. */
  environmentName?: string;
  /** The response, with its body cut to a size local storage can hold. */
  response?: ResponseResult;
  /** Why no response came back. */
  error?: string;
  /** What the request's scripts did on this send. */
  preScript?: ScriptOutput;
  postScript?: ScriptOutput;
}
