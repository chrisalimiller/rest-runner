import type { RunEnvironment } from "./runEnvironment";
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

export type Base64 = string & { readonly __brand: "base64" };

export interface ResponseResult {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: string;
  bodyBase64?: Base64;
  sizeBytes: number;
  durationMs: number;
  /** Headers the desktop app added itself (User-Agent, Accept) because the request had none. */
  addedHeaders?: [string, string][];
}

/**
 * Why a send has no response. "invalid" never left the app; "timeout" ran out of the time the user allows; "cancelled" was stopped
 * by the user; "connection" is any failure to reach the server or read its answer; "too-large" went over the response size limit.
 */
export type SendFailureKind = "invalid" | "timeout" | "cancelled" | "connection" | "too-large";

export type SendOutcome =
  | {
      ok: true;
      request: PreparedRequest;
      response: ResponseResult;
      sentAt: string;
      certificate?: CertificateUse;
      finalUrl?: string;
      /** Names without a value when this request was prepared for sending. */
      unfilledPlaceholders?: string[];
    }
  | {
      ok: false;
      request: PreparedRequest;
      error: string;
      /** Missing on records saved before kinds existed. */
      kind?: SendFailureKind;
      /** False only if no send occurred. Older records omit this. */
      sent?: boolean;
      detail?: string;
      durationMs: number;
      sentAt: string;
      certificate?: CertificateUse;
    };

/** What a history entry's kept response leaves out. */
export interface HistoryRetention {
  bodyCut: boolean;
  /** The original bytes were not kept; the body is their lossy text. */
  binaryOmitted: boolean;
}

export interface HistoryEntry extends RunEnvironment {
  id: string;
  method: HttpMethod;
  url: string;
  status: number | null;
  sentAt: string;
  def: RequestDef;
  /** Added later; older entries don't have these. */
  durationMs?: number;
  /** The response, with its body cut to a size local storage can hold. */
  response?: ResponseResult;
  /** Names without a value when the request was sent. */
  unfilledPlaceholders?: string[];
  /** Recorded with the response. Older entries don't have it. */
  retention?: HistoryRetention;
  /** Why no response came back. */
  error?: string;
  /** What was typed in your own row of a request with rows. These values won over the environment. */
  inputs?: Record<string, string>;
  /** Those of them whose value was not kept, by name. */
  withheld?: string[];
  /** Recorded when preparation failed before sending the request. */
  notSent?: true;
  /** What the request's scripts did on this send. */
  preScript?: ScriptOutput;
  postScript?: ScriptOutput;
  /** From a list of the store: the response and script output are left out (see getSend). */
  listed?: true;
}
