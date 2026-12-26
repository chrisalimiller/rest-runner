import { Channel, invoke } from "@tauri-apps/api/core";
import { explainTlsError, loadCertificates, tlsFor, type CertificateUse, type TlsSpec } from "./certificates";
import { MAX_REDIRECTS, nextHop } from "./redirects";
import { bytesUnlessText, fromNative, type NativeResponse } from "./responseBody";
import type { PreparedRequest, ResponseResult, SendFailureKind, SendOutcome } from "./types";
import { load, save } from "./storage";

/** True inside the desktop app. False when the UI runs in a normal browser (npm run dev). */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** The error of a send the user stopped. */
export const CANCELLED = "Request cancelled";

type TransportKind = SendFailureKind | "refused" | "dns" | "tls" | "closed" | "unreachable"
  | "connection-timeout" | "unreadable-response" | "redirect" | "preparation";
type TransportError = { kind: TransportKind; message: string };

function transportError(kind: TransportKind, message = ""): TransportError {
  return { kind, message };
}

function readTransportError(value: unknown): TransportError {
  if (value && typeof value === "object" && "kind" in value && "message" in value && typeof value.message === "string") {
    switch (value.kind) {
      case "invalid": case "timeout": case "cancelled": case "too-large": case "connection":
      case "refused": case "dns": case "tls": case "closed": case "unreachable": case "redirect": case "preparation":
      case "connection-timeout": case "unreadable-response":
        return transportError(value.kind, value.message);
    }
  }
  return transportError("connection", value instanceof Error ? value.message : String(value));
}

export const DEFAULT_REQUEST_TIMEOUT_SECONDS = 300;
// setTimeout accepts at most 2^31 - 1 milliseconds.
export const MAX_REQUEST_TIMEOUT_SECONDS = 2_147_483;
const REQUEST_TIMEOUT_KEY = "rest-runner.request-timeout-seconds";

export function isRequestTimeoutSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_REQUEST_TIMEOUT_SECONDS;
}

export function getRequestTimeoutSeconds(): number {
  return load(REQUEST_TIMEOUT_KEY, DEFAULT_REQUEST_TIMEOUT_SECONDS, isRequestTimeoutSeconds);
}

export function setRequestTimeoutSeconds(seconds: number): boolean {
  return isRequestTimeoutSeconds(seconds) && save(REQUEST_TIMEOUT_KEY, seconds);
}

function timeoutSentence(seconds: number): string {
  const minutes = seconds % 60 === 0;
  const amount = minutes ? seconds / 60 : seconds;
  const unit = minutes ? "minute" : "second";
  return `The request timed out after ${amount} ${unit}${amount === 1 ? "" : "s"}.`;
}

/** Maximum decoded response bytes per request. Higher limits increase memory use in parallel runs. */
export const DEFAULT_RESPONSE_LIMIT = 4 * 1024 * 1024;
export const MAX_RESPONSE_LIMIT = 16 * 1024 * 1024;

const RESPONSE_LIMIT_KEY = "rest-runner.response-limit";
export function getResponseLimit(): number {
  return load(RESPONSE_LIMIT_KEY, DEFAULT_RESPONSE_LIMIT, (value) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= MAX_RESPONSE_LIMIT);
}
export function setResponseLimit(value: number): boolean {
  return save(RESPONSE_LIMIT_KEY, responseLimit(value));
}

function responseLimit(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_RESPONSE_LIMIT) {
    throw new Error(`Response limit must be between 1 and ${MAX_RESPONSE_LIMIT} bytes`);
  }
  return value;
}

// Limit simultaneous response buffers, including the native IPC copies.
let activeResponses = 0;
const waitingResponses: Array<() => void> = [];

function releaseResponseSlot() {
  const next = waitingResponses.shift();
  if (next) next();
  else activeResponses--;
}

async function responseSlot(onStart: () => void, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw transportError("cancelled");
  if (activeResponses < 4) {
    activeResponses++;
    onStart();
    return;
  }
  return new Promise((resolve, reject) => {
    const start = () => {
      signal?.removeEventListener("abort", cancel);
      onStart();
      resolve();
    };
    const cancel = () => {
      const index = waitingResponses.indexOf(start);
      if (index >= 0) waitingResponses.splice(index, 1);
      reject(transportError("cancelled"));
    };
    waitingResponses.push(start);
    signal?.addEventListener("abort", cancel, { once: true });
  });
}

