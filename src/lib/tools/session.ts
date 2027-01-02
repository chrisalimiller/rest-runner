import type { SendFn } from "../batch";
import type { RequestLookup } from "../flows/flows";
import type { ScriptRunner } from "../testing/scriptRunner";
import type { Vars } from "../template";
import { requestPlaceholders } from "../request";
import type { Environment } from "../environments";
import { recordEnvironmentId } from "./environment";
import { type CallSharing, dependentCalls, effectiveInputs, listSource, resolveInputs, runEachItem, runLookup, runLookupCall, runWriteCall, ToolNotRunnableError, valueResolver, withEachResult, withPicks, writeCallGuard, type WriteGuard } from "./engine";
import { callNeeds, descendantListIds, findList, pickOf, readList, rememberedIndex } from "./lists";
import { saveLookup } from "./lookupStore";
import { inputScope, type RecordMetrics } from "./metrics";
import { orderCalls } from "./order";
import { type AnswerSetup, answerSetup, callsSetup, sameSetup, valuesSetup } from "./setup";
import { mergeRefresh, refreshPickItem, refreshPickRow } from "./refresh";
import type { ResponseResult } from "../types";
import type { CallResult, LookupRecord, Tool } from "./types";

/**
 * What Use mode keeps for one tool while the app is open: the typed inputs, the answers on screen (a lookup filling
 * in, or a saved one being viewed) and what is running. Plain state with subscribers, so a lookup keeps going while
 * another tool or section is on screen. React reads it with useSyncExternalStore (see useToolSession).
 */

export interface PendingPick {
  callId: string;
  /** Set when the pick is an item of one of the call's lists; absent for a pick-a-row call. */
  listId?: string;
  rows: unknown[];
}

/** The key one waiting pick is kept under: the call, and its list when it is a list pick. */
function pickKey(callId: string, listId?: string): string {
  return listId === undefined ? callId : `${callId}\u0001${listId}`;
}

function sameInputs(a: Record<string, string> | null, b: Record<string, string>): boolean {
  if (!a) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => (a[k] ?? "") === (b[k] ?? ""));
}

/** Which run an answer on screen came from: when that run started (ms), and the input values it ran with. What the history of its values is read by. */
export interface RunStamp {
  at: number;
  inputs: Record<string, string>;
}

/** The environment answers came from. `id` is undefined when only the name of a saved lookup's environment is known. */
export interface AnswersFrom {
  id: string | null | undefined;
  name?: string;
}

/**
 * The name of the environment the answers on screen came from, when that is not the one the tool runs on now; null when they
 * match or nothing is on screen. No follow-up call runs while it is set, so one page never holds answers of two environments.
 */
export function answersElsewhere(state: Pick<SessionState, "results" | "writes" | "answersFrom">, now: { id: string | null; name?: string }): string | null {
  const from = state.answersFrom;
  if (!from || (Object.keys(state.results).length === 0 && Object.keys(state.writes).length === 0)) return null;
  const same = from.id !== undefined && from.id === now.id;
  return same ? null : from.name || (from.id === null ? "No environment" : "(unnamed)");
}

/**
 * Trends compare an answer to earlier readings from the same environment. An unknown origin matches no readings.
 */
export function answerHistoryEnvironment({ answersFrom }: Pick<SessionState, "answersFrom">): string | null {
  if (!answersFrom) return null;
  return answersFrom.id === undefined ? "" : answersFrom.id;
}

/** The time a run started as ms; the clock when the text is not a date. */
function startedMs(startedAt: string): number {
  const at = Date.parse(startedAt);
  return Number.isNaN(at) ? Date.now() : at;
}

export interface SessionState {
  /** What is typed in the input boxes. */
  inputs: Record<string, string>;
  /** The answers on screen, by call id. */
  results: Record<string, CallResult>;
  /** Calls that were sent and have not finished. */
  sending: string[];
  /** A lookup is running. */
  running: boolean;
  /** When the lookup on screen started (ISO). Null before the first lookup or saved lookup. */
  startedAt: string | null;
  /**
   * Which run each answer on screen came from, by call id. One answer is from an earlier run than the page's when its call failed in a
   * refresh and kept its old answer, so a Number block's trend is read against the readings before its own run, not before the last one.
   */
  stamps: Record<string, RunStamp>;
  answersFrom: AnswersFrom | null;
  /** What the answers on screen were looked up with. Null when there are none, or it is not known. */
  setup?: AnswerSetup | null;
  /** What was in the input boxes when `setup` was made. Typing goes on in `inputs`. */
  typed?: Record<string, string>;
  /** The answers were cleared because the tool no longer matches them: Look up gets new ones. */
  changed?: boolean;
  lateAction: string | null;
  /** The saved lookup being viewed, or null when the answers come from a lookup made now. */
  viewing: LookupRecord | null;
  /** Id of the saved lookup the answers on screen are (viewed, or just made and saved). Null while a lookup runs. */
  recordId: string | null;
  /** What Action buttons got back, by write call id. Cleared when a lookup starts or a saved lookup is shown. */
  writes: Record<string, CallResult>;
  /** Actions still in progress, including confirmation. */
  writing: string[];
  writingOn?: Record<string, AnswersFrom>;
  /** A pick-a-row call is waiting for the user to choose a row. */
  pending: PendingPick[];
  /** Why Look up could not start. */
  error: string | null;
  /** The run on screen ended by Stop. */
  stopped: boolean;
  /** The saved lookups were read from storage (so opening the tool shows the latest one only once). */
  loaded: boolean;
  /** A refresh of the whole lookup is running. The answers on screen stay until it ends. */
  refreshing: boolean;
  /** The readings of the run that just ended are being stored. A new run waits for that, so it never reads the history while this one is still being written. */
  recording: boolean;
  /** When the last lookup or refresh ended (ms). Null before a lookup made now, and while a saved one is shown. */
  ranAt: number | null;
  /** Calls whose last refresh failed, so the answer on screen is an earlier one. */
  refreshFailed: string[];
  /**
   * Id of the saved lookup holding the response bodies of the answers on screen, which were let go from memory while the tool
   * was hidden (see ToolSession.release). Null while the bodies are in memory. Nothing reads or changes the answers until restore.
   */
  releasedFrom: string | null;
  /** The answers were let go from memory and their saved copy was gone when the tool was opened again: Look up gets them again. */
  answersLost: boolean;
}

