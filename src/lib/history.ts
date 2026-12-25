import { completeRequest } from "./defaults";
import { formatMs, whenLabel } from "./earlierSends";
import { textOnly } from "./responseBody";
import type { HistoryEntry, HistoryRetention, ResponseResult, SendOutcome } from "./types";

/** Response bodies kept with each history entry, so an earlier send can be shown again. */
export const MAX_HISTORY_BODY = 32 * 1024;

/** The response as history keeps it: text only, at most MAX_HISTORY_BODY bytes of UTF-8, with a record of what was left out. */
export function historyPreview(response: ResponseResult): { response: ResponseResult; retention: HistoryRetention } {
  // encodeInto stops before a character that does not fit, so `read` never splits one.
  const { read } = new TextEncoder().encodeInto(response.body, new Uint8Array(MAX_HISTORY_BODY));
  return {
    response: textOnly(response, read),
    retention: { bodyCut: read < response.body.length, binaryOmitted: response.bodyBase64 !== undefined },
  };
}

/**
 * An earlier send from history, shown again as a read-only sample. Entries saved before
 * responses were kept (or whose response was dropped to fit storage) still show their
 * status code, with an empty body.
 */
export function historyOutcome(h: HistoryEntry): SendOutcome {
  const request = { method: h.method, url: h.url, headers: [] as [string, string][] };
  const unfilled = h.unfilledPlaceholders?.length ? { unfilledPlaceholders: h.unfilledPlaceholders } : {};
  if (h.response) return { ok: true, request, response: h.response, sentAt: h.sentAt, ...unfilled };
  if (h.status === null) return {
    ok: false,
    request,
    error: h.error ?? "No response came back.",
    durationMs: h.durationMs ?? 0,
    sentAt: h.sentAt,
    ...(h.notSent ? { kind: "invalid", sent: false } : {}),
  };
  return {
    ok: true,
    request,
    response: { status: h.status, statusText: "", headers: [], body: "", sizeBytes: 0, durationMs: h.durationMs ?? 0 },
    sentAt: h.sentAt,
    ...unfilled,
  };
}

/** True when the entry has a status but its response body and headers were not kept. */
export function responseNotKept(h: HistoryEntry): boolean {
  return !h.response && h.status !== null;
}

/** Chip text for a shown send: "Sent 13:41 · 142 ms", plus why parts are missing. */
export function historyLabel(h: HistoryEntry, now: Date = new Date()): string {
  if (h.notSent) return "Not sent";
  const when = whenLabel(h.sentAt, now);
  const time = h.durationMs !== undefined ? ` · ${formatMs(h.durationMs)}` : "";
  return `Sent ${when || "earlier"}${time}${retentionNote(h)}`;
}

function retentionNote(h: HistoryEntry): string {
  if (responseNotKept(h)) return " · response not kept";
  if (!h.response) return "";
  const cut = h.retention ? h.retention.bodyCut : wasCutBeforeRecords(h.response);
  return `${cut ? " · body cut to 32 KB" : ""}${h.retention?.binaryOmitted ? " · binary data not kept" : ""}`;
}

/** Older entries were cut at MAX_HISTORY_BODY characters: only a full body that is smaller than what came back was certainly cut. */
function wasCutBeforeRecords({ body, sizeBytes }: ResponseResult): boolean {
  return body.length === MAX_HISTORY_BODY && sizeBytes > new TextEncoder().encode(body).length;
}

function isRetention(x: unknown): x is HistoryRetention {
  if (!x || typeof x !== "object") return false;
  const r = x as Record<string, unknown>;
  return typeof r.bodyCut === "boolean" && typeof r.binaryOmitted === "boolean";
}

/**
 * History that fits in storage: when `fits` refuses the full list, responses are dropped
 * from the oldest entries first, so the latest sends can still be shown after a restart.
 */
export function fitHistory(history: HistoryEntry[], fits: (h: HistoryEntry[]) => boolean): HistoryEntry[] | null {
  if (fits(history)) return history;
  let list = history;
  for (let i = history.length - 1; i >= 0; i--) {
    if (!list[i].response) continue;
    const { response: _r, ...rest } = list[i];
    list = list.map((h, j) => (j === i ? rest : h));
    if (fits(list)) return list;
  }
  return null;
}

/** Stored history with broken entries dropped, so one bad entry never blanks the app. */
export function cleanHistory(x: unknown): HistoryEntry[] {
  if (!Array.isArray(x)) return [];
  const out: HistoryEntry[] = [];
  for (const e of x) {
    if (!e || typeof e !== "object") continue;
    const h = e as Record<string, unknown>;
    const def = completeRequest(h.def);
    if (typeof h.id !== "string" || typeof h.sentAt !== "string" || !def) continue;
    const response = h.response && typeof h.response === "object" && typeof (h.response as { body?: unknown }).body === "string" && Array.isArray((h.response as { headers?: unknown }).headers) ? h.response : undefined;
    out.push({
      ...(h as unknown as HistoryEntry),
      def,
      method: def.method,
      url: typeof h.url === "string" ? h.url : def.url,
      status: typeof h.status === "number" ? h.status : null,
      response: response as HistoryEntry["response"],
      notSent: h.notSent === true ? true : undefined,
      unfilledPlaceholders: Array.isArray(h.unfilledPlaceholders) && h.unfilledPlaceholders.every((name) => typeof name === "string") ? h.unfilledPlaceholders : undefined,
      retention: isRetention(h.retention) ? h.retention : undefined,
    });
  }
  return out;
}
