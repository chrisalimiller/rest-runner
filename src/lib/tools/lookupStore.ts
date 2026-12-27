import { listing, lookupRecord, OWN_STEP, type RunHead, type RunItems, type RunValues, type StoredListing } from "../runs/record";
import { appendPieces, deleteRuns, listListings, readRun, runIdsOf, type SavedRun } from "../runs/runStore";
import { base64ToBytes, lossyText, textOnly } from "../responseBody";
import type { ResponseResult } from "../types";
import { isImageResponse } from "./responseValue";
import type { LookupRecord } from "./types";

/** How many of a tool's lookups its page lists. Older ones stay saved as long as any other run. */
export const LISTED_LOOKUPS = 20;

/** One response body of a saved lookup is cut at this many characters (Requests history keeps its own, smaller limit). */
export const MAX_LOOKUP_BODY = 1024 * 1024;

/** All the response bodies of one saved lookup together stay under this many characters (a call that runs once per item adds up to 25 bodies). */
export const MAX_LOOKUP_BODIES = 8 * 1024 * 1024;

/** What an oldest body is replaced with when a lookup holds too much. */
export const BODY_DROPPED = "(body not kept: this lookup was too large to keep every response)";

function bodySize(res: ResponseResult): number {
  return res.bodyBase64?.length ?? res.body.length;
}

function withoutDerivedText(res: ResponseResult): ResponseResult {
  return res.bodyBase64 === undefined ? res : { ...res, body: "" };
}

function withDerivedText(res: ResponseResult): ResponseResult {
  if (res.bodyBase64 === undefined || res.body !== "") return res;
  try {
    return { ...res, body: lossyText(base64ToBytes(res.bodyBase64)) };
  } catch {
    return dropped(res);
  }
}

export function restoreBodies(record: LookupRecord): LookupRecord {
  const restore = <T extends { response?: ResponseResult }>(item: T): T => (item.response ? { ...item, response: withDerivedText(item.response) } : item);
  return { ...record, results: record.results.map((r) => ({ ...restore(r), ...(r.each ? { each: r.each.map(restore) } : {}) })) };
}

/**
 * Bytes are kept only for an image, the one thing that reads them. Any other body is kept as the text it decodes to:
 * redaction masks text, so a secret in bytes (Latin-1 text, say) would come back whole when the lookup is opened.
 */
function cutBodies<T extends { response?: ResponseResult }>(item: T, maxBody: number): T {
  const res = item.response;
  if (!res) return item;
  const keepsBytes = res.bodyBase64 !== undefined && isImageResponse(res) && !isSvg(res) && bodySize(res) <= maxBody;
  return keepsBytes ? item : { ...item, response: textOnly(res, maxBody) };
}

/** An SVG is text and reads fine without its bytes, so it is stored as text and masked like any other. */
function isSvg(res: ResponseResult): boolean {
  return res.headers.some(([k, v]) => k.toLowerCase() === "content-type" && /svg/i.test(v));
}

function dropped(res: ResponseResult): ResponseResult {
  return { ...textOnly(res, 0), body: BODY_DROPPED };
}

/**
 * Cuts response bodies to MAX_LOOKUP_BODY (1 MB), each item of a per-item call too, and keeps bytes only for images.
 * When the bodies of the whole lookup are still more than `maxTotal`, the oldest bodies (by when they were sent) are dropped first.
 */
export function trimLookup(record: LookupRecord, maxBody = MAX_LOOKUP_BODY, maxTotal = MAX_LOOKUP_BODIES): LookupRecord {
  const results = record.results.map((r) => {
    const cut = cutBodies(r, maxBody);
    return cut.each ? { ...cut, each: cut.each.map((e) => cutBodies(e, maxBody)) } : cut;
  });
  const refs: { at: string; size: number; drop: () => void }[] = [];
  const out = results.map((r) => {
    const copy = { ...r, ...(r.each ? { each: r.each.map((e) => ({ ...e })) } : {}) };
    if (copy.response) {
      const res = (copy.response = withoutDerivedText(copy.response));
      refs.push({ at: copy.sentAt ?? record.startedAt, size: bodySize(res), drop: () => (copy.response = dropped(res)) });
    }
    copy.each?.forEach((e) => {
      const res = e.response && (e.response = withoutDerivedText(e.response));
      if (res) refs.push({ at: e.sentAt ?? copy.sentAt ?? record.startedAt, size: bodySize(res), drop: () => (e.response = dropped(res)) });
    });
    return copy;
  });
  let total = refs.reduce((n, r) => n + r.size, 0);
  if (total > maxTotal) {
    for (const r of [...refs].sort((a, b) => a.at.localeCompare(b.at))) {
      if (total <= maxTotal) break;
      r.drop();
      total -= r.size - BODY_DROPPED.length;
    }
  }
  return { ...record, results: out };
}

/** The newest LISTED_LOOKUPS, newest first. */
export async function listLookups(toolId: string): Promise<LookupRecord[]> {
  // One of them can be running, and is not listed until it ends.
  const listed = await listListings(`tool:${toolId}`, LISTED_LOOKUPS + 1);
  return (await Promise.all(listed.map((l) => getLookup(l.runId)))).flatMap((r) => r ?? []).slice(0, LISTED_LOOKUPS);
}

/** How many lookups `clearLookups` would find. */
export async function countLookups(toolId: string): Promise<number> {
  return (await runIdsOf(`tool:${toolId}`)).length;
}

export function lookupListings(head: RunHead): StoredListing[] {
  return head.kind === "lookup" ? [listing(head.run.id, OWN_STEP, "lookup", head.run.toolId, head.run.startedAt)] : [];
}

/** With `keepHistory` false (the tool's keep-nothing switch) nothing is written. Returns whether it was saved. */
export async function saveLookup(live: LookupRecord, keepHistory = true, environment?: RunValues): Promise<boolean> {
  if (!keepHistory) return false;
  const record = trimLookup(live);
  await appendPieces({
    ...lookupRecord(record),
    environment,
    whole: true,
    listings: lookupListings,
    // A sample can be older than runs are kept. Its days begin with the import.
    ...(record.sample ? { keptFrom: new Date().toISOString() } : {}),
  });
  return true;
}

export async function deleteLookups(ids: string[]): Promise<void> {
  await deleteRuns(ids);
}

/** Removes the saved lookups of one tool, or those that started up to `upTo` (also used when the tool is deleted or set to keep nothing). Pinned ones stay. */
export async function clearLookups(toolId: string, upTo?: string): Promise<void> {
  await deleteRuns(await runIdsOf(`tool:${toolId}`, upTo), true);
}

export function lookupFromSaved(saved: SavedRun | undefined, allowRunning = false): LookupRecord | undefined {
  if (saved?.head.kind !== "lookup") return undefined;
  const { state } = saved.run.summary;
  if (!allowRunning && state.at === "running") return undefined;
  const { withheld = [], ...run } = saved.head.run;
  // An input that was not kept is empty, so that it is typed again and no mask is sent.
  const inputs = { ...run.inputs, ...Object.fromEntries(withheld.map((name) => [name, ""])) };
  return restoreBodies({ ...run, inputs, results: saved.items as RunItems["lookup"][], ...(state.at === "broken" ? { broken: state.error } : {}) });
}

/** One saved lookup by its id, with its bodies made ready to show (see restoreBodies); undefined when it is not stored, or still runs. */
export async function getLookup(id: string): Promise<LookupRecord | undefined> {
  return lookupFromSaved(await readRun(id));
}
