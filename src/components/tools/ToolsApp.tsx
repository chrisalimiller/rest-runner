import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { setBusy } from "../../lib/busyWork";
import { loadCollections } from "../../lib/collections";
import { getActiveEnvironmentId, setActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { guardFor, loadEnvironments } from "../../lib/environments";
import { lostLockNote, environmentDeps, resolveToolEnvironment, type EnvironmentDeps } from "../../lib/tools/environment";
import { requireStoredWrites, storePendingWrites, UNSAVED_FIRST } from "../../lib/pendingWrites";
import { useEnvironments, type EnvironmentsChange } from "../useEnvironments";
import type { RequestLookup } from "../../lib/flows/flows";
import { libraryStore, maskAnswers, useLibrary, type LibraryState } from "../../lib/library/libraryStore";
import { subscribeCertificates } from "../../lib/certificates";
import { getRequestTimeoutSeconds, getResponseLimit, sendRequest } from "../../lib/http";
import { saveTextFile } from "../../lib/saveFile";
import { storedSecrets } from "../../lib/secrets";
import { setSectionStatus } from "../../lib/sectionStatus";
import { omitIds, reinsert, removeById } from "../../lib/listUndo";
import { isString, load, save } from "../../lib/storage";
import { setLeaveGuard } from "../../lib/unsavedWork";
import { useScriptRunner } from "../../lib/testing/useScriptRunner";
import { listPickableRequests, requestLookup, type PickableRequest } from "../../lib/testing/requestSources";
import { connectSuggestion, isDirty, saveBlockers, tidyTool, uniqueName } from "../../lib/tools/builder";
import { CallShare } from "../../lib/tools/callShare";
import { canRetryAlone, writeCallGuard, type CallSharing, type WriteGuard } from "../../lib/tools/engine";
import { applyTopSuggestion, fillBlankTool, isBlankTool, toolFromRequest, viewStillShown } from "../../lib/tools/fromRequest";
import { clearToolLayoutState } from "../../lib/tools/layoutState";
import { onRunsRemoved } from "../../lib/runs/runStore";
import { clearLookups, countLookups, getLookup, listLookups } from "../../lib/tools/lookupStore";
import { alertMessage, metricsRecorder } from "../../lib/tools/metrics";
import { deleteMetrics, metricsSink, notifyMetrics, seriesFor } from "../../lib/tools/metricsStore";
import { refreshBlocker, runInFlight, withRefresh } from "../../lib/tools/refresh";
import { sampleCollection, sampleTool, SAMPLE_COLLECTION_NAME } from "../../lib/tools/sample";
import { answersElsewhere, RELEASE_HIDDEN_AFTER_MS, SessionRegistry, type AnswersFrom, type SessionState, type ToolSession } from "../../lib/tools/session";
import type { Suggestion } from "../../lib/tools/suggest";
import { snapshotFileName, toToolSnapshot } from "../../lib/tools/snapshot";
import { inputProblems } from "../../lib/tools/inputs";
import { loadTools, newTool, validateTool } from "../../lib/tools/tools";
import { describeToolsImport, importToolsFile, readToolsShare, toToolsFile, type ToolsImport } from "../../lib/tools/toolsFile";
import { buildSamples, type ToolSample } from "../../lib/tools/toolsShare";
import { openImportDialogWith } from "../../lib/importDialog";
import type { LookupRecord, Tool, ToolEnvironment, ToolRefresh } from "../../lib/tools/types";
import { callView, environmentNames, lookupAsText, requestLine } from "../../lib/tools/view";
import type { ShellCommand, ShellProps } from "../../Root";
import { SectionVariablesPanel } from "../variables/SectionVariablesPanel";
import { TrashIcon, ExportIcon } from "../shell/Icons";
import { OverflowMenu } from "../shell/OverflowMenu";
import { useToast } from "../shell/Toast";
import { TopBar } from "../shell/TopBar";
import { TitleSwitcher } from "../shell/TitleSwitcher";
import { preventRepeatedButtonActivation, useProductionConfirm } from "../shell/ConfirmProductionDialog";
import { useCollapsed } from "../shell/useCollapsed";
import { navHandleProps, useNavWidth } from "../useNavWidth";
import { useViewportWidth } from "../useViewportWidth";
import { ConfirmActionDialog } from "./ConfirmActionDialog";
import { EnvironmentBar, environmentLabel } from "./EnvironmentBar";
import { StartFromRequest } from "./StartFromRequest";
import { ToolBuild, type StarterHints } from "./ToolBuild";
import { UnsavedDialog } from "./UnsavedDialog";
import { ToolsSidebar } from "./ToolsSidebar";
import { ToolUse } from "./ToolUse";
import { useAutoRefresh, useDocumentVisible, useToolSession } from "./useToolSession";
import "./tools.css";
import "../panelsSidebarMotion.css";

const OPEN_TOOL_KEY = "rest-runner.tool-open";
const MODE_KEY = "rest-runner.tools-mode";

interface Starter {
  toolId: string;
  callId: string;
  focusKey: number;
  askFor: string[];
  applied: { blockId: string; views: Suggestion[]; shownIndex: number } | null;
}

export type ToolsMode = "use" | "build";

interface Props {
  /** True when Tools is on screen. */
  active: boolean;
  shell: ShellProps;
  command: ShellCommand | null;
}

const savedTools = () => libraryStore.get().tools;

/**
 * Tools mode: small lookup pages. Use mode (the default) runs a tool and shows its blocks; Build mode edits it.
 * Each tool follows the app's environment or is locked to one (see resolveToolEnvironment), and keeps its own lookup session, so a lookup keeps
 * running while another tool or section is on screen.
 */
export function ToolsApp({ active, shell, command }: Props) {
  const compactTools = useViewportWidth() < 1100;
  const [navCollapsed, toggleNav, navAnimating] = useCollapsed("rest-runner.tools-nav-collapsed");
  const layoutRef = useRef<HTMLDivElement>(null);
  const nav = useNavWidth("rest-runner.tools-nav-width", layoutRef, 240);
  const tools = useLibrary("tools");
  /** The tools as this section last changed or showed them. A list that differs was changed elsewhere, by an import or its Undo. */
  const knownTools = useRef(tools);
  const updateLibrary = useCallback((change: (now: LibraryState) => LibraryState, options?: { onlyIfStored: boolean }): boolean => {
    const { stored } = libraryStore.update(change, options);
    knownTools.current = savedTools();
    return stored;
  }, []);
  const setTools = useCallback((change: (tools: Tool[]) => Tool[]) => updateLibrary((now) => ({ ...now, tools: change(now.tools) })), [updateLibrary]);
  const [openToolId, setOpenToolId] = useState<string | null>(() => load<string | null>(OPEN_TOOL_KEY, null, isString));
  const [mode, setMode] = useState<ToolsMode>(() => (load<string>(MODE_KEY, "use") === "build" ? "build" : "use"));
  const sampleConfirm = useProductionConfirm(active && mode === "build");
  /** A block whose request is missing asked for Build with that block selected (see Choose another request). */
  const [buildSelect, setBuildSelect] = useState<string | null>(null);
  const { environments, readEnvironments, storeEnvironments } = useEnvironments();
  const collections = useLibrary("collections", active);
  const findRequest = useMemo(() => requestLookup(collections), [collections]);
  const [recents, setRecents] = useState<LookupRecord[]>([]);
  /** Lookup ids hidden by Clear history / Keep off whose Undo toast is still open. Reloads from the store skip them. */
  const pendingRemoval = useRef<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const registry = useMemo(() => new SessionRegistry(), []);
  // Build mode has its own sessions (sample inputs and Run with sample answers), so they never mix with Use mode's.
  const buildRegistry = useMemo(() => new SessionRegistry(), []);
  // Edits made in Build mode, by tool id. They are kept (and the tool saved) only by Save.
  const [drafts, setDrafts] = useState<Record<string, Tool>>({});
  const [starter, setStarter] = useState<Starter | null>(null);
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);
  // The confirm step of an Action button: the dialog on screen, and the answer it will give.
  const [asking, setAsking] = useState<{ action: string; request: string; toolId: string; environmentId: string | null; environmentName: string; guard: WriteGuard | null; text?: string; answer: (ok: boolean) => void } | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const scripts = useScriptRunner();
  // Use mode's lookups send identical read calls once, and reuse answers of calls with a "Reuse answers" time. Build's sample runs never do.
  const callShare = useMemo(() => new CallShare(), []);
  // Bumped when certificates change, so no answer fetched over the old ones is reused (the key holds it, and the store is emptied too).
  const certificateRevision = useRef(0);
  useEffect(
    () =>
      subscribeCertificates(() => {
        certificateRevision.current += 1;
        callShare.clear();
      }),
    [callShare],
  );
  const sendingTo = (t: Tool) => environmentDeps(resolveToolEnvironment(t, loadEnvironments(), getActiveEnvironmentId()));
  /** What Use mode's calls share under: the tool's environment, certificates and response size limit. `fresh` (Refresh, Retry) skips stored answers. */
  const shareFor = useCallback(
    (on: EnvironmentDeps, fresh: boolean): CallSharing => ({ cache: callShare, environmentId: on.environmentId, transportRevision: `${certificateRevision.current}:${getResponseLimit()}:${getRequestTimeoutSeconds()}`, fresh }),
    [callShare],
  );
  const toast = useToast();
  /** Tools deleted while their Undo notice is still open: they are not in the list, but their readings stay until the notice is over. */
  const undoing = useRef(new Set<string>());
  /**
   * The tools whose readings are kept: the ones in the list, the ones stored (a delete that storage refused brings the tool back at the
   * next start) and the ones whose delete can still be undone. Read when it is needed, so a tool added or put back since is in it.
   */
  const liveToolIds = useCallback((): ReadonlySet<string> => new Set([...savedTools().map((t) => t.id), ...loadTools().map((t) => t.id), ...undoing.current]), []);
  // Stores the readings of fields with Keep history after a lookup or refresh in Use mode (Build's sample runs store none).
  // The app has no system notifications, so an alert (a Critical or Warning colour rule that just started to match) is a toast.
  const recordMetrics = useMemo(() => metricsRecorder(metricsSink, (t, alerts, origin) => toast.show({ message: alertMessage(t.name, alerts, origin) }), notifyMetrics, liveToolIds), [toast, liveToolIds]);
  // Readings of a tool that is gone (deleted, and the app closed before the notice ended) are removed when the app opens.
  useEffect(() => void metricsSink.removeOrphans(liveToolIds()).catch(() => {}), [liveToolIds]);

  useEffect(() => {
    if (!libraryStore.store("tools")) setNotice("Could not save tools: local storage is full.");
  }, [tools]);
  useEffect(() => {
    save(OPEN_TOOL_KEY, openToolId);
  }, [openToolId]);
  useEffect(() => {
    save(MODE_KEY, mode);
  }, [mode]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  // Environments are edited in the other sections; pick up changes whenever Tools is shown.
  useEffect(() => {
    if (active) readEnvironments();
  }, [active]);
  // Unsaved Build edits are kept only for tools that did not change elsewhere: they were made against the old one.
  useEffect(() => {
    const before = knownTools.current;
    if (tools === before) return;
    knownTools.current = tools;
    const same = (id: string) => JSON.stringify(before.find((t) => t.id === id)) === JSON.stringify(tools.find((t) => t.id === id));
    setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([id]) => same(id))));
  }, [tools]);

  const tool = tools.find((t) => t.id === openToolId) ?? null;
  const session = registry.get(tool?.id ?? "");
  const state = useToolSession(session);
  const visibleUseToolId = active && mode === "use" ? tool?.id ?? null : null;
  useEffect(() => registry.open(visibleUseToolId), [registry, visibleUseToolId]);
  useEffect(() => {
    const id = window.setInterval(() => void registry.releaseHidden(getLookup), RELEASE_HIDDEN_AFTER_MS);
    return () => window.clearInterval(id);
  }, [registry]);
  useEffect(() => {
    if (visibleUseToolId !== null && state.releasedFrom !== null) void session.restore(getLookup);
  }, [session, state.releasedFrom, visibleUseToolId]);
  const buildSession = buildRegistry.get(tool?.id ?? "");
  const buildState = useToolSession(buildSession);
  const draft = tool ? drafts[tool.id] : undefined;
  const dirty = isDirty(tool ?? undefined, draft);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const toolProblems = useMemo(() => (tool ? validateTool(tool, findRequest) : []), [tool, findRequest]);
  // What is typed in the inputs now can stop Look up too: a value that is not a number, a derived value that cannot be worked out.
  const problems = useMemo(() => (tool ? [...toolProblems, ...inputProblems(tool, state.inputs)] : []), [tool, toolProblems, state.inputs]);
  const appEnvironmentId = useActiveEnvironmentId();
  // Read the environment again at send time in case it changed since render.
  const on = tool ? resolveToolEnvironment(tool, environments, appEnvironmentId) : null;
  const environment = on?.usable ? on.environment : null;
  const toolEnvironmentId = on && !on.usable ? on.environmentId : environment?.id ?? null;
  const toolEnvironmentName = on && !on.usable ? "Deleted environment" : environmentLabel(environment);
  const questionCurrent = active && asking && on?.usable && asking.toolId === tool?.id
    && asking.environmentId === (environment?.id ?? null) && asking.environmentName === environmentLabel(environment);
  useEffect(() => {
    if (asking && !questionCurrent) {
      asking.answer(false);
      setAsking(null);
    }
  }, [asking, questionCurrent]);
  const guard = writeCallGuard(environment);

  const retryAlone = (t: Tool, s: SessionState, callId: string, requests: RequestLookup, env: Pick<EnvironmentDeps, "environmentId" | "environmentName">) =>
    canRetryAlone(t, callId, requests) && answersElsewhere(s, { id: env.environmentId, name: env.environmentName }) === null;
  const displayedEnvironment = { environmentId: environment?.id ?? null, environmentName: environment?.name };

  const blockedBy = (s: SessionState, t = tool): string | undefined => {
    if (on && !on.usable) return "The locked environment was deleted.";
    if (t?.calls.every((c) => c.write) && Object.keys(s.results).length === 0) return undefined;
    const from = answersElsewhere(s, { id: environment?.id ?? null, name: environment?.name });
    return from === null ? undefined : `The answers are from ${from}. Look up again first.`;
  };

  // Re-render when any session changes (the sidebar shows which tools are running).
  useSyncExternalStore(registry.subscribe, registry.getVersion);
  useSyncExternalStore(buildRegistry.subscribe, buildRegistry.getVersion);
  const runningIds = registry.runningIds();
  const anyRunning = runningIds.length > 0 || buildRegistry.runningIds().length > 0;
  useEffect(() => setBusy("tools", anyRunning), [anyRunning]);
  const lookingUp = runningIds.length > 0;
  useEffect(() => setSectionStatus("tools", { running: lookingUp }), [lookingUp]);

  /**
   * Hides a tool's saved lookups with an Undo toast; they are removed when the toast expires.
   * `turnedOff`: the keep-lookups switch was just turned off, so Undo turns it back on.
   */
  const removeLookupsWithUndo = useCallback(
    (toolId: string, turnedOff: boolean) => {
      void Promise.all([listLookups(toolId), countLookups(toolId)]).then(([all, count]) => {
        const list = omitIds(all, pendingRemoval.current);
        if (list.length === 0) return;
        const ids = list.map((r) => r.id);
        for (const id of ids) pendingRemoval.current.add(id);
        const release = () => ids.forEach((id) => pendingRemoval.current.delete(id));
        setRecents((r) => (r.length && r[0].toolId === toolId ? [] : r));
        toast.show({
          message: `Removed ${count} saved ${count === 1 ? "lookup" : "lookups"}${turnedOff ? "; this tool keeps none now" : ""}`,
          onUndo: () => {
            release();
            if (turnedOff) {
              const on = (t: Tool): Tool => ({ ...t, settings: { ...t.settings, keepHistory: true } });
              setTools((l) => l.map((t) => (t.id === toolId ? on(t) : t)));
              setDrafts((d) => (d[toolId] ? { ...d, [toolId]: on(d[toolId]) } : d));
            }
            if (toolRef.current?.id === toolId) setRecents(list);
          },
          // The older ones, which the list does not show, go too.
          onExpire: () => void clearLookups(toolId, list[0].startedAt).finally(release),
        });
      });
    },
    [toast, setTools],
  );

  const updateTool = useCallback(
    (next: Tool) => {
      // Turning "keep recent lookups" off removes what was kept, after an Undo toast.
      const before = savedTools().find((t) => t.id === next.id);
      if (before?.settings.keepHistory && !next.settings.keepHistory) removeLookupsWithUndo(next.id, true);
      setTools((list) => list.map((t) => (t.id === next.id ? next : t)));
    },
    [removeLookupsWithUndo, setTools],
  );

  /** Changes the draft (Build mode edits). The saved tool stays as it is until Save. */
  const editDraft = useCallback((next: Tool) => setDrafts((d) => ({ ...d, [next.id]: next })), []);
  const dropDraft = useCallback((id: string) => {
    setDrafts((d) => {
      if (!(id in d)) return d;
      const { [id]: _gone, ...rest } = d;
      void _gone;
      return rest;
    });
  }, []);

  /** Keeps the draft: prunes mappings no longer used, closes gaps between rows, and saves through updateTool. False when it cannot be saved. */
  const saveDraft = (): boolean => {
    if (!tool || !draft) return true;
    const requests = requestLookup();
    if (saveBlockers(draft, requests).length > 0) return false;
    updateTool(tidyTool(draft, requests));
    dropDraft(tool.id);
    return true;
  };

  /** Runs `go` now, or after asking what to do with unsaved Build edits. */
  const guarded = (go: () => void) => {
    if (dirtyRef.current) setLeaving({ go });
    else go();
  };

  const toolRef = useRef<Tool | null>(null);
  const refreshRecents = useCallback((toolId: string) => {
    listLookups(toolId)
      .then((list) => {
        if (toolRef.current?.id === toolId) setRecents(omitIds(list, pendingRemoval.current));
      })
      .catch(() => setRecents([]));
  }, []);
  // Saved runs were removed elsewhere, such as by Clear in Settings, or are back.
  useEffect(
    () =>
      onRunsRemoved(() => {
        const open = toolRef.current;
        if (open?.settings.keepHistory) refreshRecents(open.id);
      }),
    [refreshRecents],
  );

  /** Look up, or Retry of the whole lookup (`fresh`: answers a call keeps are not reused). */
  const lookUp = useCallback(
    async (t: Tool, fresh = false) => {
      const requests = requestLookup();
      const env = sendingTo(t);
      if (!env) return;
      const s = registry.get(t.id);
      const record = await s.lookup(t, { ...env, findRequest: requests, send: sendRequest, scripts: scripts.run, record: recordMetrics, share: shareFor(env, fresh) });
      if (record) {
        refreshRecents(t.id);
        // The status bar marks a lookup with problems that finished while another section was on screen.
        const failed = record.results.filter((r) => {
          const k = callView({ result: r, sending: false, lookingUp: false }).kind;
          return k === "http-error" || k === "network-error";
        }).length;
        setSectionStatus("tools", { failed, unseen: failed > 0 && !activeRef.current });
      }
    },
    [registry, scripts, refreshRecents, recordMetrics, shareFor],
  );
  /** Run with sample: the same lookup, on the draft, answering to Build mode's own session. Nothing is saved to history. */
  const runSample = (t: Tool) => {
    const env = sendingTo(t);
    if (!env) return;
    sampleConfirm.startOrAsk(env.environment, "Run with sample", t.name, () => {
      void buildRegistry.get(t.id).lookup(t, { ...env, findRequest: requestLookup(), send: sendRequest, scripts: scripts.run, save: async () => {} });
    });
  };
  /** Asks before an Action button sends: on a guarded environment, or when the block has confirm text. */
  const askToConfirm = useCallback((t: Tool, callId: string, env: EnvironmentDeps, guard: WriteGuard | null): Promise<boolean> => {
    const call = t.calls.find((c) => c.id === callId);
    const block = t.blocks.find((b) => b.type === "action" && b.callId === callId);
    const line = requestLine(call ? requestLookup()(call.requestId) : null);
    return new Promise<boolean>((resolve) =>
      setAsking({ toolId: t.id, environmentId: env.environmentId, environmentName: environmentLabel(env.environment), action: block?.title || call?.name || "Action", request: line ? `${line.method} ${line.path}` : "", guard, text: block?.text?.trim() || undefined, answer: resolve }),
    );
  }, []);
  const answerAsk = (ok: boolean) => {
    const current = tool && sendingTo(tool);
    asking?.answer(ok && !!questionCurrent && !!current && asking.environmentId === current.environmentId && asking.environmentName === environmentLabel(current.environment));
    setAsking(null);
  };
  /** An Action button: runs the write call with the answers on screen. Never part of Look up. */
  const runAction = useCallback(
    async (s: ToolSession, t: Tool, callId: string) => {
      const requests = requestLookup();
      const env = sendingTo(t);
      if (!env) return;
      const block = t.blocks.find((b) => b.type === "action" && b.callId === callId);
      await s.runAction(
        t,
        callId,
        { ...env, findRequest: requests, send: sendRequest, scripts: scripts.run, share: shareFor(env, true), confirm: (guard) => askToConfirm(t, callId, env, guard) },
        !!block?.text?.trim(),
      );
    },
    [scripts, askToConfirm, shareFor],
  );
  /**
   * Retry on one call: only that call when nothing reads its answer, else the whole lookup so what depends on it is refreshed.
   * `shared`: Use mode, where the retry skips stored answers; Build's session never shares.
   */
  const retry = async (s: ToolSession, t: Tool, callId: string, whole: () => void, shared: boolean, ask?: (env: EnvironmentDeps, go: () => void) => void) => {
    const requests = requestLookup();
    const env = sendingTo(t);
    if (!env) return;
    // Retry the whole lookup to avoid mixing environments on one page.
    if (!retryAlone(t, s.getState(), callId, requests, env)) return whole();
    const sendOne = () => s.retryCall(t, callId, { ...env, findRequest: requests, send: sendRequest, scripts: scripts.run, share: shared ? shareFor(env, true) : undefined });
    if (ask) {
      ask(env, () => void sendOne());
      return;
    }
    await sendOne();
  };
  /** Retry in a table cell: sends only that item of a call that runs once per item. */
  const retryItem = async (s: ToolSession, t: Tool, callId: string, index: number, shared: boolean, ask?: (env: EnvironmentDeps, go: () => void) => void) => {
    const env = sendingTo(t);
    if (!env) return;
    if (ask && answersElsewhere(s.getState(), { id: env.environmentId, name: env.environmentName }) !== null) return;
    const sendOne = () => s.retryItem(t, callId, index, { ...env, findRequest: requestLookup(), send: sendRequest, scripts: scripts.run, share: shared ? shareFor(env, true) : undefined });
    if (ask) {
      ask(env, () => void sendOne());
      return;
    }
    await sendOne();
  };
  /** A different row for a pick-a-row call, or a different item of one list: only the calls that read from it run again. */
  const changeRow = async (s: ToolSession, t: Tool, callId: string, index: number | null, listId: string | undefined, shared: boolean) => {
    const env = sendingTo(t);
    if (!env) return;
    const deps = { ...env, findRequest: requestLookup(), send: sendRequest, scripts: scripts.run, share: shared ? shareFor(env, false) : undefined };
    if (listId !== undefined) await s.changeListPick(t, callId, listId, index, deps);
    else await s.changePick(t, callId, index, deps);
  };
  const lookUpRef = useRef(lookUp);
  lookUpRef.current = lookUp;

  /**
   * What a quiet refresh (the whole page, or one block) needs to send. `fresh` for a block's Refresh button, which skips stored
   * answers; the tool's timed refresh reuses them while they last.
   */
  const refreshDeps = (t: Tool, fresh: boolean) => {
    const env = sendingTo(t);
    return env && { ...env, findRequest: requestLookup(), send: sendRequest, scripts: scripts.run, record: recordMetrics, share: shareFor(env, fresh) };
  };
  /** The refresh button of a block: that block's call and what reads from it, without blanking the page. */
  const refreshBlock = async (s: ToolSession, t: Tool, callId: string) => {
    const deps = refreshDeps(t, true);
    if (deps) await s.refreshCall(t, callId, deps);
  };
  // Use mode with the tool on screen: looks up again by itself when the tool's Refresh setting says so.
  const visible = useDocumentVisible() && active && mode === "use" && !!tool;
  const refreshPaused = tool?.refresh
    ? refreshBlocker(tool, { inputs: state.inputs, viewing: !!state.viewing, running: state.running, stopped: state.stopped, ranAt: state.ranAt }, problems.find((p) => p.level === "error")?.message ?? blockedBy(state) ?? null)
    : null;
  useAutoRefresh({
    refresh: tool?.refresh,
    pausedReason: refreshPaused,
    ranAt: state.ranAt,
    inFlight: runInFlight(state),
    visible,
    run: () => {
      const t = toolRef.current;
      const deps = t && refreshDeps(t, false);
      if (t && deps) void registry.get(t.id).refreshAll(t, deps);
    },
  });

  // Opening a tool shows its latest saved lookup without sending anything (unless the tool asks to run on open).
  const toolId = tool?.id ?? null;
  const runOnOpen = tool?.settings.runOnOpen ?? false;
  toolRef.current = tool;
  useEffect(() => {
    if (!toolId) {
      setRecents([]);
      return;
    }
    let on = true;
    setRecents([]);
    listLookups(toolId)
      .then((all) => {
        if (!on) return;
        const list = omitIds(all, pendingRemoval.current);
        setRecents(list);
        const s = registry.get(toolId);
        const st = s.getState();
        if (st.loaded) return;
        s.markLoaded();
        if (st.running || Object.keys(st.results).length > 0) return;
        const t = toolRef.current;
        if (runOnOpen && t) void lookUpRef.current(t);
        else if (list[0] && t) {
          const envs = loadEnvironments();
          const resolved = resolveToolEnvironment(t, envs, getActiveEnvironmentId());
          s.show(list[0], envs, resolved.usable ? resolved.environment?.id ?? null : undefined);
        }
      })
      .catch(() => on && registry.get(toolId).markLoaded());
    return () => {
      on = false;
    };
  }, [toolId, registry, runOnOpen]);

  useEffect(() => {
    if (!starter || starter.applied || !tool || starter.toolId !== tool.id) return;
    const applied = applyTopSuggestion(drafts[tool.id] ?? tool, starter.callId, buildState.results[starter.callId]);
    if (!applied) return;
    editDraft(applied.tool);
    setStarter({ ...starter, applied: { blockId: applied.blockId, views: applied.views, shownIndex: 0 } });
  }, [starter, tool, drafts, buildState.results, editDraft]);
  useEffect(() => {
    if (starter && starter.toolId !== openToolId) setStarter(null);
  }, [starter, openToolId]);
  const chooseStarterView = (index: number) => {
    if (!starter?.applied || !tool) return;
    const view = starter.applied.views[index];
    const cur = drafts[tool.id] ?? tool;
    if (!view || !cur.blocks.some((b) => b.id === starter.applied!.blockId)) return;
    editDraft(connectSuggestion(cur, starter.callId, view, starter.applied.blockId).tool);
    setStarter({ ...starter, applied: { ...starter.applied, shownIndex: index } });
  };
  const starterHints: StarterHints | null = (() => {
    if (!starter || !tool || starter.toolId !== tool.id) return null;
    const a = starter.applied;
    const block = a ? (draft ?? tool).blocks.find((b) => b.id === a.blockId) : undefined;
    return { focusKey: starter.focusKey, askFor: starter.askFor, views: a && viewStillShown(block, a.views[a.shownIndex]) ? { list: a.views, shownIndex: a.shownIndex } : null };
  })();

  const openTool = (id: string) => {
    if (id !== openToolId) guarded(() => setOpenToolId(id));
  };
  const switchMode = (m: ToolsMode) => {
    if (m === mode) return;
    setBuildSelect(null);
    if (m === "use") guarded(() => setMode(m));
    else setMode(m);
  };

  const createTool = () =>
    guarded(() => {
      const t = newTool();
      setTools((list) => [...list, t]);
      setOpenToolId(t.id);
      // A new tool has nothing to show yet; Build is where it starts.
      setMode("build");
    });

  const makeFromRequest = (pick: PickableRequest, into?: Tool) => {
    const go = () => {
      const on = resolveToolEnvironment(into ?? newTool(), loadEnvironments(), getActiveEnvironmentId());
      let made = toolFromRequest(pick.request, on.usable ? on.environment : null, pick.id);
      if (into) made = fillBlankTool(into, made);
      else made = { ...made, tool: { ...made.tool, name: uniqueName(made.tool.name, savedTools().map((t) => t.name)) } };
      const draftTool = made.tool;
      readEnvironments();
      if (!into) setTools((list) => [...list, { ...draftTool, inputs: [], calls: [], blocks: [] }]);
      setDrafts((d) => ({ ...d, [draftTool.id]: draftTool }));
      setOpenToolId(draftTool.id);
      setMode("build");
      setBuildSelect(null);
      setStarter({ toolId: draftTool.id, callId: made.callId, focusKey: Date.now(), askFor: made.tool.inputs.map((i) => i.label || i.name), applied: null });
      if (made.runsAtOnce) void runSample(draftTool);
    };
    if (into) go();
    else guarded(go);
  };

  const deleteTool = (target: Tool) => {
    const taken = removeById(tools, target.id);
    if (!taken) return;
    registry.drop(target.id);
    buildRegistry.drop(target.id);
    dropDraft(target.id);
    setTools((list) => list.filter((t) => t.id !== target.id));
    setOpenToolId(null);
    undoing.current.add(target.id);
    toast.show({
      message: `Deleted the tool "${target.name || "(unnamed)"}"`,
      onUndo: () => {
        undoing.current.delete(target.id);
        setTools((list) => reinsert(list, taken.item, taken.index));
        setOpenToolId(taken.item.id);
      },
      // Its saved lookups and kept readings go when the Undo time has passed, unless a tool with that id is back by then (added or imported again).
      onExpire: () => {
        undoing.current.delete(target.id);
        if (liveToolIds().has(target.id)) return;
        void clearLookups(target.id);
        void deleteMetrics(target.id).catch(() => {});
        clearToolLayoutState(target.id);
      },
    });
  };

  /** Settings changed outside Build (the top bar's environment, the sidebar's "keep recent lookups") apply to the draft too, so Save does not undo them. */
  const patchSettings = (patch: Partial<Tool["settings"]>) => {
    if (!tool) return;
    updateTool({ ...tool, settings: { ...tool.settings, ...patch } });
    if (draft) editDraft({ ...draft, settings: { ...draft.settings, ...patch } });
  };
  const changeLock = (environment: ToolEnvironment) => patchSettings({ environment });
  /** The Refresh choice in the Use header. Like the settings above, it applies to the draft too, so Save does not undo it. */
  const changeRefresh = (refresh: ToolRefresh | undefined) => {
    if (!tool) return;
    updateTool(withRefresh(tool, refresh));
    if (draft) editDraft(withRefresh(draft, refresh));
  };

  /** Edits made in the Variables panel go straight to storage, where Requests and the other sections read them. */
  const editEnvironments = useCallback(
    (change: EnvironmentsChange) => {
      storeEnvironments(change);
      // The resolved values are in each key already; this also lets go of answers fetched with the old ones.
      callShare.clear();
    },
    [callShare, storeEnvironments],
  );

  /** Save as HTML: the answers on screen as a page to send. Secret values are masked like in history and reports. */
  const saveHtml = async (t: Tool) => {
    const st = registry.get(t.id).getState();
    const inputs = st.viewing?.inputs ?? st.inputs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let omittedHistory = false;
    const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 1000); });
    try {
      const html = await toToolSnapshot({
        tool: t,
        results: st.results,
        inputs,
        metricInputsByCall: Object.fromEntries(Object.entries(st.stamps).map(([id, stamp]) => [id, stamp.inputs])),
        findRequest: requestLookup(),
        environmentName: st.answersFrom?.name,
        metricEnvironmentId: toolEnvironmentId,
        metricEnvironmentName: st.answersFrom && st.answersFrom.id !== toolEnvironmentId
          ? toolEnvironmentName
          : undefined,
        history: async (toolId, key) => {
          const points = await Promise.race([seriesFor(toolId, key), timeout]);
          if (points === null) omittedHistory = true;
          return points;
        },
        at: st.startedAt ?? undefined,
        secrets: storedSecrets(),
      });
      const result = await saveTextFile(snapshotFileName(t, inputs), html, "HTML page", "html");
      if (result.saved) {
        const saved = result.path ? `Saved to ${result.path}.` : "Page downloaded.";
        if (omittedHistory) toast.show({ message: `${saved} History was still loading, so the history chart was left out.` });
        else setNotice(saved);
      }
    } catch (e) {
      setNotice(`Could not save the page: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      clearTimeout(timer);
    }
  };

  /** Export writes the saved tools (unsaved Build edits are not in the file), with the saved requests they use. */
  const exportTools = async (list: Tool[], withSamples = false) => {
    try {
      // As stored: an answer there is masked with the secrets known when it was saved, also one that was replaced since.
      const collections = loadCollections();
      const fileName = list.length === 1 ? `${list[0].name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "tool"}.tool.json` : "rest-runner-tools.json";
      let samples: ToolSample[] | undefined;
      let omitted = 0;
      if (withSamples) {
        const lookups = Object.fromEntries(await Promise.all(list.map(async (t) => [t.id, await listLookups(t.id)] as const)));
        const built = buildSamples(list, lookups, storedSecrets(), collections);
        samples = built.samples;
        omitted = built.omitted.length;
      }
      const result = await saveTextFile(fileName, toToolsFile(list, collections, { environments, samples }), "REST Runner tools", "json");
      const extra = withSamples ? (samples?.length ? ` with sample answers${omitted ? ` (${omitted} answers left out)` : ""}` : omitted ? ": saved answers could not be shared" : ": no successful saved answers to include") : "";
      if (result.saved) setNotice(result.path ? `Exported to ${result.path}${extra}` : `Export downloaded${extra}.`);
    } catch (e) {
      setNotice(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** Import replaces a tool with the same id and the saved requests it uses. A replaced tool's unsaved Build edits are dropped: they were made against the old one. */
  const importTools = async (file: File) => {
    try {
      const text = await file.text();
      const share = readToolsShare(text);
      if (share.needs.length > 0 || share.samples.length > 0) {
        openImportDialogWith([file]);
        return;
      }
      requireStoredWrites();
      const before = savedTools();
      let result!: ToolsImport;
      const importInto = (now: LibraryState): LibraryState => {
        result = importToolsFile(text, { ...now, environments: loadEnvironments() });
        return { ...now, tools: result.tools, collections: maskAnswers(result.collections) };
      };
      if (!updateLibrary(importInto, { onlyIfStored: true })) throw new Error("local storage is full");
      result.replacedIds.forEach((id) => dropDraft(id));
      const replacedNames = result.replacedIds.map((id) => before.find((t) => t.id === id)?.name || "(unnamed)");
      // Stays on screen for a minute unless dismissed: it says what changed.
      toast.show({ message: [describeToolsImport(file.name, result.counts, replacedNames), ...result.unlocked.map(lostLockNote)].join(" "), ms: 60000 });
    } catch (e) {
      setNotice(`Could not import ${file.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const copy = (text: string) => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => toast.show({ message: "Copied" }))
      .catch(() => setNotice("Could not copy."));
  };

  /** Dev builds only: puts the example requests in a collection and adds the example tool. */
  const loadExample = () => guarded(addExample);
  const addExample = () => {
    if (!storePendingWrites()) {
      setNotice(`Could not add the example: ${UNSAVED_FIRST}.`);
      return;
    }
    const example = sampleTool();
    const withExample = (now: LibraryState): LibraryState => ({
      ...now,
      collections: now.collections.some((c) => c.name === SAMPLE_COLLECTION_NAME) ? now.collections : [...now.collections, sampleCollection()],
      tools: now.tools.some((t) => t.id === example.id) ? now.tools : [...now.tools, example],
    });
    if (!updateLibrary(withExample, { onlyIfStored: true })) {
      setNotice("Could not add the example: local storage is full.");
      return;
    }
    setOpenToolId(example.id);
    setMode("use");
  };

  // Leaving the section (or closing the window) with unsaved Build edits asks first.
  useEffect(() => {
    setLeaveGuard("tools", (proceed) => {
      if (!dirtyRef.current) return true;
      setLeaving({ go: proceed });
      return false;
    });
    return () => setLeaveGuard("tools", null);
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const createToolRef = useRef(createTool);
  createToolRef.current = createTool;
  const makeFromRequestRef = useRef(makeFromRequest);
  makeFromRequestRef.current = makeFromRequest;
  const guardedRef = useRef(guarded);
  guardedRef.current = guarded;
  const lastCommand = useRef<number | null>(null);
  useEffect(() => {
    if (!command || lastCommand.current === command.nonce) return;
    lastCommand.current = command.nonce;
    if (command.type === "new-tool") {
      createToolRef.current();
      return;
    }
    if (command.type === "tool-from-request") {
      const pick = listPickableRequests().find((r) => r.id === command.requestId);
      if (pick) makeFromRequestRef.current(pick);
      else setNotice("That request is not saved any more.");
      return;
    }
    if (command.type === "open" && command.item.kind === "tool") {
      const id = command.item.id;
      if (savedTools().some((t) => t.id === id))
        guardedRef.current(() => {
          setOpenToolId(id);
          setMode("use");
        });
      return;
    }
    if (command.type === "environments-changed") readEnvironments();
  }, [command]);

  const environmentOf = (t: Tool) => resolveToolEnvironment(t, environments, appEnvironmentId);
  const deleted = on && !on.usable ? "The locked environment was deleted." : undefined;
  const originName = (from: AnswersFrom) => from.name || (from.id === null ? "No environment" : "(unnamed)");
  const shown = mode === "build" ? buildState : state;
  const app = environments.find((e) => e.id === appEnvironmentId) ?? null;
  const runLabel = (from: AnswersFrom | null) => {
    if (!from || (from.id === appEnvironmentId && from.id === (environment?.id ?? null) && on?.usable)) return null;
    return originName(from);
  };
  const runningOn = runLabel(shown.running || shown.refreshing || shown.sending.length ? shown.answersFrom : null);
  const oldAnswers = deleted && shown.answersFrom
    ? originName(shown.answersFrom)
    : answersElsewhere(shown, { id: toolEnvironmentId });
  const environmentBar = on && (
    <EnvironmentBar
      // A question or menu left open belongs to the tool it was asked about.
      key={tool!.id}
      on={on}
      app={app}
      environments={environments}
      answersFrom={oldAnswers}
      actionOnly={(mode === "build" ? draft ?? tool : tool)?.calls.every((c) => c.write)}
      runningOn={runningOn}
      lateAction={shown.lateAction}
      onChange={changeLock}
    />
  );

  const modeSwitch = tool ? (
    <div className="segmented tools-mode" role="radiogroup" aria-label="Tool mode">
      {(["use", "build"] as const).map((m) => (
        <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? "on" : ""} onClick={() => switchMode(m)}>
          {m === "use" ? "Use" : "Build"}
        </button>
      ))}
    </div>
  ) : null;

  const sidebar = (
    <ToolsSidebar
      compact={compactTools}
      collapsed={navCollapsed}
      onToggleCollapsed={() => toggleNav()}
      tools={tools}
      activeToolId={tool?.id ?? null}
      environmentOf={environmentOf}
      onOpenTool={openTool}
      onNewTool={createTool}
      runningToolIds={runningIds}
      recents={recents}
      activeRecordId={state.recordId}
      onOpenRecord={(r) =>
        guarded(() => {
          setMode("use");
          session.show(r, environments, on?.usable ? environment?.id ?? null : undefined);
        })
      }
      onClearHistory={() => {
        if (tool) removeLookupsWithUndo(tool.id, false);
      }}
      onExport={() => void exportTools(tools)}
      onImport={(f) => void importTools(f)}
      keepsHistory={tool?.settings.keepHistory ?? true}
      onKeepHistory={(keep) => patchSettings({ keepHistory: keep })}
    />
  );

  return (
    <div className="mode tools-mode-root" onKeyDown={preventRepeatedButtonActivation}>
      <TopBar
        mode="tools"
        onQuickOpen={shell.onQuickOpen}
        searchPlaceholder="Jump to a request, example, run or history…"
        switcher={
          tools.length > 0 || compactTools ? (
            <>
              {tools.length > 0 && (
                <TitleSwitcher
                  noun="Tools"
                  title={tool?.name ?? "Pick a tool"}
                  items={tools.map((t) => {
                    const env = environmentOf(t);
                    return {
                      id: t.id,
                      name: t.name,
                      detail: env.locked ? `locked: ${env.usable ? environmentLabel(env.environment) : "Deleted environment"}` : undefined,
                    };
                  })}
                  activeId={tool?.id ?? null}
                  onOpen={openTool}
                  onNew={createTool}
                />
              )}
              {modeSwitch}
              {compactTools && sidebar}
            </>
          ) : undefined
        }
        environments={environments}
        activeEnvId={appEnvironmentId}
        onEnvChange={setActiveEnvironmentId}
        envUnused={on?.locked}
        envTitle="The app's environment. A locked tool does not use it."
      />
      <div ref={layoutRef} data-sidebar-animate={navAnimating ? "true" : undefined} className={`tools-layout ${navCollapsed ? "nav-collapsed" : ""}`} style={{ "--nav-w": navCollapsed ? undefined : `${nav.width}px` } as React.CSSProperties}>
        {!navCollapsed && <div className="nav-resize" {...navHandleProps(nav)} />}
        {!compactTools && sidebar}
        {tool ? (
          <div className="tool-pane">
            <div className="tool-tab-actions">
              {notice && (
                <span className="small notice" role="status" title={notice}>
                  {notice}
                </span>
              )}
              <OverflowMenu label="Tool actions" items={[{ label: "Export tool", icon: <ExportIcon />, onSelect: () => void exportTools([tool]), title: "Save this tool, with the saved requests it uses and the names (never the values) of the environment variables it needs, to a file. Unsaved Build edits are not included." }, { label: "Export with sample answers", icon: <ExportIcon />, onSelect: () => void exportTools([tool], true), title: "Also include the last successful answer of each call, with secrets masked, so the blocks have something to show on import." }, { label: "Delete tool", icon: <TrashIcon />, onSelect: () => deleteTool(tool), danger: true, disabled: state.running || state.recording, title: state.running || state.recording ? "Stop the lookup first" : "Its recent lookups are removed too" }]} />
            </div>
            {mode === "build" && environmentBar}
            {mode === "build" ? (
              <ToolBuild
                tool={draft ?? tool}
                initialSelectedId={buildSelect}
                dirty={dirty}
                findRequest={findRequest}
                state={buildState}
                onChange={editDraft}
                onSave={() => void saveDraft()}
                onDiscard={() => dropDraft(tool.id)}
                onRunSample={runSample}
                sampleGuard={guardFor(environment)}
                sampleConfirmOpen={!!sampleConfirm.dialog}
                blocked={deleted}
                onStop={() => buildSession.stop()}
                starter={starterHints}
                onStarterView={chooseStarterView}
                onStarterDismiss={() => setStarter(null)}
                onStartFromRequest={isBlankTool(draft ?? tool) ? (r) => makeFromRequest(r, draft ?? tool) : undefined}
                actions={{
                  onInput: (name, value) => buildSession.setInput(name, value),
                  onOpenRequest: (id) => guarded(() => shell.onOpenRequest(id)),
                  onCopy: copy,
                  onPick: (callId, index, listId) => buildSession.choosePick(callId, index, listId),
                  onRetry: (callId) => {
                    const target = draft ?? tool;
                    void retry(buildSession, target, callId, () => void runSample(target), false, (env, go) => sampleConfirm.startOrAsk(env.environment, "Run with sample", target.name, go));
                  },
                  onRetryItem: (callId, index) => {
                    const target = draft ?? tool;
                    void retryItem(buildSession, target, callId, index, false, (env, go) => sampleConfirm.startOrAsk(env.environment, "Run with sample", target.name, go));
                  },
                  onRunAction: (callId) => void runAction(buildSession, draft ?? tool, callId),
                  guard,
                  environmentId: toolEnvironmentId,
                  environmentName: toolEnvironmentName,
                  blocked: blockedBy(buildState, draft ?? tool),
                  retryAlone: (callId) => retryAlone(draft ?? tool, buildState, callId, findRequest, displayedEnvironment),
                }}
              />
            ) : (
              <ToolUse
                tool={tool}
                state={state}
                findRequest={findRequest}
                environment={environment}
                locked={on?.locked}
                blocked={deleted}
                environmentBar={environmentBar}
                problems={problems}
                active={active}
                refreshPaused={refreshPaused}
                onRefreshChange={changeRefresh}
                onLookup={() => void lookUp(tool)}
                onStop={() => session.stop()}
                onCopyAll={() => copy(lookupAsText(tool, state.results, findRequest))}
                onSaveHtml={() => void saveHtml(tool)}
                actions={{
                  onInput: (name, value) => session.setInput(name, value),
                  // Retry sends just that call when nothing reads its answer; otherwise it runs the whole lookup again.
                  onRetry: (callId) => void retry(session, tool, callId, () => void lookUp(tool, true), true),
                  onRunAction: (callId) => void runAction(session, tool, callId),
                  guard,
                  environmentId: toolEnvironmentId,
                  environmentName: toolEnvironmentName,
                  blocked: blockedBy(state),
                  retryAlone: (callId) => retryAlone(tool, state, callId, findRequest, displayedEnvironment),
                  onOpenRequest: shell.onOpenRequest,
                  onCopy: copy,
                  onPick: (callId, index, listId) => session.choosePick(callId, index, listId),
                  ...(blockedBy(state)
                    ? {}
                    : {
                        onRefreshBlock: (callId: string) => void refreshBlock(session, tool, callId),
                        onRetryItem: (callId: string, index: number) => void retryItem(session, tool, callId, index, true),
                        onChangeRow: (callId: string, index: number | null, listId?: string) => void changeRow(session, tool, callId, index, listId, true),
                      }),
                  onChooseRequest: (blockId) => {
                    setBuildSelect(blockId);
                    setMode("build");
                  },
                }}
              />
            )}
          </div>
        ) : (
          <main className="suite-doc testing-empty">
            <div>
              <h2>Tools</h2>
              <p className="muted">A tool is a small lookup page. Type an ID, press Look up, and see the answers from several saved requests side by side, each filling in as it arrives.</p>
              {notice && <p className="small notice">{notice}</p>}
              <button className="secondary" onClick={createTool}>
                Create a tool
              </button>{" "}
              <StartFromRequest onPick={(r) => makeFromRequest(r)} />
              {import.meta.env.DEV && (
                <p className="small muted tools-dev">
                  <button className="link-btn" onClick={loadExample} title="Development builds only: adds the Subscriber 360 example requests (to a collection) and tool">
                    Load the Subscriber 360 example (dev build only)
                  </button>
                </p>
              )}
            </div>
          </main>
        )}
      </div>
      {leaving && tool && (
        <UnsavedDialog
          toolName={draft?.name ?? tool.name}
          blocked={draft ? saveBlockers(draft, findRequest)[0]?.message : undefined}
          onCancel={() => setLeaving(null)}
          onDiscard={() => {
            dropDraft(tool.id);
            const go = leaving.go;
            setLeaving(null);
            go();
          }}
          onSave={() => {
            if (!saveDraft()) return;
            const go = leaving.go;
            setLeaving(null);
            go();
          }}
        />
      )}
      {asking && questionCurrent && <ConfirmActionDialog action={asking.action} environmentName={asking.environmentName} request={asking.request} guard={asking.guard} text={asking.text} onConfirm={() => answerAsk(true)} onCancel={() => answerAsk(false)} />}
      {active && sampleConfirm.dialog}
      {shell.section === "tools" && tool && (
        <SectionVariablesPanel
          environments={environments}
          activeEnvId={environment?.id ?? null}
          setEnvironments={editEnvironments}
          setActiveEnvId={(id) => (on?.locked ? changeLock({ kind: "locked", environmentId: id }) : setActiveEnvironmentId(id))}
          used={environmentNames(tool, findRequest)}
          inputs={tool.inputs.map((i) => i.name)}
          scope="This tool"
          onEditEnvironments={shell.onEditEnvironments}
        />
      )}
    </div>
  );
}
