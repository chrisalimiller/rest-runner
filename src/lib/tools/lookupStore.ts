import { redactRunForStorage } from "../redactStorage";
import { done, LOOKUPS_BY_TOOL, openDb, result, TOOL_LOOKUPS } from "../testing/testRunStore";
import { base64ToBytes, lossyText, textOnly } from "../responseBody";
import type { ResponseResult } from "../types";
import { isImageResponse } from "./responseValue";
import type { LookupRecord } from "./types";

/** Recent lookups kept for each tool. Older ones are removed. */
export const MAX_LOOKUPS_PER_TOOL = 20;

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

/**
 * The copy that is written to storage: bodies cut to the lookup limit, then secret environment values masked
 * with the same rules as saved runs. The caller keeps showing the live record.
 */
export function lookupForStorage(record: LookupRecord, secrets?: readonly string[]): LookupRecord {
  return redactRunForStorage(trimLookup(record), secrets);
}

/** The ids to remove so only the newest `max` of one tool's lookups stay. */
export function expiredLookupIds(records: readonly Pick<LookupRecord, "id" | "startedAt">[], max = MAX_LOOKUPS_PER_TOOL): string[] {
  return [...records].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(max).map((r) => r.id);
}

/** Every index key of one tool: `[toolId, startedAt]` for any startedAt (an array key sorts after every string). */
function ofTool(toolId: string): IDBKeyRange {
  return IDBKeyRange.bound([toolId], [toolId, []]);
}

/** Newest first. Reads only this tool's lookups, through the tool/time index. */
export async function listLookups(toolId: string): Promise<LookupRecord[]> {
  const db = await openDb();
  const index = db.transaction(TOOL_LOOKUPS).objectStore(TOOL_LOOKUPS).index(LOOKUPS_BY_TOOL);
  const all = await result(index.getAll(ofTool(toolId)) as IDBRequest<LookupRecord[]>);
  // Index order is oldest first with ties by id, the order a filtered getAll gave, so this stable sort orders ties as before.
  return all.map(restoreBodies).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/** The id and startedAt of each of one tool's lookups, read from index keys alone (no bodies). */
function trimLookups(store: IDBObjectStore, toolId: string): void {
  const keys: Pick<LookupRecord, "id" | "startedAt">[] = [];
  const req = store.index(LOOKUPS_BY_TOOL).openKeyCursor(ofTool(toolId));
  req.onsuccess = () => {
    const cursor = req.result;
    if (cursor) {
      keys.push({ id: cursor.primaryKey as string, startedAt: (cursor.key as [string, string])[1] });
      cursor.continue();
    } else {
      for (const id of expiredLookupIds(keys)) store.delete(id);
    }
  };
}

/**
 * Saves a lookup and removes the tool's oldest ones past MAX_LOOKUPS_PER_TOOL, in one transaction that reads only
 * this tool's index keys. With `keepHistory` false (the tool's keep-nothing switch) nothing is written. Returns whether it was saved.
 */
export async function saveLookup(live: LookupRecord, keepHistory = true): Promise<boolean> {
  if (!keepHistory) return false;
  const record = lookupForStorage(live);
  const db = await openDb();
  const tx = db.transaction(TOOL_LOOKUPS, "readwrite");
  const store = tx.objectStore(TOOL_LOOKUPS);
  store.put(record);
  trimLookups(store, record.toolId);
  await done(tx);
  return true;
}

export async function deleteLookups(ids: string[]): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(TOOL_LOOKUPS, "readwrite");
  for (const id of ids) tx.objectStore(TOOL_LOOKUPS).delete(id);
  await done(tx);
}

/** Clear history: removes every saved lookup of one tool (also used when the tool is deleted or set to keep nothing). */
export async function clearLookups(toolId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(TOOL_LOOKUPS, "readwrite");
  const store = tx.objectStore(TOOL_LOOKUPS);
  const req = store.index(LOOKUPS_BY_TOOL).getAllKeys(ofTool(toolId));
  req.onsuccess = () => {
    for (const id of req.result) store.delete(id);
  };
  await done(tx);
}

/** One saved lookup by its id, with its bodies made ready to show (see restoreBodies); undefined when it is not stored. */
export async function getLookup(id: string): Promise<LookupRecord | undefined> {
  const db = await openDb();
  const record = await result(db.transaction(TOOL_LOOKUPS).objectStore(TOOL_LOOKUPS).get(id) as IDBRequest<LookupRecord | undefined>);
  return record ? restoreBodies(record) : undefined;
}
