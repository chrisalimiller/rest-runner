import type { CaptureCell, CaptureRule } from "../capture";
import { allOrNothing, done, isFull, openDatabase, result } from "../idb";
import { knownSecrets, redactRunForStorage, rememberSecrets, SecretFinder, sentCredentials, usableSecrets, withEncodedForms, withhold } from "../redactStorage";
import { withCaptureColumn, type RunEntry } from "../run";
import { beforeSecretsAreSaved, hydrationEpoch, isHydrated, keychainAnswered, secretChanges, subscribe } from "../secretStore";
import { maskSecrets } from "../secrets";
import type { HistoryEntry, SendOutcome } from "../types";
import { itemListOf, OWN_STEP, runIdOf, summarize, verdictOf, type RunCut, type KeyedItem, type RunCounts, type RunHead, type RunItem, type RunItems, type RunKind, type RunState, type RunSummary, type StoredListing, type StoredPiece, type StoredRun } from "./record";
import { ALL_STORES, BY_LIST, BY_MASK, BY_PIN, BY_START, BY_STATE, deleteRunIn, LISTINGS, MASK_RULES, MASK_VERSION, META, overLimits, pause, PENDING_DELETES, pinned, PIECES, removable, removeCandidates, removeInBatches, RUN_LIMITS, RUNS, RUNS_DB, RUNS_DB_VERSION, upgradeRuns, type Candidate, type RunLimits } from "./trim";

/**
 * Every saved run of every kind, in one IndexedDB database. Only one copy of the app runs (see src-tauri/src/lib.rs),
 * so nothing here guards against another writer.
 */

/** Items are written when this many bytes wait, or after this long. An app that closes loses at most that. */
const PIECE_BYTES = 1024 * 1024;
const FLUSH_MS = 2000;
const PAGE = 500;
/** Goes up when masking covers more than before. 2: images are rebuilt. */
const RULES = 2;
/** Masking again lets the page draw after this long. */
const BUSY_MS = 10;
/** How long the secrets must stay unchanged before saved runs are masked again: a value being typed must not mask its first half everywhere. */
const SECRETS_SETTLE_MS = 10_000;

const CLOSED = "The app closed during this run. The last results may be missing.";
const FULL = "there is no room left for it on this computer.";
/** Legacy localStorage key retained only to recover pending deletes created before the IndexedDB journal existed. */
export const PENDING_DELETES_KEY = "rest-runner.pending-run-deletes";

interface PendingClearRule {
  list?: string;
  /** Legacy cutoff from pre-fix localStorage entries. New operations always persist exact run IDs. */
  before: string;
  keep: string[];
}

export interface PendingDeleteEntry {
  token: string;
  ids?: string[];
  clear?: PendingClearRule;
  keepPinned?: boolean;
  listing?: [string, number];
}

let pendingTokenSeq = 1;
const nextPendingToken = () => `del-${Date.now()}-${pendingTokenSeq++}`;

const LEGACY_IMPORTED = "legacy-pending-deletes-imported";

async function putPendingDelete(db: IDBDatabase, entry: PendingDeleteEntry): Promise<void> {
  const tx = db.transaction(PENDING_DELETES, "readwrite");
  tx.objectStore(PENDING_DELETES).put(entry);
  await done(tx);
}

async function removePendingDelete(db: IDBDatabase, token: string): Promise<void> {
  const tx = db.transaction(PENDING_DELETES, "readwrite");
  tx.objectStore(PENDING_DELETES).delete(token);
  await done(tx);
}

async function deleteChunked(db: IDBDatabase, ids: readonly string[], keepPinned: boolean, removed: string[] = []): Promise<string[]> {
  for (let i = 0; i < ids.length; i += PAGE) {
    const chunk = ids.slice(i, i + PAGE);
    const tx = db.transaction(ALL_STORES, "readwrite");
    const committed = done(tx);
    const batch: string[] = [];
    const remove = (id: string) => {
      try {
        deleteRunIn(tx, id);
        batch.push(id);
        return true;
      } catch {
        // Roll back earlier requests in this chunk and let the caller handle the rejected transaction.
        tx.abort();
        return false;
      }
    };
    for (const id of chunk) {
      if (!keepPinned) {
        if (!remove(id)) break;
      } else {
        const req = tx.objectStore(RUNS).get(id) as IDBRequest<StoredRun | undefined>;
        req.onsuccess = () => {
          if (req.result && !req.result.pinnedAt) remove(id);
        };
      }
    }
    await committed;
    removed.push(...batch);
  }
  return removed;
}

async function clearedIds(db: IDBDatabase, { list, before, keep }: PendingClearRule): Promise<string[]> {
  const listed = list ? new Set(await runIdsOf(list, [], db)) : null;
  const kept = new Set(keep);
  const ids: string[] = [];
  for (let after: string | undefined; ; ) {
    const range = after === undefined ? null : IDBKeyRange.lowerBound(after, true);
    const page = await result(db.transaction(RUNS).objectStore(RUNS).getAll(range, PAGE) as IDBRequest<StoredRun[]>);
    for (const run of page) if (run.savedAt <= before && !kept.has(run.id) && (!listed || listed.has(run.id))) ids.push(run.id);
    if (page.length < PAGE) return ids;
    after = page[page.length - 1].id;
  }
}

async function drainLegacyLocalStorageDeletes(db: IDBDatabase): Promise<void> {
  const raw = localStorage.getItem(PENDING_DELETES_KEY);
  if (!raw) return;
  const imported = await result(db.transaction(META).objectStore(META).get(LEGACY_IMPORTED) as IDBRequest<string | undefined>);
  if (imported !== raw) {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("Invalid legacy pending deletions");
    const entries: PendingDeleteEntry[] = [];
    for (const entry of parsed as PendingDeleteEntry[]) {
      if (!entry || typeof entry.token !== "string") throw new Error("Invalid legacy pending deletion");
      if (entry.listing) entries.push({ token: nextPendingToken(), listing: entry.listing });
      if (entry.clear) entries.push({ token: nextPendingToken(), ids: await clearedIds(db, entry.clear), keepPinned: entry.keepPinned !== false });
      if (entry.ids?.length) entries.push({ token: nextPendingToken(), ids: entry.ids, keepPinned: Boolean(entry.keepPinned) });
    }
    // The snapshot and receipt must commit together before any deletion or cleanup.
    const tx = db.transaction([META, PENDING_DELETES], "readwrite");
    await allOrNothing(tx, async () => {
      for (const entry of entries) tx.objectStore(PENDING_DELETES).put(entry);
      tx.objectStore(META).put(raw, LEGACY_IMPORTED);
    });
  }
  try { localStorage.removeItem(PENDING_DELETES_KEY); } catch { /* receipt prevents replay */ }
}

