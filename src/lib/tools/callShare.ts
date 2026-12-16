import type { SendFn } from "../batch";
import { splitGraphql } from "../graphql";
import { failingGraphqlErrors } from "../graphqlErrors";
import type { PreparedRequest, SendOutcome } from "../types";
import type { ShareReuse } from "./types";

/** What a request's answer depends on besides the request itself. */
export interface ShareScope {
  /** The environment in use, by id. Null: none. */
  environmentId: string | null;
  /** Changes whenever certificates or other transport settings change, so an answer fetched over the old ones is not reused. */
  transportRevision: string;
}


export interface ShareSendOptions {
  /** Keep a successful answer this long and hand it to later identical sends. 0: share in-flight sends only. */
  ttlMs: number;
  /** Skip stored answers (Refresh, Retry). Still joins a send already in flight, and still stores its answer. */
  fresh: boolean;
  /** Told when the answer was not this consumer's own send. */
  onReuse?: (how: ShareReuse) => void;
}

const READ_METHODS: readonly string[] = ["GET", "HEAD", "OPTIONS"];

/**
 * Whether every operation in a GraphQL document is a query. A mutation, a subscription, or text that is not a
 * readable document counts as not (sharing it could skip or repeat a write).
 */
export function graphqlIsQueryOnly(query: string): boolean {
  const code = splitGraphql(query)
    .filter((p) => p.kind === "code")
    .map((p) => p.text)
    .join(" ");
  let depth = 0;
  let operations = 0;
  // Top-level words and braces only: what sits inside { } is a selection set, not an operation.
  for (const token of code.match(/[A-Za-z_][A-Za-z0-9_]*|[{}()]/g) ?? []) {
    if (token === "{" || token === "(") {
      if (depth === 0 && token === "{") operations += 1;
      depth += 1;
    } else if (token === "}" || token === ")") {
      depth -= 1;
      if (depth < 0) return false;
    } else if (depth === 0) {
      if (token === "mutation" || token === "subscription") return false;
      if (token === "fragment") operations -= 1; // its { } is not an operation
    }
  }
  return depth === 0 && operations > 0;
}

/** Whether a prepared request only reads: GET, HEAD or OPTIONS, or a GraphQL request whose document holds queries only. */
export function isReadOnlyRequest(req: PreparedRequest): boolean {
  if (req.error) return false;
  if (req.graphql) {
    if (req.method !== "POST" && req.method !== "GET") return false;
    const query = graphqlQueryOf(req);
    return query !== null && graphqlIsQueryOnly(query);
  }
  return READ_METHODS.includes(req.method);
}

function graphqlQueryOf(req: PreparedRequest): string | null {
  if (req.method === "GET") {
    try {
      return new URL(req.url).searchParams.get("query");
    } catch {
      return null;
    }
  }
  try {
    const data = JSON.parse(req.body ?? "") as unknown;
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const q = (data as Record<string, unknown>).query;
    return typeof q === "string" ? q : null;
  } catch {
    return null;
  }
}

/**
 * A hash of everything the answer depends on: the scope and the whole prepared request (resolved auth headers
 * included). Only the hash is kept, so no credential sits in a key. Null when the request must not be shared.
 */