export interface LookupDeps {
  findRequest: RequestLookup;
  /** Environment variables as name to value (use environmentVars()). */
  envVars: Vars;
  environmentId?: string | null;
  environmentName?: string;
  send: SendFn;
  scripts: ScriptRunner;
  /** Replaced in tests. Default: saveLookup, which also trims old lookups. */
  save?: (record: LookupRecord, keepHistory: boolean) => Promise<unknown>;
  /**
   * Stores the readings of the fields that keep a history, after each whole lookup or refresh that was not stopped. Without it nothing
   * is stored (Build mode's sample runs pass none). A failure here is ignored: it never touches the lookup.
   */
  record?: RecordMetrics;
  /** Use mode's call sharing (with `fresh` for Refresh and Retry). Build mode's sample runs pass none, so they always send. */
  share?: CallSharing;
  /** For a lookup that is saved while it runs: its id, and what happens. */
  id?: string;
  onCallStart?: () => void;
  onCall?: (result: CallResult) => void;
}

/** The history can wait on an upgrade or another window for as long as it takes; the tool cannot. The readings are stored later. */
export const RECORD_WAIT_MS = 1000;

const START: SessionState = {
  inputs: {},
  results: {},
  sending: [],
  writes: {},
  writing: [],
  writingOn: {},
  running: false,
  startedAt: null,
  stamps: {},
  answersFrom: null,
  setup: null,
  changed: false,
  lateAction: null,
  viewing: null,
  recordId: null,
  pending: [],
  error: null,
  stopped: false,
  loaded: false,
  refreshing: false,
  recording: false,
  ranAt: null,
  refreshFailed: [],
  releasedFrom: null,
  answersLost: false,
};

export interface ActionDeps extends Omit<LookupDeps, "save"> {
  /** The environment in use. One that is marked as production or coloured needs confirming first. */
  environment?: Environment | null;
  /**
   * Asked before the write call is sent: on a guarded environment (see writeCallGuard), or on any environment when the block has
   * confirm text (guard is null then). Resolve true to send.
   */
  confirm: (guard: WriteGuard | null, callId: string) => Promise<boolean>;
}

/** Reads one saved lookup by id, bodies ready to show (getLookup); undefined when it is not stored. */
export type LoadLookup = (id: string) => Promise<LookupRecord | undefined>;

function withoutBody(res: ResponseResult): ResponseResult {
  const { bodyBase64: _bytes, ...rest } = res;
  return { ...rest, body: "" };
}

function withBody(res: ResponseResult, kept: ResponseResult): ResponseResult {
  return { ...res, body: kept.body, ...(kept.bodyBase64 !== undefined ? { bodyBase64: kept.bodyBase64 } : {}) };
}

/**
 * The answers with `swap` applied to every response (a call's own, and each item's of a call that runs once per item) and its
 * counterpart in `saved` (same call, same item position and index). Null when `swap` refuses any one. `count`: responses swapped.
 */
function swapBodies(results: Record<string, CallResult>, saved: LookupRecord, swap: (live: ResponseResult, kept: ResponseResult | undefined) => ResponseResult | null): { results: Record<string, CallResult>; count: number } | null {
  const byId = new Map(saved.results.map((r) => [r.callId, r]));
  const out: Record<string, CallResult> = {};
  let count = 0;
  for (const [id, r] of Object.entries(results)) {
    const kept = byId.get(id);
    let next = r;
    if (r.response) {
      const res = swap(r.response, kept?.response);
      if (!res) return null;
      next = { ...next, response: res };
      count++;
    }
    if (r.each) {
      const each = [];
      for (const [i, e] of r.each.entries()) {
        if (!e.response) {
          each.push(e);
          continue;
        }
        const other = kept?.each?.[i];
        const res = swap(e.response, other?.index === e.index ? other.response : undefined);
        if (!res) return null;
        each.push({ ...e, response: res });
        count++;
      }
      next = { ...next, each };
    }
    out[id] = next;
  }
  return { results: out, count };
}

/** The saved lookup being viewed, holding the same answer objects as `results` (show() puts its results on screen as they are). */
function withViewed(viewing: LookupRecord | null, results: Record<string, CallResult>): LookupRecord | null {
  return viewing && { ...viewing, results: viewing.results.map((r) => results[r.callId] ?? r) };
}

export class ToolSession {
  private state: SessionState = START;
  private listeners = new Set<() => void>();
  private abort: AbortController | null = null;
  private refreshAbort: AbortController | null = null;
  private followUps = new Map<string, object>();
  private picks = new Map<string, (index: number | null) => void>();
  /** The inputs the answers on screen were made with (a lookup made now, or a saved one being viewed). */
  private shownInputs: Record<string, string> | null = null;
  /** Rejects results from follow-ups started before the page was replaced. */
  private page = 0;