async function drainPendingDeletes(db: IDBDatabase): Promise<void> {
  await drainLegacyLocalStorageDeletes(db);
  const pending = await result(db.transaction(PENDING_DELETES).objectStore(PENDING_DELETES).getAll() as IDBRequest<PendingDeleteEntry[]>);
  if (pending.length === 0) return;
  for (const entry of pending) {
    if (entry.listing) {
      const tx = db.transaction([LISTINGS, PENDING_DELETES], "readwrite");
      tx.objectStore(LISTINGS).delete(entry.listing);
      tx.objectStore(PENDING_DELETES).delete(entry.token);
      await done(tx);
      continue;
    }
    if (entry.clear) await deleteChunked(db, await clearedIds(db, entry.clear), entry.keepPinned !== false);
    if (entry.ids?.length) {
      await deleteChunked(db, entry.ids, Boolean(entry.keepPinned));
    }
    await removePendingDelete(db, entry.token);
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;
let recovered = false;

/**
 * The version of the secret list. Every piece notes the one it was masked with. It is kept beside the runs, so both are
 * saved or neither is: what the database had when the app started, plus the changes since.
 */
let versionAtStart = 1;
let versionSaved = 0;
const maskVersion = () => versionAtStart + secretChanges();
const putVersion = (tx: IDBTransaction) => void tx.objectStore(META).put(maskVersion(), MASK_VERSION);

/** A secret reaches the keychain only after this, so the next start knows that older runs need masking again. */
async function saveVersion(): Promise<void> {
  const db = await openRuns();
  const version = maskVersion();
  if (version <= versionSaved) return;
  const tx = db.transaction(META, "readwrite");
  putVersion(tx);
  await done(tx);
  versionSaved = version;
}
beforeSecretsAreSaved(saveVersion);

function openRuns(): Promise<IDBDatabase> {
  dbPromise ??= openDatabase(indexedDB, RUNS_DB, RUNS_DB_VERSION, upgradeRuns, () => (dbPromise = null))
    .then(async (db) => {
      try {
        if (!recovered) {
          versionAtStart = versionSaved = await startingVersion(db);
          await markBroken(db);
          await drainPendingDeletes(db);
        }
      } catch (error) {
        db.close();
        throw error;
      }
      recovered = true;
      return db;
    })
    .catch((e) => {
      dbPromise = null;
      throw e;
    });
  return dbPromise;
}

/**
 * The version of the secret list as saved. When what masking does has changed since, it goes up by one, so that the
 * scrub masks every piece saved before again, and goes on where it stopped if the app closes.
 */
async function startingVersion(db: IDBDatabase): Promise<number> {
  const meta = db.transaction(META).objectStore(META);
  const [saved = 1, rules] = await Promise.all([result(meta.get(MASK_VERSION) as IDBRequest<number | undefined>), result(meta.get(MASK_RULES) as IDBRequest<number | undefined>)]);
  if (rules === RULES) return saved;
  const tx = db.transaction(META, "readwrite");
  // A full disk must not keep the saved runs from opening. The next start then does this again.
  await allOrNothing(tx, async () => {
    tx.objectStore(META).put(saved + 1, MASK_VERSION);
    tx.objectStore(META).put(RULES, MASK_RULES);
  }).catch(() => {});
  return saved + 1;
}

/** Nothing can be running yet when the database opens for the first time, so a run that says so was cut off. */
async function markBroken(db: IDBDatabase): Promise<void> {
  const tx = db.transaction([RUNS, LISTINGS], "readwrite");
  const store = tx.objectStore(RUNS);
  const committed = done(tx);
  const cut = await result(store.index(BY_STATE).getAll("running") as IDBRequest<StoredRun[]>);
  for (const run of cut) {
    store.put({ ...run, summary: { ...run.summary, state: { at: "broken", finishedAt: run.savedAt, error: CLOSED } }, ...(run.pinnedAt ? {} : { trimAt: run.keptFrom }) } satisfies StoredRun);
    const own = tx.objectStore(LISTINGS).get([run.id, OWN_STEP]) as IDBRequest<StoredListing | undefined>;
    own.onsuccess = () => {
      if (!own.result?.row) return;
      const { running: _over, ...row } = own.result.row as RunCut;
      tx.objectStore(LISTINGS).put({ ...own.result, row: { ...row, finishedAt: run.savedAt, broken: CLOSED } } satisfies StoredListing);
    };
  }
  await committed;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const encode = (value: unknown) => encoder.encode(JSON.stringify(value));
const decode = <T,>(piece: StoredPiece) => JSON.parse(decoder.decode(piece.json)) as T;

interface Needles {
  /** The names under which the run's requests send an API key. */
  keyNames: ReadonlySet<string>;
  /** From the secret store. A request as it was typed has only these masked. */
  known: readonly string[];
  /** What this run sent, in the form it was sent. There is one for each row of some runs, so each part is searched for them. */
  sent: SecretFinder;
}

function needlesFor(sent = new SecretFinder(), keyNames: ReadonlySet<string> = new Set()): Needles {
  return { keyNames, known: withEncodedForms(knownSecrets()), sent };
}

/** What to mask in one part of a run: every known secret, and every credential of the run that is in it. */
function secretsFor(part: unknown, needles: Needles): readonly string[] {
  const found = needles.sent.find(JSON.stringify(part) ?? "");
  return found.length ? usableSecrets([...needles.known, ...found]) : needles.known;
}

function maskItem(kind: RunKind, item: RunItem, needles: Needles): RunItem {
  // An API key name learned since this item was saved shows credentials in it that were not looked for.
  needles.sent.add(sentCredentials(item, new Set(needles.keyNames)));
  const secrets = secretsFor(item, needles);
  if (kind === "csv") {
    const entry = item as RunItems["csv"];
    const { values, withheld } = withhold(entry.vars, secrets, entry.withheld);
    item = { ...entry, vars: values, ...(withheld.length ? { withheld } : {}) };
  }
  return redactRunForStorage(item, secrets, needles.known);
}

function maskHead(head: RunHead, needles: Needles): { head: RunHead; definitionMasked: boolean } {
  const secrets = secretsFor(head, needles);
  // The request stays as typed, as in the history.
  if (head.kind === "send" && head.entry.inputs) {
    const { values, withheld } = withhold(head.entry.inputs, secrets, head.entry.withheld);
    head = { kind: "send", entry: { ...head.entry, inputs: values, ...(withheld.length ? { withheld } : {}) } };
  }
  if (head.kind === "send") return { head: { kind: "send", entry: { ...redactRunForStorage({ ...head.entry, def: null }, secrets), def: head.entry.def } }, definitionMasked: false };
  if (head.kind === "lookup") {
    const { values, withheld } = withhold(head.run.inputs, secrets, head.run.withheld);
    head = { ...head, run: { ...head.run, inputs: values, ...(withheld.length ? { withheld } : {}) } };
  }
  const masked = redactRunForStorage(head, secrets, needles.known);
  const definition = (h: RunHead) => JSON.stringify(h.kind === "csv" ? h.run.request : h.kind === "suite" ? h.run.suite : h.kind === "flow" ? h.run.flow : null);
  return { head: masked, definitionMasked: definition(masked) !== definition(head) };
}

function maskSummary(summary: RunSummary, needles: Needles): RunSummary {
  const secrets = secretsFor(summary, needles);
  const environment = summary.environment.values ? { ...summary.environment, ...withhold(summary.environment.values, secrets, summary.environment.withheld) } : summary.environment;
  return redactRunForStorage({ ...summary, environment }, secrets);
}

const maskAgain = (value: string, needles: Needles) => maskSecrets(value, secretsFor(value, needles));

/** Packs whole items, masked before, into pieces of up to PIECE_BYTES, or one larger item. */
function pack(items: readonly KeyedItem[]): { json: Uint8Array; count: number }[] {
  const pieces: { json: Uint8Array; count: number }[] = [];
  let parts: Uint8Array[] = [];
  let size = 0;
  const close = () => {
    if (!parts.length) return;
    const out = new Uint8Array(size + 1);
    let at = 0;
    for (const part of parts) {
      out[at++] = at === 1 ? 0x5b : 0x2c; // "[" before the first item, "," before the others
      out.set(part, at);
      at += part.length;
    }
    out[at] = 0x5d; // "]"
    pieces.push({ json: out, count: parts.length });
    parts = [];
    size = 0;
  };
  for (const item of items) {
    const part = encode(item);
    if (size && size + part.length > PIECE_BYTES) close();
    parts.push(part);
    size += part.length + 1;
  }
  close();
  return pieces;
}

interface Append {
  head: RunHead;
  items: readonly KeyedItem[];
  /** Left out: as the head says it ended. */
  state?: RunState;
  counts?: RunCounts;
  environment?: RunSummary["environment"];
  /** A single send keeps no request headers. Use their resolved credentials only for masking. */
  credentials?: readonly string[];
  /** The whole run at once: takes the place of what is stored under its id. */
  whole?: true;
  /** The run was saved before. When it was deleted since, nothing is written, or it would come back without its first items. */
  continues?: true;
  /** The rows for the lists of Requests, Testing and Flows, from the masked data. A running run's row says so. */
  listings: (head: RunHead, items: RunItem[], summary: RunSummary) => StoredListing[];
  /** When its 30 days begin, if not at its start. */
  keptFrom?: string;
}

/**
 * What was written for a running run, as it was before masking, wherever masking changed it. A credential learned later
 * may reach across what is a mask by now, so such a part is masked again from this, not from what is stored.
 */
interface Originals {
  /** The items of a piece as JSON, by its place. */
  pieces: Map<number, string>;
  /** The row of a listing, by its step. */
  rows: Map<number, unknown>;
  cause?: string;
}

/** What each running run has sent so far: the credentials, the search for them, the names under which it sends an API key, and what was masked. */
const sentBy = new Map<string, { used: ReadonlySet<string>; finder: SecretFinder; keyNames: ReadonlySet<string>; originals: Originals }>();

/** The only writer of new run data: everything a run stores is masked here. All of it is written, or nothing. */
export async function appendPieces(append: Append): Promise<void> {
  const db = await openRuns();
  // Until the keychain has answered, nobody knows what to mask, so the data waits in memory.
  await keychainAnswered();
  const maskedAt = isHydrated() ? maskVersion() : 0;
  const raw = append.items.map((i) => i.item);
  const id = runIdOf(append.head);
  const before = sentBy.get(id) ?? { used: new Set<string>(), finder: new SecretFinder(), keyNames: new Set<string>(), originals: { pieces: new Map(), rows: new Map() } as Originals };
  const { originals } = before;
  const keyNames = new Set(before.keyNames);
  const typed = [...sentCredentials(append.head, keyNames), ...(append.credentials ?? [])];
  const used = new Set([...before.used, ...typed, ...sentCredentials(raw, keyNames)]);
  const added = [...used].filter((c) => !before.used.has(c));
  const { finder } = before;
  finder.add(added);
  const needles = needlesFor(finder, keyNames);
  const { head, definitionMasked } = maskHead(append.head, needles);
  const items = append.items.map(({ key, item }) => ({ key, item: maskItem(append.head.kind, item, needles) }));
  const plain = items.map((i) => i.item);
  const summary = maskSummary(
    { ...summarize(head, plain), ...(append.state ? { state: append.state } : {}), ...(append.counts ? { counts: append.counts } : {}), ...(append.environment ? { environment: append.environment } : {}), ...(definitionMasked ? { definitionMasked } : {}) },
    needles,
  );
  const listings = append.listings(head, plain, summary);
  const unmasked: RunSummary = { ...summarize(append.head, raw), ...(append.state ? { state: append.state } : {}), ...(append.counts ? { counts: append.counts } : {}), ...(append.environment ? { environment: append.environment } : {}) };
  const rawRows = append.listings(append.head, raw, unmasked);
  const keptFrom = append.keptFrom ?? summary.startedAt;
  const headJson = encode(head);
  const packed = pack(items);
  let from = 0;
  const packedFrom = packed.map(({ json, count }) => {
    const original = JSON.stringify(append.items.slice(from, (from += count)));
    return { json, original: original === decoder.decode(json) ? undefined : original };
  });
  const running = summary.state.at === "running";
  // An earlier piece may show a credential that only this one tells apart. It is masked there before this piece is saved.
  // Only what is new is looked for: searching all of them again in each piece took 11 s in a run with 30 tokens.
  if (!append.whole && added.length) await maskRun(db, id, maskedAt, needles, keyNames.size > before.keyNames.size ? "every" : added);

  /** The places the new pieces got, for those that masking changed. */
  let written: [number, string][] = [];
  const write = async (remove: readonly Candidate[]) => {
    const tx = db.transaction([...ALL_STORES, META], "readwrite");
    let evicted: string[] = [];
    await allOrNothing(tx, async () => {
      written = [];
      putVersion(tx);
      const runs = tx.objectStore(RUNS);
      const stored = await result(runs.get(id) as IDBRequest<StoredRun | undefined>);
      if (append.continues && !stored) return;
      evicted = await removeCandidates(tx, remove);
      if (append.whole) deleteRunIn(tx, id);
      const before = append.whole ? undefined : stored;
      let seq = before?.nextSeq ?? 1;
      const pieces = tx.objectStore(PIECES);
      pieces.put({ runId: id, seq: 0, json: headJson, maskedAt } satisfies StoredPiece);
      for (const { json, original } of packedFrom) {
        if (original !== undefined) written.push([seq, original]);
        pieces.put({ runId: id, seq: seq++, json, maskedAt } satisfies StoredPiece);
      }
      for (const l of listings) tx.objectStore(LISTINGS).put(l);
      runs.put({
        id,
        summary: { ...summary, ...(before?.summary.cause ? { cause: maskAgain(originals.cause ?? before.summary.cause, needles) } : {}) },
        startedAt: summary.startedAt,
        bytes: (before ? before.bytes - before.headBytes : 0) + headJson.byteLength + packed.reduce((n, p) => n + p.json.byteLength, 0),
        headBytes: headJson.byteLength,
        nextSeq: seq,
        savedAt: new Date().toISOString(),
        maskedAt: Math.min(maskedAt, before?.maskedAt ?? maskedAt),
        keptFrom,
        ...(stored?.pinnedAt ? { pinnedAt: stored.pinnedAt } : running ? {} : { trimAt: keptFrom }),
      } satisfies StoredRun);
    });
    return evicted;
  };

  let evicted: string[] = [];
  try {
    await write([]);
  } catch (e) {
    if (!isFull(e)) throw e;
    const old = (await removable(db)).filter((c) => c.id !== id);
    try {
      // The oldest tenth goes only if the new run gets its place.
      evicted = await write(old.slice(0, Math.ceil(old.length / 10)));
    } catch (again) {
      throw isFull(again) ? new Error(FULL) : again;
    }
  }
  if (evicted.length) changed(evicted);
  for (const [seq, original] of written) originals.pieces.set(seq, original);
  for (const { step, row } of rawRows) if (JSON.stringify(row) !== JSON.stringify(listings.find((l) => l.step === step)?.row)) originals.rows.set(step, row);
  originals.cause ??= unmasked.cause;
  if (running) sentBy.set(id, { used, finder, keyNames, originals });
  else {
    sentBy.delete(id);
    void trimRuns().catch(() => {});
  }
}

/**
 * Adds a column to a saved CSV run. It reads and writes in one transaction, so a run that was deleted stays deleted.
 * `outcomes` are the run's answers as they came, by row: the saved ones may be cut. They show which credentials the run
 * sent, and the new cells are masked with those and with every secret known in this session. The rest is stored as it was.
 * A row that is not among `outcomes` is read from its saved answer. Returns the new cells by row.
 */
export async function addRunColumn(id: string, rule: CaptureRule, outcomes: ReadonlyMap<number, SendOutcome>): Promise<Map<number, CaptureCell>> {
  const cells = new Map<number, CaptureCell>();
  const db = await openRuns();
  await keychainAnswered();
  const tx = db.transaction([RUNS, PIECES], "readwrite");
  const runs = tx.objectStore(RUNS);
  const pieces = tx.objectStore(PIECES);
  const add = async () => {
    const run = await result(runs.get(id) as IDBRequest<StoredRun | undefined>);
    const first = await result(pieces.get([id, 0]) as IDBRequest<StoredPiece | undefined>);
    const head = first && decode<RunHead>(first);
    if (!run || !first || head?.kind !== "csv") return;
    const maskedAt = isHydrated() ? maskVersion() : 0;
    const keyNames = new Set<string>();
    const typed = sentCredentials(head, keyNames);
    const used = new Set([...typed, ...sentCredentials([...outcomes.values()], keyNames)]);
    const finder = new SecretFinder();
    finder.add(used);
    const needles = needlesFor(finder, keyNames);
    // A cell holds a value as it is read out of the answer's JSON, so that is searched too.
    // It can also hold a number that is equal to a credential and spelled another way.
    const secretsOf = (outcome: SendOutcome) => {
      const body = outcome.ok ? parsedBody(outcome.response.body) : null;
      return usableSecrets([...secretsFor([outcome, body], needles), ...finder.equalTo(body)]);
    };
    const widen = (entries: RunEntry[]) => withCaptureColumn({ ...head.run, entries }, rule, outcomes, secretsOf);
    const { capture } = widen([]);
    if (capture === head.run.capture) {
      // It has this column, perhaps from before it was taken off the screen.
      const at = capture?.columns.findIndex((c) => c.ruleId === rule.id) ?? -1;
      for (let seq = 1; at >= 0 && seq < run.nextSeq; seq++)
        for (const { item } of decode<{ item: RunEntry }[]>(await result(pieces.get([id, seq]) as IDBRequest<StoredPiece>))) if (item.captures?.[at]) cells.set(item.index, item.captures[at]);
      return;
    }

    // The rest of a piece keeps its older mask, so its version stays too.
    const put = (piece: StoredPiece, value: unknown) => {
      const json = encode(value);
      pieces.put({ ...piece, json, maskedAt: Math.min(piece.maskedAt, maskedAt) } satisfies StoredPiece);
      return json.byteLength;
    };
    const headBytes = put(first, { ...head, run: { ...head.run, capture: redactRunForStorage(capture, secretsFor(capture, needles)) } } satisfies RunHead);
    let bytes = headBytes;
    for (let seq = 1; seq < run.nextSeq; seq++) {
      const piece = await result(pieces.get([id, seq]) as IDBRequest<StoredPiece>);
      const items = decode<{ key: string; item: RunEntry }[]>(piece);
      const { entries } = widen(items.map((i) => i.item));
      for (const { index, captures } of entries) cells.set(index, captures![captures!.length - 1]);
      bytes += put(piece, items.map(({ key }, i) => ({ key, item: entries[i] })));
    }
    runs.put({ ...run, bytes, headBytes, maskedAt: Math.min(run.maskedAt, maskedAt) } satisfies StoredRun);
  };
  await allOrNothing(tx, add).catch((e) => {
    throw isFull(e) ? new Error(FULL) : e;
  });
  return cells;
}

function parsedBody(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

export class RunWriter {
  private waiting: KeyedItem[] = [];
  private bytes = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private last: Promise<void>;
  private saved = false;

  /** Saves the run as running at once. `head` is what is known at the start, its end as if it were stopped now. */
  constructor(
    private head: RunHead,
    private counts: RunCounts,
    private readonly options: Pick<Append, "listings" | "environment">,
    /** These items are in the database now. */
    private readonly onStored: (keys: string[]) => void = () => {},
  ) {
    rememberSecrets();
    // Every write carries the head, so a later one makes up for a failed one, and `finish` reports what stays wrong.
    this.last = this.write({ at: "running" }).catch(() => {});
  }

  /** `counts` is how far the run is with this item. */
  add(item: KeyedItem, counts: RunCounts, head?: RunHead): void {
    this.waiting.push(item);
    if (head) this.head = head;
    this.counts = counts;
    this.bytes += encode(item).byteLength + 1;
    if (this.bytes >= PIECE_BYTES) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), FLUSH_MS);
  }

  /** Rejects when the run could not be saved whole. What was written before stays. */
  async finish(head: RunHead, state?: RunState): Promise<void> {
    this.head = head;
    clearTimeout(this.timer);
    await this.last;
    await this.write(state);
  }

  /** Drops what waits. Resolves when nothing more is being written, so that the whole run can take the place of its parts. */
  async discard(): Promise<void> {
    clearTimeout(this.timer);
    this.waiting = [];
    await this.last;
  }

  private flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.last = this.last.then(() => this.write({ at: "running" })).catch(() => {});
  }

  private async write(state?: RunState): Promise<void> {
    const items = this.waiting;
    this.waiting = [];
    this.bytes = 0;
    try {
      await appendPieces({ ...this.options, head: this.head, items, state, ...(state && state.at !== "ended" ? { counts: this.counts } : {}), ...(this.saved ? { continues: true } : {}) });
      this.saved = true;
      this.onStored(items.map((i) => i.key));
    } catch (e) {
      this.waiting = [...items, ...this.waiting];
      throw e;
    }
  }
}

export interface SavedRun {
  run: StoredRun;
  head: RunHead;
  items: RunItem[];
}

export async function getStoredRun(id: string): Promise<StoredRun | undefined> {
  const db = await openRuns();
  return result(db.transaction(RUNS).objectStore(RUNS).get(id) as IDBRequest<StoredRun | undefined>);
}

export async function readRun(id: string): Promise<SavedRun | undefined> {
  const db = await openRuns();
  const tx = db.transaction([RUNS, PIECES]);
  const [run, pieces] = await Promise.all([
    result(tx.objectStore(RUNS).get(id) as IDBRequest<StoredRun | undefined>),
    result(tx.objectStore(PIECES).getAll(IDBKeyRange.bound([id], [id, []])) as IDBRequest<StoredPiece[]>),
  ]);
  if (!run || !pieces.length) return undefined;
  const items = new Map<string, RunItem>();
  for (const piece of pieces.slice(1)) for (const { key, item } of decode<KeyedItem[]>(piece)) items.set(key, item);
  return { run, head: decode<RunHead>(pieces[0]), items: [...items.values()] };
}

/** One item of a run, read piece by piece so that a large run is not in memory as a whole. */
export async function readRunItem(id: string, key: string): Promise<RunItem | undefined> {
  const db = await openRuns();
  for (let seq = 1; ; seq++) {
    const piece = await result(db.transaction(PIECES).objectStore(PIECES).get([id, seq]) as IDBRequest<StoredPiece | undefined>);
    if (!piece) return undefined;
    const found = decode<KeyedItem[]>(piece).find((i) => i.key === key);
    if (found) return found.item;
  }
}

/** Up to `limit` records of an index, the last key first. */
function newest<T>(source: IDBIndex, range: IDBKeyRange | null, limit: number, visible: (record: T) => boolean): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const found: T[] = [];
    const req = source.openCursor(range, "prev");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return resolve(found);
      const record = cursor.value as T;
      if (visible(record)) found.push(record);
      if (found.length < limit) cursor.continue();
      else resolve(found);
    };
  });
}

