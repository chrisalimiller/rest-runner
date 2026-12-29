import { getActiveEnvironmentId } from "../activeEnvironment";
import { subscribeCertificates } from "../certificates";
import { loadEnvironments } from "../environments";
import { getRequestTimeoutSeconds, getResponseLimit, sendRequest } from "../http";
import { createItemState } from "../itemState";
import { libraryStore, type LibraryState } from "../library/libraryStore";
import { lookupJob } from "../runs/jobs/lookup";
import { clearRuns } from "../runs/runStore";
import { startRun } from "../runs/startRun";
import { requestLookup, type PickableRequest } from "../testing/requestSources";
import { requestScriptRunner } from "../requestScripts";
import { isDirty, saveBlockers, tidyTool, uniqueName } from "./builder";
import { fillBlankTool, toolFromRequest } from "./fromRequest";
import { CallShare } from "./callShare";
import type { CallSharing } from "./engine";
import { environmentDeps, resolveToolEnvironment, type EnvironmentDeps } from "./environment";
import { clearToolLayoutState } from "./layoutState";
import { clearLookups, listLookups } from "./lookupStore";
import { alertMessage, metricsRecorder } from "./metrics";
import { deleteMetrics, metricsSink, notifyMetrics } from "./metricsStore";
import { buildSessions, toolSessions } from "./session";
import type { Suggestion } from "./suggest";
import { loadTools, newTool } from "./tools";
import type { LookupRecord, Tool } from "./types";

/** What the pages of tools remember while the app is open, and what their lookups share. It is kept outside React, so an edit that is not saved outlives its tab. */

export interface Starter {
  callId: string;
  focusKey: number;
  askFor: string[];
  applied: { blockId: string; views: Suggestion[]; shownIndex: number } | null;
}

export interface ToolView {
  /** Edits made in Build. They are kept, and the tool saved, only by Save. */
  draft: Tool | null;
  starter: Starter | null;
  /** A block whose request is missing asked for Build with that block selected. */
  buildSelect: string | null;
  /** A call added from elsewhere: editing brings it into view. */
  revealCall: string | null;
  /** The tool was just made from a request that can run at once: its page starts the first sample. */
  sampleWaits: boolean;
  notice: string | null;
  /** The saved lookups, newest first. */
  recents: LookupRecord[];
}

export const toolViews = createItemState<ToolView>({ draft: null, starter: null, buildSelect: null, revealCall: null, sampleWaits: false, notice: null, recents: [] });

export const savedTool = (id: string) => libraryStore.get().tools.find((t) => t.id === id);

// ---- Drafts -----------------------------------------------------------------

/** The tools as the pages last changed them. A tool that differs was changed elsewhere, by an import or its Undo. */
let known: Tool[] | null = null;
let own = false;
const listed = new Set<string>();

/** Every change of tools that must leave their drafts alone goes through here. */
export function changeTools(change: (now: LibraryState) => LibraryState, options?: { onlyIfStored?: boolean; move?: boolean }): boolean {
  own = true;
  try {
    return libraryStore.update(change, options).stored;
  } finally {
    own = false;
    known = libraryStore.get().tools;
  }
}

function dropStaleDrafts(): void {
  const { tools } = libraryStore.get();
  const before = known;
  known = tools;
  if (own || !before || before === tools) return;
  for (const id of listed) {
    const [was, is] = [before.find((t) => t.id === id), tools.find((t) => t.id === id)];
    if (was !== is && (!was || !is || JSON.stringify(was) !== JSON.stringify(is))) setDraft(id, null);
  }
}

export function setDraft(id: string, draft: Tool | null): void {
  if (draft) listed.add(id);
  else listed.delete(id);
  toolViews.set(id, { draft });
}

export const isToolDirty = (id: string) => isDirty(savedTool(id), toolViews.get(id).draft ?? undefined);
/** The tools with edits that are not saved. */
export const dirtyTools = () => [...listed].filter(isToolDirty);

/** A setting changed outside Build applies to the draft too, so Save does not undo it. */
export function patchTool(id: string, patch: (tool: Tool) => Tool, options?: { onlyIfStored?: boolean }): boolean {
  const stored = changeTools((now) => ({ ...now, tools: now.tools.map((t) => (t.id === id ? patch(t) : t)) }), options);
  if (!stored && options?.onlyIfStored) return false;
  const { draft } = toolViews.get(id);
  if (draft) setDraft(id, patch(draft));
  return stored;
}