  constructor(readonly toolId: string) {}

  getState = (): SessionState => this.state;

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private replacePage() {
    this.page++;
    this.followUps.clear();
    this.refreshAbort?.abort();
    this.refreshAbort = null;
  }

  private onPage(page: number): boolean {
    return this.page === page;
  }

  private set(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  setInput(name: string, value: string) {
    this.set({ inputs: { ...this.state.inputs, [name]: value } });
  }

  markLoaded() {
    if (!this.state.loaded) this.set({ loaded: true });
  }

  /**
   * Copies the answers and inputs from another session (for example seeding live editing from the page's
   * latest lookup without sending anything). Ignored while a lookup is running.
   */
  seed(from: SessionState) {
    if (this.state.running) return;
    this.replacePage();
    this.shownInputs = { ...(from.typed ?? from.inputs) };
    this.set({
      inputs: { ...from.inputs },
      results: { ...from.results },
      sending: [],
      writes: {},
      writing: [],
      writingOn: {},
      running: false,
      startedAt: from.startedAt,
      stamps: { ...from.stamps },
      answersFrom: from.answersFrom,
      setup: from.setup,
      typed: from.typed,
      changed: false,
      lateAction: null,
      viewing: from.viewing,
      recordId: from.recordId,
      pending: [],
      error: null,
      stopped: from.stopped,
      loaded: true,
      refreshing: false,
      recording: false,
      ranAt: from.ranAt,
      refreshFailed: [],
      releasedFrom: null,
      answersLost: false,
    });
  }

  /** Clears answers (for example entering Edit on a tool that keeps no history, so it asks for an input first). */
  clear(keepInputs = true) {
    if (this.state.running) return;
    this.replacePage();
    this.shownInputs = null;
    this.picks.clear();
    this.set({
      ...START,
      inputs: keepInputs ? { ...this.state.inputs } : {},
      loaded: true,
    });
  }

  /**
   * Takes the answers off the page because the tool, its inputs or the environment are no longer the ones they were
   * looked up with. A lookup or refresh under way is dropped. The typed inputs stay.
   */
  outdate(inputs: Record<string, string> = this.state.inputs) {
    this.stop();
    this.replacePage();
    this.shownInputs = null;
    this.picks.clear();
    this.set({ ...START, inputs: { ...inputs }, loaded: true, changed: true });
  }

  /** The answers on screen were looked up with other calls than `tool` has, so no follow-up call may read from them. */
  private foreign(tool: Tool): boolean {
    return !!this.state.setup && this.state.setup.calls !== callsSetup(tool);
  }

  /**
   * Shows a saved lookup: its answers and the inputs it was made with. Nothing is sent.
   * Ignored while a lookup is running. `environments` name the environment of a lookup saved before its id was kept.
   */
  show(record: LookupRecord, environments: readonly Environment[] = [], current?: string | null, tool?: Tool) {
    if (this.state.running) return;
    this.replacePage();
    const results: Record<string, CallResult> = {};
    for (const r of record.results) results[r.callId] = r;
    this.shownInputs = { ...record.inputs };
    const answersFrom = { id: recordEnvironmentId(record, environments, current), name: record.sample ? "the imported sample" : record.environmentName };
    const stamp = { at: startedMs(record.startedAt), inputs: { ...record.inputs } };
    // A lookup saved before its setup was kept is taken to be the tool's own.
    const calls = record.setup ?? (tool && callsSetup(tool));
    const setup = tool && calls ? { calls, values: valuesSetup(tool, record.inputs), env: answersFrom.id === undefined ? "unknown" : answersFrom.id } : null;
    this.set({ setup, typed: { ...record.inputs }, changed: false, inputs: { ...record.inputs }, results, sending: [], writes: {}, refreshing: false, startedAt: record.startedAt, stamps: Object.fromEntries(record.results.map((r) => [r.callId, stamp])), viewing: record, recordId: record.id, answersFrom, lateAction: null, pending: [], error: null, stopped: record.stopped, ranAt: null, refreshFailed: [], releasedFrom: null, answersLost: false });
  }

  /**
   * A lookup or a refresh is running, its readings are being stored, or the bodies of the answers are out of memory: answers on screen
   * are not changed by anything else meanwhile.
   */
  private get busy(): boolean {
    return this.state.running || this.state.refreshing || this.state.recording || this.state.releasedFrom !== null || this.state.sending.length > 0;
  }

  private elsewhere(deps: Pick<LookupDeps, "environmentId" | "environmentName">): string | null {
    return answersElsewhere(this.state, { id: deps.environmentId ?? null, name: deps.environmentName });
  }

  /** Nothing is running, waiting or being written, so nothing will read or change the answers on screen until the user acts. */
  private get idle(): boolean {
    const s = this.state;
    return !this.busy && s.sending.length === 0 && s.writing.length === 0 && s.pending.length === 0 && this.picks.size === 0 && !Object.values(s.results).some((r) => r.each?.some((e) => e.state === "pending"));
  }

  /**
   * Lets go of the response bodies of the answers on screen when the saved lookup they are (recordId) holds every one of them exactly,
   * so restore can put back the same text. Only while idle and `hidden()`, and only if nothing changed while the saved copy was read.
   * A body the saved copy cut, masked or dropped, an answer changed since it was saved (a retry, a refresh) or a tool that keeps no
   * history keeps its bodies. Returns whether they were let go.
   */
  async release(load: LoadLookup, hidden: () => boolean = () => true): Promise<boolean> {
    const before = this.state;
    const id = before.recordId;
    if (id === null || !this.idle || !hidden()) return false;
    let saved: LookupRecord | undefined;
    try {
      saved = await load(id);
    } catch {
      return false;
    }
    if (!saved || this.state !== before || !hidden()) return false;
    const swapped = swapBodies(before.results, saved, (live, kept) => (kept && live.body === kept.body && live.bodyBase64 === kept.bodyBase64 ? withoutBody(live) : null));
    if (!swapped || swapped.count === 0) return false;
    this.set({ results: swapped.results, viewing: withViewed(before.viewing, swapped.results), releasedFrom: id });
    return true;
  }

  /**
   * Puts back the bodies let go by release, read from the saved lookup, without sending anything or changing which answer, pick or saved
   * lookup is shown. When the saved copy is gone (history cleared, trimmed, or turned off) the answers are cleared and `answersLost` says so.
   * A lookup or a saved lookup shown meanwhile wins.
   */
  async restore(load: LoadLookup): Promise<void> {
    const id = this.state.releasedFrom;
    if (id === null) return;
    const page = this.page;
    let saved: LookupRecord | undefined;
    try {
      saved = await load(id);
    } catch {
      saved = undefined;
    }
    if (!this.onPage(page) || this.state.releasedFrom !== id) return;
    const swapped = saved && swapBodies(this.state.results, saved, (live, kept) => (kept ? withBody(live, kept) : null));
    if (swapped) this.set({ results: swapped.results, viewing: withViewed(this.state.viewing, swapped.results), releasedFrom: null });
    else this.set({ results: {}, writes: {}, stamps: {}, setup: null, answersFrom: null, viewing: null, recordId: null, startedAt: null, ranAt: null, stopped: false, refreshFailed: [], releasedFrom: null, answersLost: true });
  }

  /** An answer made again with other values leaves a page of two setups, which matches neither. */
  private mixSetup(tool: Tool) {
    if (this.state.setup && this.state.setup.values !== valuesSetup(tool, this.state.inputs)) this.set({ setup: { ...this.state.setup, values: "mixed" } });
  }

  /** The answers of these calls were made again with the inputs typed now (a block's refresh, a changed pick): their history is the one of those inputs. */
  private restamp(tool: Tool, callIds: readonly string[]): Record<string, RunStamp> {
    const inputs = effectiveInputs(tool, this.state.inputs, this.state.results);
    this.mixSetup(tool);
    return { ...this.state.stamps, ...Object.fromEntries(callIds.map((id) => [id, { at: this.state.stamps[id]?.at ?? startedMs(this.state.startedAt ?? ""), inputs }])) };
  }

  /** Stops a running lookup: calls not yet started end as Stopped, sent ones are cancelled. A running refresh is dropped and the answers on screen stay. */
  stop() {
    this.abort?.abort();
    this.refreshAbort?.abort();
  }

  /** The user chose a row for a pick-a-row call, or (with `listId`) an item of one of a call's lists. Null for none. */
  choosePick(callId: string, index: number | null, listId?: string) {
    this.picks.get(pickKey(callId, listId))?.(index);
  }

  /**
   * Runs one write call (an Action button) with the answers on screen. Not while a lookup runs, and not twice at once.
   * The result is kept in `writes` and returned. `confirmAlways` asks even on an unmarked environment (the block has confirm text).
   */
  async runAction(tool: Tool, callId: string, deps: ActionDeps, confirmAlways = false): Promise<CallResult | null> {
    if (this.state.running || this.state.releasedFrom !== null || this.state.writing.includes(callId)) return null;
    const origin = { id: deps.environmentId ?? null, name: deps.environmentName };
    if (tool.calls.every((c) => c.write) && Object.keys(this.state.results).length === 0 && this.elsewhere(deps) !== null) {
      this.set({ writes: {}, answersFrom: null });
    }
    const page = this.page;
    this.set({ writing: [...this.state.writing, callId], writingOn: { ...this.state.writingOn, [callId]: origin } });
    const settled = () => {
      const writingOn = { ...this.state.writingOn };
      delete writingOn[callId];
      return { writingOn, writing: this.state.writing.filter((id) => id !== callId) };
    };
    const finish = (r: CallResult) => {
      this.set({ ...(this.onPage(page) ? { writes: { ...this.state.writes, [callId]: r } } : {}), ...settled() });
      return r;
    };
    const name = tool.calls.find((c) => c.id === callId)?.name ?? "";
    const from = this.elsewhere(deps);
    if (from !== null) return finish({ callId, name, state: "skipped", reason: "other-environment", message: `Not sent: the answers on this page are from ${from}. Look up again first.` });
    const call = tool.calls.find((c) => c.id === callId);
    const def = call && deps.findRequest(call.requestId);
    const reads = !!call && callNeeds(call, def ? requestPlaceholders(def) : null, new Map(tool.calls.map((c) => [c.id, c])), tool.inputs).some((n) => !!this.state.results[n.callId]);
    if (reads && this.state.setup && !sameSetup(this.state.setup, answerSetup(tool, this.state.inputs, origin.id))) {
      return finish({ callId, name, state: "skipped", reason: "needs-value", message: "Not sent: the tool or its inputs changed since these answers. Look up again first." });
    }
    // A late answer from another environment belongs in the activity notice.
    const land = (r: CallResult) => {
      if (this.onPage(page) && this.elsewhere(deps) === null) {
        if (r.state !== "skipped" && Object.keys(this.state.results).length === 0) this.set({ answersFrom: origin });
        return finish(r);
      }
      const outcome = r.response ? `answered ${r.response.status}` : r.state === "skipped" ? "was not sent" : "failed";
      this.set({ ...settled(), lateAction: `${name || "The action"} on ${deps.environmentName || (deps.environmentId ? "(unnamed)" : "No environment")} ${outcome}.` });
      return r;
    };
    try {
      if (confirmAlways && !writeCallGuard(deps.environment) && !(await deps.confirm(null, callId))) {
        return finish({ callId, name, state: "skipped", reason: "not-confirmed", message: "Not sent: not confirmed." });
      }
      if (!this.onPage(page)) return finish({ callId, name, state: "skipped", reason: "not-confirmed", message: "Not sent: the lookup changed." });
      const result = await runWriteCall(tool, callId, this.state.inputs, {
        findRequest: deps.findRequest,
        envVars: deps.envVars,
        send: deps.send,
        scripts: deps.scripts,
        share: deps.share,
        prior: this.state.results,
        environment: deps.environment,
        confirm: async (guard) => (await deps.confirm(guard, callId)) && this.onPage(page),
      });
      return land(result);
    } catch (e) {
      return land({ callId, name, state: "network-error", error: e instanceof Error ? e.message : String(e) });
    }
  }

  /**
   * Changes the row picked in a finished pick-a-row call (null for none) and runs again only the calls that read from it,
   * directly or through other calls, in dependency order. Their old answers clear first so their blocks show loading.
   * Not while a lookup runs. The saved lookup is not changed.
   */
  async changePick(tool: Tool, callId: string, index: number | null, deps: Omit<LookupDeps, "save">): Promise<void> {
    const prev = this.state.results[callId];
    if (this.state.running || this.state.refreshing || this.state.recording || this.state.releasedFrom !== null || this.elsewhere(deps) !== null || !prev || prev.state !== "done") return;
    const { picked: _old, ...rest } = prev;
    const next: CallResult = index === null ? rest : { ...rest, picked: { index } };
    const seeds = dependentCalls(tool, callId, deps.findRequest).filter((c) => !c.write).map((c) => c.id);
    if (seeds.length > 0 && this.foreign(tool)) return;
    await this.refresh(tool, callId, next, seeds, deps);
  }

  /**
   * Changes the item picked in one list of a finished call (null for none) and runs again only the calls that read from
   * that list (or from a list inside it), directly or through other calls. Picks in lists inside this one are dropped,
   * since their items belong to the old choice; the user picks them again in their tables. Not while a lookup runs.
   * The saved lookup is not changed.
   */
  async changeListPick(tool: Tool, callId: string, listId: string, index: number | null, deps: Omit<LookupDeps, "save">): Promise<void> {
    const prev = this.state.results[callId];
    const call = tool.calls.find((c) => c.id === callId);
    const list = call ? findList(call, listId) : undefined;
    if (this.state.running || this.state.refreshing || this.state.recording || this.state.releasedFrom !== null || this.elsewhere(deps) !== null || !prev || prev.state !== "done" || !call || !list) return;
    const resolve = valueResolver(tool, resolveInputs(tool, this.state.inputs), this.state.results);
    const read = readList(listSource(call, prev, resolve), listId);
    if (!read.ok) return;
    if (index !== null && !(Number.isInteger(index) && index >= 0 && index < read.items.length)) return;
    const picks = { ...prev.picks };
    delete picks[listId];
    if (index !== null) picks[listId] = pickOf(list, read.items, index);
    const changed = new Set([listId, ...descendantListIds(call, listId)]);
    for (const id of changed) if (id !== listId) delete picks[id];
    const byId = new Map(tool.calls.map((c) => [c.id, c]));
    const seeds = tool.calls
      .filter((c) => {
        if (c.id === callId || c.write) return false;
        const def = deps.findRequest(c.requestId);
        return callNeeds(c, def ? requestPlaceholders(def) : null, byId, tool.inputs).some((n) => n.callId === callId && n.lists.some((l) => changed.has(l)));
      })
      .map((c) => c.id);
    if (seeds.length > 0 && this.foreign(tool)) return;
    await this.refresh(tool, callId, withPicks(prev, picks), seeds, deps);
  }

  /** `seeds` and the calls that read from them, directly or through other calls. `callId` is never added by a dependency. */
  private affectedBy(tool: Tool, callId: string, seeds: string[], deps: Pick<LookupDeps, "findRequest">): Set<string> {
    const affected = new Set<string>(seeds);
    const queue = [...seeds];
    while (queue.length > 0) {
      const id = queue.shift()!;
      for (const c of dependentCalls(tool, id, deps.findRequest)) {
        if (!affected.has(c.id) && !c.write && c.id !== callId) {
          affected.add(c.id);
          queue.push(c.id);
        }
      }
    }
    return affected;
  }

  /** Puts `next` in place of a call's answer, clears the answers of `seeds` and of the calls that read from them, and runs those again in order. */
  private async refresh(tool: Tool, callId: string, next: CallResult, seeds: string[], deps: Omit<LookupDeps, "save">): Promise<void> {
    const affected = this.affectedBy(tool, callId, seeds, deps);
    const order = orderCalls(
      tool.calls,
      (c) => {
        const def = deps.findRequest(c.requestId);
        return def ? requestPlaceholders(def) : null;
      },
      tool.inputs,
    );
    const sequence = order.ok ? order.order.filter((c) => affected.has(c.id)).map((c) => c.id) : [...affected];
    const results = { ...this.state.results, [callId]: next };
    for (const id of sequence) delete results[id];
    const page = this.page;
    const owner = {};
    for (const id of sequence) this.followUps.set(id, owner);
    this.set({ results, sending: [...new Set([...this.state.sending, ...sequence])], refreshFailed: this.state.refreshFailed.filter((x) => !affected.has(x)) });
    for (const id of sequence) {
      if (!this.onPage(page)) return;
      if (this.followUps.get(id) !== owner) continue;
      try {
        const r = await runLookupCall(tool, id, this.state.inputs, { findRequest: deps.findRequest, envVars: deps.envVars, send: deps.send, scripts: deps.scripts, share: deps.share, prior: this.state.results });
        if (!this.onPage(page)) return;
        if (this.followUps.get(id) !== owner) continue;
        this.set({ results: { ...this.state.results, [id]: r }, stamps: this.restamp(tool, [id]), sending: this.state.sending.filter((x) => x !== id) });
      } catch {
        if (!this.onPage(page)) return;
        if (this.followUps.get(id) !== owner) continue;
        this.set({ sending: this.state.sending.filter((x) => x !== id) });
      }
    }
  }

  /**
   * The refresh button of a block: runs that block's call again, and the calls that read from it, and leaves the rest of the
   * page as it is. A call that picks a row or has lists, or a call such a call reads from, is refreshed with the whole lookup
   * (refreshAll), since its picks are not carried by a single call. Not while a lookup or refresh runs, nor for a saved lookup.
   */
  async refreshCall(tool: Tool, callId: string, deps: Omit<LookupDeps, "save">): Promise<void> {
    const call = tool.calls.find((c) => c.id === callId);
    const prev = this.state.results[callId];
    if (!call || call.write || !prev || this.busy || this.elsewhere(deps) !== null || this.foreign(tool) || this.state.viewing) return;
    const affected = this.affectedBy(tool, callId, [callId], deps);
    if (tool.calls.some((c) => affected.has(c.id) && (c.pickRow || c.lists?.length))) return this.refreshAll(tool, deps);
    if (affected.size === 1) await this.retryCall(tool, callId, deps);
    else await this.refresh(tool, callId, prev, [callId], deps);
  }

  /**
   * Looks up again without blanking the page: the answers on screen stay until the new ones are in, then replace the ones that
   * came back good (see mergeRefresh). A call that failed keeps its earlier answer and is listed in `refreshFailed`. Rows and
   * items picked before are picked again without asking. Nothing is saved to history. Only lookup calls run, never an Action's.
   * Not while a lookup or refresh runs, for a saved lookup, or before a first lookup. A new lookup replaces a refresh under way;
   * Stop drops it.
   */
  async refreshAll(tool: Tool, deps: Omit<LookupDeps, "save">): Promise<void> {
    const before = this.state;
    if (this.busy || this.elsewhere(deps) !== null || this.foreign(tool) || before.viewing || before.ranAt === null) return;
    const page = this.page;
    const controller = new AbortController();
    this.refreshAbort = controller;
    this.set({ refreshing: true });
    const prior = before.results;
    try {
      const run = await runLookup(tool, before.inputs, {
        findRequest: deps.findRequest,
        envVars: deps.envVars,
        send: deps.send,
        scripts: deps.scripts,
        share: deps.share,
        signal: controller.signal,
        pickRow: ({ call, rows }) => Promise.resolve(refreshPickRow(prior[call.id], rows)),
        pickItem: ({ call, list, items }) => Promise.resolve(refreshPickItem(list, items, prior[call.id]?.picks?.[list.id])),
      });
      if (!this.onPage(page)) return;
      if (controller.signal.aborted) {
        this.set({ refreshing: false, stopped: true });
        return;
      }
      const merged = mergeRefresh(this.state.results, run.results);
      // Only the answers that replaced the old ones are from this run; a call that failed keeps the stamp of the answer it kept.
      const stamp = { at: startedMs(run.startedAt), inputs: run.inputs };
      const stamps = { ...this.state.stamps, ...Object.fromEntries(run.results.filter((r) => merged.results[r.callId] === r).map((r) => [r.callId, stamp])) };
      // A call that failed kept an answer of the earlier values.
      const setup = answerSetup(tool, before.inputs, deps.environmentId ?? null);
      this.set({ setup: merged.failed.length > 0 && !sameSetup(before.setup ?? null, setup) ? { ...setup, values: "mixed" } : setup, typed: before.inputs });
      this.set({ results: merged.results, refreshing: false, ranAt: Date.now(), startedAt: run.startedAt, stamps, recordId: null, refreshFailed: merged.failed });
      // The new answers only: an old answer kept for a call that failed this time is not a reading of now.
      await this.record(tool, Object.fromEntries(run.results.map((r) => [r.callId, r])), stamp, deps);
    } catch {
      if (!this.onPage(page)) return;
      this.set({ refreshing: false, ranAt: Date.now(), refreshFailed: tool.calls.filter((c) => !c.write).map((c) => c.id) });
    } finally {
      if (this.refreshAbort === controller) this.refreshAbort = null;
    }
  }

  /**
   * Hands the answers of a finished run to the metrics store, with when the run started and the inputs it ran with. The session stays busy
   * until they are stored, or for RECORD_WAIT_MS. Never throws: history is a convenience.
   */
  private async record(tool: Tool, results: Record<string, CallResult>, run: RunStamp, deps: Pick<LookupDeps, "record" | "environmentId" | "environmentName">): Promise<void> {
    if (!deps.record) return;
    this.set({ recording: true });
    try {
      const stored = deps.record(tool, results, run.at, inputScope(tool, run.inputs), deps.environmentId ?? null, deps.environmentName);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waited = new Promise<void>((resolve) => (timer = setTimeout(resolve, RECORD_WAIT_MS)));
      await Promise.race([stored, waited]).finally(() => clearTimeout(timer));
    } catch {
      // The readings could not be stored; the answers on screen are still good.
    } finally {
      this.set({ recording: false });
    }
  }

  /** Runs one lookup call again and puts its answer in place. The saved lookup is not changed. */
  async retryCall(tool: Tool, callId: string, deps: Omit<LookupDeps, "save">): Promise<CallResult | null> {
    if (this.busy || this.elsewhere(deps) !== null || this.foreign(tool) || this.state.sending.includes(callId)) return null;
    const page = this.page;
    const owner = this.followUps.get(callId);
    this.set({ sending: [...this.state.sending, callId] });
    try {
      const r = await runLookupCall(tool, callId, this.state.inputs, { findRequest: deps.findRequest, envVars: deps.envVars, send: deps.send, scripts: deps.scripts, share: deps.share, prior: this.state.results });
      if (!this.onPage(page) || this.followUps.get(callId) !== owner) return null;
      this.set({ results: { ...this.state.results, [callId]: r }, stamps: this.restamp(tool, [callId]), sending: this.state.sending.filter((id) => id !== callId), refreshFailed: this.state.refreshFailed.filter((id) => id !== callId) });
      return r;
    } catch {
      if (!this.onPage(page) || this.followUps.get(callId) !== owner) return null;
      this.set({ sending: this.state.sending.filter((id) => id !== callId) });
      return null;
    }
  }

  /**
   * Sends one item of a call that runs once per item again (Retry in a table cell) and puts its answer in place. The
   * item shows as running meanwhile. Not while a lookup runs, and not twice at once for the same item. The saved lookup is not changed.
   */
  async retryItem(tool: Tool, callId: string, index: number, deps: Omit<LookupDeps, "save">): Promise<void> {
    const prev = this.state.results[callId];
    const old = prev?.each?.find((e) => e.index === index);
    if (this.busy || this.elsewhere(deps) !== null || this.foreign(tool) || !prev || !old || old.state === "pending") return;
    const page = this.page;
    const owner = this.followUps.get(callId);
    const waiting = { index, ...(old.key ? { key: old.key } : {}), state: "pending" as const };
    this.set({ results: { ...this.state.results, [callId]: withEachResult(prev, waiting) } });
    let entry;
    try {
      entry = await runEachItem(tool, callId, index, this.state.inputs, { findRequest: deps.findRequest, envVars: deps.envVars, send: deps.send, scripts: deps.scripts, share: deps.share, prior: this.state.results });
    } catch (e) {
      entry = { ...old, state: "network-error" as const, error: e instanceof Error ? e.message : String(e) };
    }
    const now = this.state.results[callId];
    if (!now || !this.onPage(page) || this.followUps.get(callId) !== owner) return;
    this.mixSetup(tool);
    this.set({ results: { ...this.state.results, [callId]: withEachResult(now, entry) } });
  }

  /**
   * Runs the tool's lookup. Each block fills the moment its call finishes. The finished lookup is saved
   * (unless the tool keeps no history) and returned; null when it could not start.
   */
  async lookup(tool: Tool, deps: LookupDeps, rawInputs: Record<string, string> = this.state.inputs): Promise<LookupRecord | null> {
    if (this.state.running || this.state.recording) return null;
    const controller = new AbortController();
    this.abort = controller;
    const inputs = resolveInputs(tool, rawInputs);
    // Looking up again with the same inputs: an item picked before is picked again when a row with the same label comes back.
    const earlier = sameInputs(this.shownInputs, inputs) && this.elsewhere(deps) === null ? this.state.results : {};
    this.replacePage();
    const page = this.page;
    this.shownInputs = inputs;
    this.picks.clear();
    const startedAt = new Date().toISOString();
    const setup = answerSetup(tool, rawInputs, deps.environmentId ?? null);
    this.set({ setup, typed: { ...rawInputs }, changed: false, results: {}, sending: [], writes: {}, running: true, startedAt, stamps: {}, answersFrom: { id: deps.environmentId ?? null, name: deps.environmentName }, lateAction: null, viewing: null, recordId: null, pending: [], error: null, stopped: false, refreshing: false, refreshFailed: [], releasedFrom: null, answersLost: false });
    try {
      const run = await runLookup(tool, rawInputs, {
        findRequest: deps.findRequest,
        envVars: deps.envVars,
        send: deps.send,
        scripts: deps.scripts,
        share: deps.share,
        signal: controller.signal,
        id: deps.id,
        onCallStart: (id) => {
          deps.onCallStart?.();
          this.set({ sending: [...this.state.sending, id] });
        },
        onCall: (r) => {
          deps.onCall?.(r);
          if (!this.onPage(page)) return;
          this.set({ results: { ...this.state.results, [r.callId]: r }, stamps: { ...this.state.stamps, [r.callId]: { at: startedMs(startedAt), inputs } }, sending: this.state.sending.filter((id) => id !== r.callId) });
        },
        pickRow: ({ call, result, rows }) => {
          // Only a table block can show the rows to choose from; without one the first row is used.
          if (!tool.blocks.some((b) => b.type === "table" && b.callId === call.id)) return Promise.resolve(0);
          this.set({ results: { ...this.state.results, [call.id]: result }, pending: [...this.state.pending, { callId: call.id, rows }] });
          return new Promise<number | null>((resolve) => {
            this.picks.set(call.id, (i) => {
              this.picks.delete(call.id);
              this.set({ pending: this.state.pending.filter((p) => p.callId !== call.id || p.listId !== undefined) });
              resolve(i);
            });
          });
        },
        pickItem: ({ call, list, items }) => {
          const again = rememberedIndex(list, items, earlier[call.id]?.picks?.[list.id]);
          if (again !== null) return Promise.resolve(again);
          // Only a table block on this list can show the items to choose from; without one the first item is used.
          if (!tool.blocks.some((b) => b.type === "table" && b.callId === call.id && b.listId === list.id)) return Promise.resolve(0);
          this.set({ pending: [...this.state.pending, { callId: call.id, listId: list.id, rows: items }] });
          return new Promise<number | null>((resolve) => {
            const key = pickKey(call.id, list.id);
            this.picks.set(key, (i) => {
              this.picks.delete(key);
              this.set({ pending: this.state.pending.filter((p) => !(p.callId === call.id && p.listId === list.id)) });
              resolve(i);
            });
          });
        },
      });
      const results: Record<string, CallResult> = {};
      for (const r of run.results) results[r.callId] = r;
      const record: LookupRecord = { ...run, toolName: tool.name, environmentName: deps.environmentName, environmentId: deps.environmentId ?? null, setup: setup.calls };
      const stamp = { at: startedMs(run.startedAt), inputs: run.inputs };
      // The page was taken away while this ran (the tool changed): the lookup is still saved, but not put back.
      if (this.onPage(page)) this.set({ results, sending: [], running: false, startedAt: run.startedAt, stamps: Object.fromEntries(run.results.map((r) => [r.callId, stamp])), recordId: tool.settings.keepHistory ? run.id : null, pending: [], stopped: run.stopped, ranAt: Date.now() });
      if (!run.stopped) await this.record(tool, results, stamp, deps);
      try {
        await (deps.save ?? saveLookup)(record, tool.settings.keepHistory);
      } catch {
        // History is a convenience: the answers on screen are still good.
      }
      return record;
    } catch (e) {
      const message = e instanceof ToolNotRunnableError ? `Look up can't start: ${e.message}` : `The lookup stopped with an error: ${e instanceof Error ? e.message : String(e)}`;
      this.set({ running: false, sending: [], pending: [], error: message });
      return null;
    } finally {
      if (this.abort === controller) {
        this.abort = null;
        this.picks.clear();
      }
    }
  }
}

/** One ToolSession per tool, created when first needed and kept for the life of the app, so a lookup carries on while another tool or section is shown. */
/** A hidden tool's answers may be let go from memory once it has been hidden this long (and is idle; see ToolSession.release). */
export const RELEASE_HIDDEN_AFTER_MS = 60_000;

export class SessionRegistry {
  private sessions = new Map<string, ToolSession>();
  private listeners = new Set<() => void>();
  private version = 0;
  private openId: string | null = null;
  /** When each tool stopped being the one on screen (ms). */
  private hiddenAt = new Map<string, { at: number }>();

