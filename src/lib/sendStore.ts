import { cleanHistory } from "./history";
import { HISTORY_KEY } from "./redactStorage";
import { listing, OWN_STEP, type RunHead, type RunSummary, type StoredListing } from "./runs/record";
import { appendPieces, deleteRuns, listListings, readRun, runIdsOf } from "./runs/runStore";
import { load } from "./storage";
import type { HistoryEntry } from "./types";

/** The history of sends, in the store of all runs. A send is saved whole, when its answer is in. */

/** How many sends the History lists show. Older ones are under Earlier sends of their request. */
export const MAX_HISTORY = 50;

/** What a list needs of a send. The answer and the script output are read when it is opened. */
function rowOf({ response: _r, preScript: _pre, postScript: _post, ...entry }: HistoryEntry): HistoryEntry {
  return { ...entry, listed: true };
}

function sendListings(head: RunHead): StoredListing[] {
  return head.kind === "send" ? [listing(head.entry.id, OWN_STEP, "send", head.entry.def.id, head.entry.sentAt, rowOf(head.entry))] : [];
}

const rows = async (list: string, limit?: number) => (await listListings(list, limit)).map((l) => l.row as HistoryEntry);

/** The newest sends of any request, newest first. */
export const listSends = () => rows("send", MAX_HISTORY);

/** The sends of one request as far back as they are kept, newest first. */
export const listSendsOf = (requestId: string) => rows(`request:${requestId}`).then((all) => all.filter((e) => e.sentAt));

export async function getSend(id: string): Promise<HistoryEntry | undefined> {
  const saved = await readRun(id);
  return saved?.head.kind === "send" ? saved.head.entry : undefined;
}

export interface SendContext {
  environment?: RunSummary["environment"];
  credentials?: readonly string[];
  /** When its 30 days begin, if not when it was sent. */
  keptFrom?: string;
}

const saving = new Set<Promise<void>>();

export function saveSend(entry: HistoryEntry, kept: SendContext = {}): Promise<void> {
  const save = appendPieces({ head: { kind: "send", entry }, items: [], whole: true, listings: sendListings, ...kept });
  saving.add(save);
  return save.finally(() => saving.delete(save));
}

let moving: Promise<void> | null = null;

/** Earlier versions kept the last 50 sends in local storage. They go there only once all of them are in the store. */
export function moveHistory(): Promise<void> {
  moving ??= (async () => {
    const old = cleanHistory(load<unknown>(HISTORY_KEY, []));
    const keptFrom = new Date().toISOString();
    // The store sorts by time, so two of the same moment, or one whose time can not be read, get a time that keeps the order.
    const taken = new Set<number>();
    let last = Date.now();
    for (const entry of old) {
      const at = Date.parse(entry.sentAt);
      last = Number.isNaN(at) ? last - 1 : at;
      while (taken.has(last)) last--;
      taken.add(last);
      await saveSend({ ...entry, sentAt: new Date(last).toISOString() }, { keptFrom });
    }
    localStorage.removeItem(HISTORY_KEY);
  })().finally(() => (moving = null));
  return moving;
}

/** Removes every send that is not pinned. `undo` brings them back. */
export async function clearSends(): Promise<{ count: number; undo: () => Promise<void> }> {
  // Undo needs every old send in the store. Retry a failed move before removing anything.
  await Promise.all([moveHistory(), Promise.allSettled([...saving])]);
  const ids = await runIdsOf("send");
  const removed = (await Promise.all(ids.map(readRun))).flatMap((r) => (r?.head.kind === "send" && !r.run.pinnedAt ? { entry: r.head.entry, environment: r.run.summary.environment, keptFrom: r.run.keptFrom } : []));
  await deleteRuns(removed.map((r) => r.entry.id), true);
  return {
    count: removed.length,
    undo: async () => {
      for (const { entry, ...kept } of removed) await saveSend(entry, kept);
    },
  };
}