export type Say = (toast: { message: string; onUndo?: () => void; action?: { label: string; onAction: () => void }; onExpire?: () => void; ms?: number }) => void;

/** Saves the tool. Turning "Keep recent lookups" off removes what was kept, after an Undo notice. */
export function saveTool(next: Tool, say: Say): boolean {
  const keptHistory = savedTool(next.id)?.settings.keepHistory;
  if (!changeTools((now) => ({ ...now, tools: now.tools.map((t) => (t.id === next.id ? next : t)) }), { onlyIfStored: true })) {
    say({ message: "Could not save the tool. Free up local storage and try again." });
    return false;
  }
  if (keptHistory && !next.settings.keepHistory) removeLookupsWithUndo(next.id, true, say);
  return true;
}

/** Keeps the draft: prunes mappings no longer used, closes gaps between rows, and saves. False when it cannot be saved. */
export function saveDraft(id: string, say: Say): boolean {
  const { draft } = toolViews.get(id);
  if (!draft) return true;
  const requests = requestLookup();
  if (saveBlockers(draft, requests).length > 0) return false;
  if (!saveTool(tidyTool(draft, requests), say)) return false;
  setDraft(id, null);
  return true;
}

/** Discards the draft, with an Undo toast that restores it (and calls `onUndo` to return to editing). */
export function discardDraft(id: string, say: Say, onUndo?: () => void): boolean {
  const saved = savedTool(id);
  const { draft, starter } = toolViews.get(id);
  const dirty = isDirty(saved, draft ?? undefined);
  setDraft(id, null);
  if (starter) toolViews.set(id, { starter: null });
  if (!dirty || !draft) return false;
  const snapshot = draft;
  const savedBefore = saved ? JSON.stringify(saved) : null;
  say({
    message: "Discarded edits",
    onUndo: () => {
      const current = savedTool(id);
      if (!current || toolViews.get(id).draft || (savedBefore !== null && JSON.stringify(current) !== savedBefore)) return;
      setDraft(id, snapshot);
      onUndo?.();
    },
  });
  return true;
}

// ---- Saved lookups ----------------------------------------------------------

export async function readRecents(toolId: string): Promise<LookupRecord[]> {
  const recents = await listLookups(toolId);
  toolViews.set(toolId, { recents });
  return recents;
}

/** `turnedOff`: the keep-lookups switch was just turned off, so Undo turns it back on. */
export function removeLookupsWithUndo(toolId: string, turnedOff: boolean, say: Say): void {
  const couldNotClear = () => say({ message: "Could not clear saved lookups." });
  void clearRuns(`tool:${toolId}`).then((cleared) => {
    const kept = cleared.pinnedKept === 0 ? "" : ` Kept ${cleared.pinnedKept} pinned ${cleared.pinnedKept === 1 ? "lookup" : "lookups"}.`;
    if (cleared.count === 0) {
      if (kept) say({ message: `Removed 0 saved lookups.${kept}` });
      return;
    }
    void readRecents(toolId).catch(() => {});
    const undoClear = () => {
      void cleared.undo().then(
        () => {
          if (turnedOff) patchTool(toolId, (t) => ({ ...t, settings: { ...t.settings, keepHistory: true } }));
          void readRecents(toolId).catch(() => {});
        },
        () =>
          say({
            message: "Could not undo clearing saved lookups. They are still hidden.",
            action: { label: "Retry", onAction: undoClear },
          }),
      );
    };
    say({
      message: `Removed ${cleared.count} saved ${cleared.count === 1 ? "lookup" : "lookups"}.${kept}${turnedOff ? " Future lookups won’t be saved." : ""}`,
      onUndo: undoClear,
      onExpire: () => void cleared.commit().catch(() => {
        void readRecents(toolId).catch(() => {});
        say({ message: "Could not finish clearing saved lookups. They stay hidden and will be retried on restart." });
      }),
    });
  }, couldNotClear);
}

// ---- Lookups ----------------------------------------------------------------

// Use mode's lookups send identical read calls once, and reuse answers of calls with a "Reuse answers" time. Build's sample runs never do.
const callShare = new CallShare();
/** Lets go of stored answers, such as those fetched with other variables. */
export const forgetAnswers = () => callShare.clear();
// Changes with the certificates, so no answer fetched over the old ones is reused (the key holds it, and the store is emptied too).
let certificateRevision = 0;

// Read at send time, in case the environment changed since the page was drawn.
export const sendingTo = (t: Tool) => environmentDeps(resolveToolEnvironment(t, loadEnvironments(), getActiveEnvironmentId()));