  open(toolId: string | null, now = Date.now()) {
    if (this.openId !== null && this.openId !== toolId) this.hiddenAt.set(this.openId, { at: now });
    this.openId = toolId;
    if (toolId !== null) this.hiddenAt.delete(toolId);
  }

  /**
   * Lets go of the response bodies of every tool that is not on screen and has been hidden at least `minHiddenMs`, where its saved lookup
   * holds them exactly (ToolSession.release). A tool opened while its saved copy is being read keeps its bodies. Returns the tools let go.
   */
  async releaseHidden(load: LoadLookup, now = Date.now(), minHiddenMs = RELEASE_HIDDEN_AFTER_MS): Promise<string[]> {
    const released: string[] = [];
    await Promise.all(
      [...this.sessions.values()].map(async (s) => {
        const hidden = this.hiddenAt.get(s.toolId);
        if (s.toolId === this.openId || (hidden && now - hidden.at < minHiddenMs)) return;
        if (await s.release(load, () => this.openId !== s.toolId && this.hiddenAt.get(s.toolId) === hidden)) released.push(s.toolId);
      }),
    );
    return released;
  }

  get = (toolId: string): ToolSession => {
    let s = this.sessions.get(toolId);
    if (!s) {
      s = new ToolSession(toolId);
      s.subscribe(() => {
        this.version++;
        this.listeners.forEach((l) => l());
      });
      this.sessions.set(toolId, s);
    }
    return s;
  };

  /** Ids of tools with a lookup running. */
  runningIds = (): string[] => [...this.sessions.values()].filter((s) => s.getState().running).map((s) => s.toolId);

  /** Changes on any session's change; for useSyncExternalStore. */
  getVersion = (): number => this.version;

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  /** Stops every running lookup and forgets a tool's session (the tool was deleted). */
  drop(toolId: string) {
    this.sessions.get(toolId)?.stop();
    this.sessions.delete(toolId);
    this.hiddenAt.delete(toolId);
  }
}

/** Use mode's sessions. They belong to the app, so a lookup goes on whatever page is open. */
export const toolSessions = new SessionRegistry();
/** Editing has its own (its inputs and the answers it looks up), so they never mix with the ones of using the tool. */
export const buildSessions = new SessionRegistry();

/** The rows a pending pick-a-row call (or, with `listId`, one list of a call) is offering, if any. */
export function pendingRows(state: SessionState, callId: string, listId?: string): unknown[] | null {
  return state.pending.find((p) => p.callId === callId && p.listId === listId)?.rows ?? null;
}