let nextCallId = 0;

async function nativeSend(req: PreparedRequest, tls: TlsSpec | undefined, limit: number, signal: AbortSignal, timeoutMs?: number): Promise<ResponseResult> {
  signal.throwIfAborted();
  const id = "call-" + ++nextCallId;
  let registered = false;
  let finished = false;
  const cancel = () => {
    if (registered && !finished) void invoke("http_cancel", { id }).catch(() => {});
  };
  // Stop may arrive before Rust registers the abort handle.
  const started = new Channel<null>(() => {
    registered = true;
    if (signal.aborted) cancel();
  });
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const wire = await invoke<NativeResponse>("http_send", {
      request: {
        id,
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: req.body ?? null,
        maxResponseBytes: limit,
        timeoutMs,
        tls: tls ?? { caIds: [], caOnly: false },
      },
      started,
    });
    signal.throwIfAborted();
    return fromNative(wire);
  } finally {
    finished = true;
    signal.removeEventListener("abort", cancel);
  }
}

/** Browsers hide redirect destinations, so fail closed instead of forwarding credentials. */
async function browserSend(req: PreparedRequest, limit: number, signal?: AbortSignal): Promise<ResponseResult> {
  const start = performance.now();
  let request: Request;
  try {
    request = new Request(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      signal,
      redirect: "error",
    });
  } catch (err) {
    throw transportError("invalid", readTransportError(err).message);
  }
  const res = await window.fetch(request);
  const reader = res.body?.getReader();
  let buffer = new Uint8Array(Math.min(limit, 65536));
  let size = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.byteLength > limit - size) throw transportError("too-large", `Response exceeded ${limit} bytes`);
        const needed = size + value.byteLength;
        if (needed > buffer.length) {
          const grown = new Uint8Array(Math.min(limit, Math.max(needed, buffer.length * 2)));
          grown.set(buffer.subarray(0, size));
          buffer = grown;
        }
        buffer.set(value, size);
        size = needed;
      }
    } catch (err) {
      void reader.cancel().catch(() => {});
      throw err;
    } finally {
      reader.releaseLock();
    }
  }
  const bytes = buffer.subarray(0, size);
  const body = new TextDecoder().decode(bytes);
  const headers: [string, string][] = [];
  res.headers.forEach((value, key) => headers.push([key, value]));
  return {
    status: res.status,
    statusText: res.statusText,
    headers,
    body,
    ...bytesUnlessText(bytes, res.headers.get("content-type")),
    sizeBytes: size,
    durationMs: Math.round(performance.now() - start),
  };
}

/**
 * Sends a prepared request. In the desktop app the call goes through Rust,
 * so there are no browser CORS limits, and redirects are followed here one hop
 * at a time. In a plain browser it falls back to fetch.
 */