/** One page of all runs, newest first. Go on with `after`: the last run of the page before. */
export async function listRunPage(after?: Pick<StoredRun, "startedAt" | "id">, limit = PAGE): Promise<StoredRun[]> {
  const db = await openRuns();
  const range = after ? IDBKeyRange.upperBound([after.startedAt, after.id], true) : null;
  return newest<StoredRun>(db.transaction(RUNS).objectStore(RUNS).index(BY_START), range, limit, (r) => !clearing.has(r.id));
}

function collectFromList(
  db: IDBDatabase,
  range: IDBKeyRange,
  accept: (run: StoredRun) => boolean,
  limit: number,
): Promise<StoredRun[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([LISTINGS, RUNS]);
    const listings = tx.objectStore(LISTINGS).index(BY_LIST);
    const runs = tx.objectStore(RUNS);
    const found: StoredRun[] = [];
    const seen = new Set<string>();
    const req = listings.openCursor(range, "prev");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return resolve(found);
      const l = cursor.value as StoredListing;
      if (l.step !== OWN_STEP || clearing.has(l.runId) || seen.has(l.runId)) {
        cursor.continue();
        return;
      }
      seen.add(l.runId);
      const getReq = runs.get(l.runId) as IDBRequest<StoredRun | undefined>;
      getReq.onerror = () => reject(getReq.error);
      getReq.onsuccess = () => {
        if (getReq.result && accept(getReq.result)) found.push(getReq.result);
        if (found.length < limit) cursor.continue();
        else resolve(found);
      };
    };
  });
}