export async function shareKey(scope: ShareScope, req: PreparedRequest): Promise<string | null> {
  if (!isReadOnlyRequest(req) || !globalThis.crypto?.subtle) return null;
  const identity = JSON.stringify([
    scope.environmentId,
    scope.transportRevision,
    req.method,
    req.url,
    req.headers,
    req.body ?? null,
    req.credentialHeaders ?? [],
    req.noCertificate === true,
    req.graphql ?? null,
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

interface InFlight {
  promise: Promise<SendOutcome>;
  controller: AbortController;
  consumers: number;
  /** The longest time any consumer asked to keep the answer. */
  ttlMs: number;
}

interface Stored {
  outcome: Extract<SendOutcome, { ok: true }>;
  storedAt: number;
  ttlMs: number;
  bytes: number;
}

export interface CallShareOptions {
  now?: () => number;
  /** Most stored answers kept. Default 32. */
  maxEntries?: number;
  /** Most body bytes kept across stored answers. Default 32 MB. */
  maxBytes?: number;
}

function cancelled(req: PreparedRequest, startedAt: number, now: number): SendOutcome {
  return { ok: false, request: req, error: "Cancelled", durationMs: Math.max(0, now - startedAt), sentAt: new Date(startedAt).toISOString() };
}

/** Only an answer the tool would show as a success is kept: a status under 400 and no GraphQL errors the request fails on. */
function succeeded(o: SendOutcome): o is Extract<SendOutcome, { ok: true }> {
  return o.ok && o.response.status < 400 && !failingGraphqlErrors(o.request, o.response);
}

function outcomeBytes(o: Extract<SendOutcome, { ok: true }>): number {
  return Math.max(o.response.sizeBytes, o.response.body.length + (o.response.bodyBase64?.length ?? 0));
}

/**
 * Sends identical read-only requests once. Lives in memory for one app instance; nothing here is written to disk.
 * Each consumer has its own signal: one that stops gets "Cancelled" at once while the others keep waiting, and the
 * send itself is aborted only when every consumer has stopped. Answers handed out are shared objects: never mutate them.
 */
export class CallShare {
  private readonly inFlight = new Map<string, InFlight>();
  private readonly stored = new Map<string, Stored>();
  private storedBytes = 0;
  private readonly now: () => number;
  private readonly maxEntries: number;
  private readonly maxBytes: number;

  constructor(opts: CallShareOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.maxEntries = opts.maxEntries ?? 32;
    this.maxBytes = opts.maxBytes ?? 32 * 1024 * 1024;
  }

  async send(key: string, base: SendFn, req: PreparedRequest, signal: AbortSignal | undefined, o: ShareSendOptions): Promise<SendOutcome> {
    const startedAt = this.now();
    if (signal?.aborted) return cancelled(req, startedAt, startedAt);

    for (const [storedKey, value] of this.stored) {
      if (startedAt - value.storedAt < value.ttlMs) continue;
      this.stored.delete(storedKey);
      this.storedBytes -= value.bytes;
    }
    if (o.ttlMs > 0 && !o.fresh) {
      const hit = this.stored.get(key);
      if (hit && startedAt - hit.storedAt < o.ttlMs) {
        // Most recently used goes last, so the oldest unused answer is dropped first.
        this.stored.delete(key);
        this.stored.set(key, hit);
        o.onReuse?.("stored");
        return hit.outcome;
      }
    }

    let entry = this.inFlight.get(key);
    if (entry) {
      o.onReuse?.("in-flight");
      entry.ttlMs = Math.max(entry.ttlMs, o.ttlMs);
    } else {
      entry = this.start(key, base, req, o.ttlMs);
    }
    entry.consumers += 1;
    return this.consume(key, entry, req, signal, startedAt);
  }

  /** Forgets every stored answer (after a write, or when the environment or certificates change). Sends in flight carry on but are not stored. */
  clear(): void {
    this.stored.clear();
    this.storedBytes = 0;
    for (const entry of this.inFlight.values()) entry.ttlMs = 0;
    this.inFlight.clear();
  }

  /** How many answers are stored (for tests and diagnostics). */
  get size(): number {
    return this.stored.size;
  }

  private start(key: string, base: SendFn, req: PreparedRequest, ttlMs: number): InFlight {
    const controller = new AbortController();
    const settle = () => {
      if (this.inFlight.get(key) === entry) this.inFlight.delete(key);
    };
    const promise = Promise.resolve()
      .then(() => base(req, controller.signal))
      .then(
        (outcome) => {
          settle();
          if (entry.ttlMs > 0 && !controller.signal.aborted && succeeded(outcome)) this.store(key, outcome, entry.ttlMs);
          return outcome;
        },
        (e: unknown) => {
          settle();
          throw e;
        },
      );
    const entry: InFlight = { promise, controller, consumers: 0, ttlMs };
    this.inFlight.set(key, entry);
    return entry;
  }

  private consume(key: string, entry: InFlight, req: PreparedRequest, signal: AbortSignal | undefined, startedAt: number): Promise<SendOutcome> {
    if (!signal) return entry.promise;
    return new Promise<SendOutcome>((resolve, reject) => {
      const onAbort = () => {
        entry.consumers -= 1;
        if (entry.consumers === 0) {
          if (this.inFlight.get(key) === entry) this.inFlight.delete(key);
          entry.controller.abort();
        }
        resolve(cancelled(req, startedAt, this.now()));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      entry.promise.then(
        (outcome) => {
          signal.removeEventListener("abort", onAbort);
          resolve(outcome);
        },
        (e: unknown) => {
          signal.removeEventListener("abort", onAbort);
          reject(e);
        },
      );
    });
  }

  private store(key: string, outcome: Extract<SendOutcome, { ok: true }>, ttlMs: number): void {
    const bytes = outcomeBytes(outcome);
    if (bytes > this.maxBytes) return;
    const old = this.stored.get(key);
    if (old) {
      this.stored.delete(key);
      this.storedBytes -= old.bytes;
    }
    this.stored.set(key, { outcome, storedAt: this.now(), ttlMs, bytes });
    this.storedBytes += bytes;
    for (const [k, v] of this.stored) {
      if (this.stored.size <= this.maxEntries && this.storedBytes <= this.maxBytes) break;
      this.stored.delete(k);
      this.storedBytes -= v.bytes;
    }
  }
}