export async function sendRequest(req: PreparedRequest, signal?: AbortSignal, maxResponseBytes = getResponseLimit()): Promise<SendOutcome> {
  const sentAt = new Date().toISOString();
  const start = performance.now();
  const desktop = isTauri();
  const timeout = getRequestTimeoutSeconds();
  let current = req;
  let certificate: CertificateUse | undefined;
  let hopCertificate: CertificateUse | undefined;
  let firstHopAdded: [string, string][] = [];
  let dispatched = false;
  const controller = new AbortController();
  const callSignal = controller.signal;
  try {
    if (req.error) throw transportError("preparation", req.error);
    let limit: number;
    try {
      limit = responseLimit(maxResponseBytes);
    } catch (err) {
      throw transportError("preparation", readTransportError(err).message);
    }
    let url: URL;
    try {
      url = new URL(req.url);
    } catch (err) {
      throw transportError("invalid", readTransportError(err).message);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw transportError("preparation", "The request URL must use HTTP or HTTPS.");
    }

    let deadline = Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expire = () => controller.abort(transportError("timeout"));
    const remaining = () => {
      const ms = Math.ceil(deadline - performance.now());
      if (ms <= 0) expire();
      callSignal.throwIfAborted();
      return Number.isFinite(ms) ? ms : undefined;
    };
    const stop = () => {
      // A busy event loop can delay the timer past the deadline.
      if (performance.now() >= deadline) expire();
      else controller.abort(transportError("cancelled"));
    };
    await responseSlot(() => {
      if (timeout) {
        deadline = performance.now() + timeout * 1000;
        timer = setTimeout(expire, Math.max(0, Math.ceil(deadline - performance.now())));
      }
      signal?.addEventListener("abort", stop, { once: true });
    }, signal);
    try {
      let response: ResponseResult;
      if (desktop) {
        for (let hops = 0; ; hops++) {
          // Match each hop so a certificate is used only for its configured hosts.
          const chosen = tlsFor(current.url, loadCertificates(), req.noCertificate);
          hopCertificate = chosen?.used;
          certificate ??= hopCertificate;
          response = await nativeSend(current, chosen?.tls, limit, callSignal, remaining());
          dispatched = true;
          remaining();
          if (hops === 0) firstHopAdded = response.addedHeaders ?? [];
          const next = nextHop(current, response.status, response.headers);
          if (!next) break;
          if (hops >= MAX_REDIRECTS) throw transportError("redirect", "Stopped after " + MAX_REDIRECTS + " redirects");
          current = next;
        }
      } else {
        remaining();
        response = await browserSend(req, limit, callSignal);
        remaining();
      }
      // The first hop's request is the one the user wrote. List the headers the app added to it.
      const { addedHeaders: _unused, ...responseRest } = response;
      return {
        ok: true,
        request: firstHopAdded.length ? { ...req, headers: [...firstHopAdded, ...req.headers] } : req,
        sentAt,
        response: { ...responseRest, durationMs: Math.round(performance.now() - start) },
        ...(current.url !== req.url ? { finalUrl: current.url } : {}),
        ...(certificate ? { certificate } : {}),
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      releaseResponseSlot();
    }
  } catch (err) {
    const raw = readTransportError(err);
    const failure = callSignal.aborted ? readTransportError(callSignal.reason) : raw;
    const sent = dispatched || (failure.kind !== "preparation" && failure.kind !== "invalid");
    const explained = explainFailure(failure, current.url, hopCertificate, timeout, desktop);
    const { error } = explained;
    const kind: SendFailureKind = sent && explained.kind === "invalid" ? "connection" : explained.kind;
    return {
      ok: false,
      request: req,
      sentAt,
      kind,
      sent,
      error,
      ...(raw.message && raw.message !== error && raw.kind !== "cancelled" && kind !== "cancelled" ? { detail: raw.message } : {}),
      durationMs: Math.round(performance.now() - start),
      ...(certificate ? { certificate } : {}),
    };
  }
}

function hostOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname + ":" + (parsed.port || (parsed.protocol === "https:" ? "443" : "80"));
  } catch {
    return "the server";
  }
}

function explainFailure(
  failure: TransportError, url: string, certificate: CertificateUse | undefined, timeout: number, desktop: boolean,
): { kind: SendFailureKind; error: string } {
  const host = hostOf(url);
  const connection = (error: string) => ({ kind: "connection" as const, error });
  switch (failure.kind) {
    case "cancelled": return { kind: "cancelled", error: CANCELLED };
    case "timeout": return timeout
      ? { kind: "timeout", error: timeoutSentence(timeout) }
      : connection(host + " did not respond in time.");
    case "preparation": return { kind: "invalid", error: failure.message.replace(/\s*\r?\n\s*/g, " ") };
    case "invalid": return { kind: "invalid", error: "Check the URL, method, headers and body before sending this request." };
    case "too-large": return { kind: "too-large", error: failure.message };
    case "redirect": return connection(failure.message);
    case "refused": return connection(host + " refused the connection.");
    case "dns": return connection("The host name for " + host + " could not be found.");
    case "closed": return connection("The connection to " + host + " was closed or reset.");
    case "unreachable": return connection("The network could not reach " + host + ".");
    case "connection-timeout": return connection("The connection to " + host + " timed out.");
    case "unreadable-response": return connection(host + " answered, but the response could not be read.");
    case "tls": return connection(explainTlsError(failure.message, { host, usedCertificate: certificate?.name }));
    case "connection": return desktop
      ? connection("Could not connect to " + host + ".")
      : connection("The browser could not complete the request to " + host + " and did not report why.");
  }
}

/** True for the error a response over the size limit fails with (from Rust or the browser fallback). */
export function isResponseLimitError(error: string): boolean {
  return /^Response exceeded \d+ bytes$/.test(error);
}

/** The advice under a response-size-limit error. */
export const RESPONSE_LIMIT_HINT =
  "The response was larger than the size limit, so it was not kept. To allow bigger responses, raise Settings › General › Response size limit.";