/** One page of saved runs of a single kind, newest first, reading through the list index without scanning other kinds. */
export async function listRunPageByKind(kind: RunKind, after?: Pick<StoredRun, "startedAt" | "id">, limit = PAGE): Promise<StoredRun[]> {
  const db = await openRuns();
  const upper: [string, ...unknown[]] = after ? [kind, after.startedAt, after.id, OWN_STEP] : [kind, []];
  const range = IDBKeyRange.bound([kind], upper, false, !!after);
  return collectFromList(db, range, (r) => r.summary.subject.kind === kind, limit);
}

/** Pinned runs, newest start first, read through the pin index without scanning unpinned runs. */
export async function listPinnedRuns(limit = PAGE): Promise<StoredRun[]> {
  const db = await openRuns();
  const rows = await newest<StoredRun>(db.transaction(RUNS).objectStore(RUNS).index(BY_PIN), null, limit, (r) => !clearing.has(r.id));
  return rows.sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id));
}

/** O(1) count of pinned runs through the pin index, without scanning unpinned runs. */
export async function countPinnedRuns(): Promise<number> {
  const db = await openRuns();
  const total = await result(db.transaction(RUNS).objectStore(RUNS).index(BY_PIN).count());
  if (clearing.size === 0) return total;
  const hiddenPinned = (await pinned(db)).filter((c) => clearing.has(c.id)).length;
  return Math.max(0, total - hiddenPinned);
}