/** What Use mode's calls share under: the tool's environment, certificates and response size limit. `fresh` (Refresh, Retry) skips stored answers. */
export const shareFor = (on: EnvironmentDeps, fresh: boolean): CallSharing => ({
  cache: callShare,
  environmentId: on.environmentId,
  transportRevision: `${certificateRevision}:${getResponseLimit()}:${getRequestTimeoutSeconds()}`,
  fresh,
});

/** Tools deleted while their Undo notice is still open: they are not in the list, but their readings stay until the notice is over. */
const undoing = new Set<string>();
/**
 * The tools whose readings are kept: the ones in the list, the ones stored (a delete that storage refused brings the tool back at the
 * next start) and the ones whose delete can still be undone. Read when it is needed, so a tool added or put back since is in it.
 */
const liveToolIds = (): ReadonlySet<string> => new Set([...libraryStore.get().tools.map((t) => t.id), ...loadTools().map((t) => t.id), ...undoing]);

let alertTo: Say = () => {};
// Stores the readings of fields with Keep history after a lookup or refresh in Use mode (Build's sample runs store none).
// The app has no system notifications, so an alert (a Critical or Warning colour rule that just started to match) is a toast.
export const recordMetrics = metricsRecorder(metricsSink, (t, alerts, origin) => alertTo({ message: alertMessage(t.name, alerts, origin) }), notifyMetrics, liveToolIds);

/** Look up, or Retry of the whole lookup (`fresh`: answers a call keeps are not reused). */
export function lookUp(t: Tool, fresh = false): void {
  const env = sendingTo(t);
  if (env) startRun(lookupJob(t, env, { findRequest: requestLookup(), record: recordMetrics, share: shareFor(env, fresh) }), { ask: false });
}

/** Build's sample: answers to Build's own session. Nothing is saved to history. */
export function runToolSample(t: Tool, env: EnvironmentDeps): void {
  void buildSessions.get(t.id).lookup(t, { ...env, findRequest: requestLookup(), send: sendRequest, scripts: requestScriptRunner(), save: async () => {} });
}

/** Makes a tool from a saved request, or fills the blank one given. It stays a draft until Save; a new tool is in the library, still empty. */
export function toolFromPick(pick: PickableRequest, into?: Tool): { id: string; runsAtOnce: boolean } {
  const on = resolveToolEnvironment(into ?? newTool(), loadEnvironments(), getActiveEnvironmentId());
  let made = toolFromRequest(pick.request, on.usable ? on.environment : null, pick.id);
  if (into) made = fillBlankTool(into, made);
  else made = { ...made, tool: { ...made.tool, name: uniqueName(made.tool.name, libraryStore.get().tools.map((t) => t.name)) } };
  const { tool } = made;
  if (!into) changeTools((now) => ({ ...now, tools: [...now.tools, { ...tool, inputs: [], calls: [], blocks: [] }] }));
  setDraft(tool.id, tool);
  toolViews.set(tool.id, { buildSelect: null, starter: { callId: made.callId, focusKey: Date.now(), askFor: tool.inputs.map((i) => i.label || i.name), applied: null } });
  return { id: tool.id, runsAtOnce: made.runsAtOnce };
}

/** Call after the tool left the library. The function it returns ends the time for Undo: `back` when it was undone. */
export function forgetTool(id: string): (back: boolean) => void {
  toolSessions.drop(id);
  buildSessions.drop(id);
  setDraft(id, null);
  undoing.add(id);
  return (back) => {
    undoing.delete(id);
    // Its saved lookups and kept readings go when the Undo time has passed, unless a tool with that id is back by then (added or imported again).
    if (back || liveToolIds().has(id)) return;
    void clearLookups(id);
    void deleteMetrics(id).catch(() => {});
    clearToolLayoutState(id);
  };
}

/** Starts what tools need whatever page is open. `say` shows alerts. Returns how to stop it. */
export function startTools(say: Say): () => void {
  alertTo = say;
  known = libraryStore.get().tools;
  const offs = [
    libraryStore.subscribe(dropStaleDrafts),
    subscribeCertificates(() => {
      certificateRevision += 1;
      callShare.clear();
    }),
  ];
  // Readings of a tool that is gone (deleted, and the app closed before the notice ended) are removed when the app opens.
  void metricsSink.removeOrphans(liveToolIds()).catch(() => {});
  return () => offs.forEach((off) => off());
}