/**
 * Sends with this method and URL, newest first. A send of no saved request is on no list of its own, so this reads all
 * sends, page by page, until `enough` of them are found or they are older than `since`.
 */
async function sendsOf({ method, url }: { method: string; url: string }, enough: number, since: string, accept: (run: StoredRun) => boolean, after?: Pick<StoredRun, "startedAt" | "id">): Promise<StoredRun[]> {
  const found: StoredRun[] = [];
  for (;;) {
    const page = await listRunPageByKind("send", after);
    for (const r of page) {
      const { subject } = r.summary;
      if (r.startedAt >= since && subject.kind === "send" && subject.method === method && subject.url === url && accept(r)) found.push(r);
      if (found.length === enough) return found;
    }
    after = page.at(-1);
    if (page.length < PAGE || after!.startedAt < since) return found;
  }
}

/** Saved runs of the same item as `summary` (for Compare), newest first, without loading pieces. */
export async function listRunsForItem(summary: Pick<RunSummary, "subject">, limit = 100): Promise<StoredRun[]> {
  const { subject } = summary;
  const list = itemListOf(subject);
  if (!list) return subject.kind === "send" ? sendsOf(subject, limit, "", () => true) : [];
  const db = await openRuns();
  const range = IDBKeyRange.bound([list], [list, []]);
  return collectFromList(db, range, (r) => r.summary.subject.kind === subject.kind && r.summary.state.at !== "running", limit);
}

/** The newest passed run of the same item within the last 30 days, strictly before `summary`. */
export async function findLastPassedRun(summary: RunSummary, now = Date.now()): Promise<StoredRun | undefined> {
  const cutoff = new Date(now - RUN_LIMITS.ageMs).toISOString();
  if (summary.startedAt < cutoff) return undefined;
  const { subject } = summary;
  const list = itemListOf(subject);
  if (!list) {
    if (subject.kind !== "send") return undefined;
    const passed = await sendsOf(subject, 1, cutoff, (r) => verdictOf(r.summary) === "passed", { startedAt: summary.startedAt, id: summary.id });
    return passed[0];
  }
  const db = await openRuns();
  const range = IDBKeyRange.bound([list, cutoff], [list, summary.startedAt, summary.id, OWN_STEP], false, true);
  const rows = await collectFromList(
    db,
    range,
    (r) => r.id !== summary.id && r.summary.subject.kind === subject.kind && verdictOf(r.summary) === "passed",
    1,
  );
  return rows[0];
}

/** True when a flow run also has listings of its suites. */
export async function hasSuiteListings(runId: string): Promise<boolean> {
  const db = await openRuns();
  const keys = await result(db.transaction(LISTINGS).objectStore(LISTINGS).getAllKeys(IDBKeyRange.bound([runId, 0], [runId, []]), 1));
  return keys.length > 0;
}

/** The newest listings of a list such as "suite" or "suite:<id>". The first is its last run. */
export async function listListings(list: string, limit = PAGE): Promise<StoredListing[]> {
  const db = await openRuns();
  // An array sorts after every text, so this is every key of the list.
  const range = IDBKeyRange.bound([list], [list, []]);
  return newest<StoredListing>(db.transaction(LISTINGS).objectStore(LISTINGS).index(BY_LIST), range, limit,
    (l) => !clearing.has(l.runId) && !clearingListings.has(listingKey(l.runId, l.step)));
}

/** The runs of a list that started up to `upTo`. */
export async function runIdsOf(list: string, upTo: string | [] = [], opened?: IDBDatabase): Promise<string[]> {
  const db = opened ?? (await openRuns());
  const keys = await result(db.transaction(LISTINGS).objectStore(LISTINGS).index(BY_LIST).getAllKeys(IDBKeyRange.bound([list], [list, upTo, []])));
  return [...new Set((keys as [string, number][]).map(([id]) => id))];
}

export async function deleteRuns(ids: readonly string[], keepPinned = false): Promise<void> {
  if (ids.length === 0) return;
  const removed: string[] = [];
  const db = await openRuns();
  const tx = db.transaction(ALL_STORES, "readwrite");
  const committed = done(tx);
  for (const id of ids) {
    if (!keepPinned) {
      deleteRunIn(tx, id);
      removed.push(id);
    } else {
      const req = tx.objectStore(RUNS).get(id) as IDBRequest<StoredRun | undefined>;
      req.onsuccess = () => {
        if (req.result && !req.result.pinnedAt) {
          deleteRunIn(tx, id);
          removed.push(id);
        }
      };
    }
  }
  await committed;
  changed(removed);
}

/** Takes one suite of a flow run out of the lists. The flow run keeps its results. */
export async function deleteListing(runId: string, step: number): Promise<void> {
  const db = await openRuns();
  const tx = db.transaction(LISTINGS, "readwrite");
  tx.objectStore(LISTINGS).delete([runId, step]);
  await done(tx);
  changed();
}

/** A pinned run stays until it is unpinned, and does not count toward the 1 GB. */
export async function setPinned(id: string, pin: boolean): Promise<void> {
  const db = await openRuns();
  const tx = db.transaction(RUNS, "readwrite");
  await allOrNothing(tx, async () => {
    const store = tx.objectStore(RUNS);
    const cur = await result(store.get(id) as IDBRequest<StoredRun | undefined>);
    if (!cur) return;
    const { pinnedAt, trimAt: _trim, ...run } = cur;
    const running = run.summary.state.at === "running";
    store.put({ ...run, ...(pin ? { pinnedAt: pinnedAt ?? new Date().toISOString() } : running ? {} : { trimAt: run.keptFrom }) } satisfies StoredRun);
  });
  changed();
}

let trimming: Promise<void> | null = null;

/** Removes what is past the limits. Runs after each run and at the start. */
export function trimRuns(now = Date.now(), limits: RunLimits = RUN_LIMITS): Promise<void> {
  const next = (trimming ?? Promise.resolve()).catch(() => {}).then(async () => {
    const db = await openRuns();
    const old = overLimits(await removable(db), now, limits);
    if (!old.length) return;
    const removed = await removeInBatches(db, old);
    if (removed.length) changed(removed);
  });
  trimming = next;
  return next;
}

export interface RunUsage {
  runs: number;
  bytes: number;
  pinnedRuns: number;
  pinnedBytes: number;
}

/** What saved runs take, without reading any of them. */
export async function runUsage(): Promise<RunUsage> {
  const db = await openRuns();
  const [free, kept] = await Promise.all([removable(db), pinned(db)]);
  const left = free.filter((c) => !clearing.has(c.id));
  const keptLeft = kept.filter((c) => !clearing.has(c.id));
  const total = (list: readonly Candidate[]) => list.reduce((n, c) => n + c.bytes, 0);
  return { runs: left.length + keptLeft.length, bytes: total(left) + total(keptLeft), pinnedRuns: keptLeft.length, pinnedBytes: total(keptLeft) };
}

/** Runs that were cleared and can still be brought back. No list shows them. */
const clearing = new Set<string>();
const preparing = new Set<string>();
const clearingListings = new Set<string>();
const preparingListings = new Set<string>();
const listingKey = (runId: string, step: number) => `${runId}:${step}`;
const listeners = new Set<(removed?: readonly string[]) => void>();

/** True while `id` is hidden by a pending delete or Clear whose Undo is still open. */
export const isRunClearing = (id: string): boolean => clearing.has(id);

/** True while a suite-in-flow listing is hidden by a pending delete whose Undo is still open. */
export const isListingClearing = (runId: string, step: number): boolean => clearingListings.has(listingKey(runId, step));

const changed = (removed?: readonly string[]) => [...listeners].forEach((l) => l(removed));

export function onRunsRemoved(listener: (removed?: readonly string[]) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export interface ClearedRuns {
  count: number;
  ids: ReadonlySet<string>;
  /** Removes the durable delete intent before restoring visibility. Rejects if storage refuses cancellation. */
  undo: () => Promise<void>;
  /** Removes them for good, except one that was pinned in between. */
  commit: () => Promise<void>;
}

/**
 * Durably records the delete intent in IndexedDB BEFORE hiding `ids` from lists or offering Undo.
 * Rejects without hiding rows if the journal write fails.
 */
export async function deferDeleteRuns(ids: readonly string[], keepPinned = false): Promise<ClearedRuns> {
  const hidden = [...new Set(ids)].filter((id) => !clearing.has(id) && !preparing.has(id));
  if (hidden.length === 0) {
    return { count: 0, ids: new Set(), undo: async () => {}, commit: async () => {} };
  }
  const token = nextPendingToken();
  for (const id of hidden) preparing.add(id);
  try {
    const db = await openRuns();
    await putPendingDelete(db, { token, ids: hidden, keepPinned });
  } finally {
    for (const id of hidden) preparing.delete(id);
  }
  for (const id of hidden) clearing.add(id);
  changed();

  let state: "pending" | "undoing" | "committing" | "settled" = "pending";
  let inFlight: Promise<void> | null = null;
  let partiallyCommitted = false;
  let committed = false;
  const finish = (removed?: readonly string[]) => {
    state = "settled";
    for (const id of hidden) clearing.delete(id);
    changed(removed);
  };
  const undo = (): Promise<void> => {
    if (state === "settled") return committed ? Promise.reject(new Error("Deletion has already started and cannot be undone.")) : Promise.resolve();
    if (state === "undoing" && inFlight) return inFlight;
    if (state === "committing" || partiallyCommitted) return Promise.reject(new Error("Deletion has already started and cannot be undone."));
    state = "undoing";
    inFlight = (async () => {
      try {
        const db = await openRuns();
        await removePendingDelete(db, token);
        finish();
      } catch (e) {
        state = "pending";
        throw e;
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  };
  const commit = (): Promise<void> => {
    if (state === "settled") return Promise.resolve();
    if (state === "committing" && inFlight) return inFlight;
    if (state === "undoing") return inFlight ?? Promise.resolve();
    state = "committing";
    inFlight = (async () => {
      const removed: string[] = [];
      try {
        const db = await openRuns();
        await deleteChunked(db, hidden, keepPinned, removed);
        await removePendingDelete(db, token);
        committed = true;
        finish(removed);
      } catch (e) {
        // Keep the durable journal entry and hidden state so retry or next startup completes deletion.
        if (removed.length) partiallyCommitted = true;
        state = "pending";
        throw e;
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  };
  return { count: hidden.length, ids: new Set(hidden), undo, commit };
}

/** Durably journals deleting a suite's listing before hiding it without hiding the flow that ran it. */
export async function deferDeleteListing(runId: string, step: number): Promise<Pick<ClearedRuns, "undo" | "commit"> | undefined> {
  const key = listingKey(runId, step);
  if (clearingListings.has(key) || preparingListings.has(key)) return;
  const token = nextPendingToken();
  preparingListings.add(key);
  try {
    const db = await openRuns();
    await putPendingDelete(db, { token, listing: [runId, step] });
  } finally {
    preparingListings.delete(key);
  }
  clearingListings.add(key);
  changed();

  let state: "pending" | "undoing" | "committing" | "settled" = "pending";
  let inFlight: Promise<void> | null = null;
  let committed = false;
  const finish = () => {
    state = "settled";
    clearingListings.delete(key);
    changed();
  };
  const undo = (): Promise<void> => {
    if (state === "settled") return committed ? Promise.reject(new Error("Deletion has already started and cannot be undone.")) : Promise.resolve();
    if (state === "undoing" && inFlight) return inFlight;
    if (state === "committing") return Promise.reject(new Error("Deletion has already started and cannot be undone."));
    state = "undoing";
    inFlight = (async () => {
      try {
        const db = await openRuns();
        await removePendingDelete(db, token);
        finish();
      } catch (e) {
        state = "pending";
        throw e;
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  };
  const commit = (): Promise<void> => {
    if (state === "settled") return Promise.resolve();
    if (state === "committing" && inFlight) return inFlight;
    if (state === "undoing") return inFlight ?? Promise.resolve();
    state = "committing";
    inFlight = (async () => {
      try {
        const db = await openRuns();
        const tx = db.transaction([LISTINGS, PENDING_DELETES], "readwrite");
        tx.objectStore(LISTINGS).delete([runId, step]);
        tx.objectStore(PENDING_DELETES).delete(token);
        await done(tx);
        committed = true;
        finish();
      } catch (e) {
        state = "pending";
        throw e;
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  };
  return { undo, commit };
}

/** Hides every ended run that is not pinned (or only those in `list`), until `undo` or `commit`. */
export async function clearRuns(list?: string): Promise<ClearedRuns & { pinnedKept: number }> {
  const db = await openRuns();
  const wanted = list ? new Set(await runIdsOf(list, [], db)) : null;
  const runs = (await removable(db)).filter((c) => !clearing.has(c.id) && !preparing.has(c.id) && (!wanted || wanted.has(c.id)));
  const pins = await pinned(db);
  const pinnedKept = pins.filter((c) => !clearing.has(c.id) && (!wanted || wanted.has(c.id))).length;
  const deletion = await deferDeleteRuns(runs.map((c) => c.id), true);
  return { ...deletion, pinnedKept };
}

let scrubbing: Promise<number> | null = null;

/**
 * Masks again what was saved with an older list of secrets, one piece at a time. Every piece notes the list it was masked
 * with, so an interrupted scrub goes on where it stopped. Returns how many runs were done.
 */
export function scrubRuns(): Promise<number> {
  const next = (scrubbing ?? Promise.resolve(0)).catch(() => 0).then(scrubOnce);
  scrubbing = next;
  return next;
}

async function scrubOnce(): Promise<number> {
  if (!isHydrated()) return 0;
  const db = await openRuns();
  const version = maskVersion();
  // Also with no secrets at all: images are rebuilt whatever is known.
  const needles = needlesFor();
  const old = await result(db.transaction(RUNS).objectStore(RUNS).index(BY_MASK).getAllKeys(IDBKeyRange.upperBound(version, true)));
  let count = 0;
  for (const id of old as string[]) {
    try {
      await maskRun(db, id, version, needles);
      count++;
    } catch {
      /* the run keeps its old version, so the next scrub tries it again */
    }
  }
  // Lists that are open read the masked names again.
  if (count) changed();
  return count;
}

const piecesBefore = (id: string, version: number) => IDBKeyRange.bound([id, 0], [id, Math.max(version, 1)], false, true);

/** Masks the pieces of a run again, one in each transaction: those with an older mask, `every` one except the head, or every one except the head that holds one of the given credentials. */
async function maskRun(db: IDBDatabase, id: string, version: number, needles: Needles, which: "older" | "every" | readonly string[] = "older"): Promise<void> {
  const every = which !== "older";
  // What was written for a running run can be masked from its original only with the credentials the run sent, or one of
  // them would show again. Both are held together, and without them the stored text, with its masks, is what is masked.
  const live = sentBy.get(id);
  if (live) needles = { ...needles, sent: live.finder, keyNames: live.keyNames };
  const looked = new SecretFinder();
  if (Array.isArray(which)) looked.add(which);
  const holds = Array.isArray(which) ? (json: string) => looked.find(json).length > 0 : () => true;
  const originals = live?.originals;
  const pieces = db.transaction(PIECES).objectStore(PIECES);
  const keys = await result(every ? pieces.getAllKeys(IDBKeyRange.bound([id, 1], [id, []])) : pieces.index(BY_MASK).getAllKeys(piecesBefore(id, version)));
  if (every && !keys.length) return;
  let rested = performance.now();
  for (const key of keys) {
    const tx = db.transaction([RUNS, PIECES], "readwrite");
    const committed = done(tx);
    const [piece, run] = await Promise.all([result(tx.objectStore(PIECES).get(key) as IDBRequest<StoredPiece | undefined>), result(tx.objectStore(RUNS).get(id) as IDBRequest<StoredRun | undefined>)]);
    const original = piece && originals?.pieces.get(piece.seq);
    if (piece && run && holds(original ?? decoder.decode(piece.json))) {
      let json: Uint8Array;
      let definitionMasked = false;
      if (piece.seq === 0) {
        const masked = maskHead(decode<RunHead>(piece), needles);
        definitionMasked = masked.definitionMasked;
        json = encode(masked.head);
      } else {
        const items = original === undefined ? decode<KeyedItem[]>(piece) : (JSON.parse(original) as KeyedItem[]);
        json = encode(items.map((i) => ({ key: i.key, item: maskItem(run.summary.subject.kind, i.item, needles) })));
      }
      tx.objectStore(PIECES).put({ ...piece, json, maskedAt: version } satisfies StoredPiece);
      const change = json.byteLength - piece.json.byteLength;
      tx.objectStore(RUNS).put({
        ...run,
        bytes: run.bytes + change,
        headBytes: run.headBytes + (piece.seq === 0 ? change : 0),
        summary: { ...run.summary, ...(definitionMasked ? { definitionMasked } : {}) },
      } satisfies StoredRun);
    }
    await committed;
    // A pause takes far longer than looking through a piece.
    if (performance.now() - rested > BUSY_MS) {
      await pause();
      rested = performance.now();
    }
  }
  const tx = db.transaction([...ALL_STORES, META], "readwrite");
  const committed = done(tx);
  putVersion(tx);
  const [run, rows, left] = await Promise.all([
    result(tx.objectStore(RUNS).get(id) as IDBRequest<StoredRun | undefined>),
    result(tx.objectStore(LISTINGS).getAll(IDBKeyRange.bound([id], [id, []])) as IDBRequest<StoredListing[]>),
    result(tx.objectStore(PIECES).index(BY_MASK).getAllKeys(piecesBefore(id, version), 1)),
  ]);
  if (run) {
    // The row of a send holds the request as typed, which stays, as in its head.
    const maskRow = (row: unknown) => (run.summary.subject.kind === "send" && row ? { ...redactRunForStorage({ ...row, def: null }, secretsFor(row, needles)), def: (row as HistoryEntry).def } : redactRunForStorage(row, secretsFor(row, needles)));
    for (const l of rows) tx.objectStore(LISTINGS).put({ ...l, row: maskRow(originals?.rows.get(l.step) ?? l.row) });
    const summary = run.summary.cause && originals?.cause ? { ...run.summary, cause: originals.cause } : run.summary;
    tx.objectStore(RUNS).put({ ...run, summary: maskSummary(summary, needles), ...(left.length ? {} : { maskedAt: version }) } satisfies StoredRun);
  }
  await committed;
}

let stopWatching: (() => void) | null = null;

/** Call once when the app has started: tidies up what the last session left, and masks saved runs again when secrets change. */
export function startRunStore(): void {
  if (stopWatching) return;
  let seen = `${secretChanges()} ${hydrationEpoch()}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = () => {
    rememberSecrets();
    void saveVersion().catch(() => {});
    void scrubRuns().catch(() => {});
  };
  stopWatching = subscribe(() => {
    const now = `${secretChanges()} ${hydrationEpoch()}`;
    if (now === seen) return;
    seen = now;
    clearTimeout(timer);
    timer = setTimeout(settled, SECRETS_SETTLE_MS);
  });
  // Asks the system not to remove the data when the disk is nearly full. It may refuse.
  void navigator.storage?.persist?.().catch(() => {});
  settled();
  void trimRuns().catch(() => {});
}

/** For tests: forgets the connection, as a closed app does. */
export async function closeRunsForTests(): Promise<void> {
  await trimming?.catch(() => {});
  await scrubbing?.catch(() => {});
  (await dbPromise?.catch(() => null))?.close();
  dbPromise = null;
  recovered = false;
  sentBy.clear();
  clearing.clear();
  preparing.clear();
  clearingListings.clear();
  preparingListings.clear();
  stopWatching?.();
  stopWatching = null;
}
