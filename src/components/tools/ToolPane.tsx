import { lookUp, patchTool, readRecents, recordMetrics, removeLookupsWithUndo, runToolSample, saveDraft, saveTool, sendingTo, setDraft, shareFor, toolFromPick, toolViews, type ToolView } from "../../lib/tools/toolView";
import { exportTools } from "../../lib/library/exports";
import { useItemState, useNoticeTimer } from "../useItemState";
import type { Environment } from "../../lib/environments";
import { useEffect, useMemo, useRef, useState } from "react";
import { getActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { guardFor, loadEnvironments } from "../../lib/environments";
import { resolveToolEnvironment, type EnvironmentDeps } from "../../lib/tools/environment";
import type { RequestLookup } from "../../lib/flows/flows";
import { useLibrary } from "../../lib/library/libraryStore";
import { sendRequest } from "../../lib/http";
import { requestScriptRunner } from "../../lib/requestScripts";
import { saveTextFile } from "../../lib/saveFile";
import { storedSecrets } from "../../lib/secrets";
import { requestLookup, type PickableRequest } from "../../lib/testing/requestSources";
import { connectSuggestion, isDirty } from "../../lib/tools/builder";
import { canRetryAlone, writeCallGuard, type WriteGuard } from "../../lib/tools/engine";
import { applyTopSuggestion, isBlankTool, viewStillShown } from "../../lib/tools/fromRequest";
import { onRunSaved } from "../../lib/runs/registry";
import { onRunsRemoved } from "../../lib/runs/runStore";
import { getLookup } from "../../lib/tools/lookupStore";
import { seriesFor } from "../../lib/tools/metricsStore";
import { refreshBlocker, runInFlight, withRefresh } from "../../lib/tools/refresh";
import { answersElsewhere, toolSessions, buildSessions, type AnswersFrom, type SessionState, type ToolSession } from "../../lib/tools/session";
import { snapshotFileName, toToolSnapshot } from "../../lib/tools/snapshot";
import { inputProblems } from "../../lib/tools/inputs";
import { validateTool } from "../../lib/tools/tools";
import type { Tool, ToolEnvironment, ToolRefresh } from "../../lib/tools/types";
import { lookupAsText, requestLine } from "../../lib/tools/view";
import { TrashIcon, ExportIcon } from "../shell/Icons";
import { OverflowMenu } from "../shell/OverflowMenu";
import { useToast } from "../shell/Toast";
import { useProductionConfirm } from "../shell/ConfirmProductionDialog";
import { ConfirmActionDialog } from "./ConfirmActionDialog";
import { EnvironmentBar, environmentLabel } from "./EnvironmentBar";
import { RecentLookups } from "./RecentLookups";
import { ToolBuild, type StarterHints } from "./ToolBuild";
import { ToolUse } from "./ToolUse";
import { useAutoRefresh, useDocumentVisible, useToolSession } from "./useToolSession";
import "./tools.css";
import "../panelsSidebarMotion.css";

interface Props {
  tool: Tool;
  /** True while the tool is on screen. */
  active: boolean;
  /** Build mode, which edits the tool; Use mode runs it. */
  building: boolean;
  /** Leaving Build asks about changes first; `then` runs once it was left. */
  onBuilding: (building: boolean, then?: () => void) => void;
  environments: Environment[];
  onOpenRequest: (id: string) => void;
  onDelete: () => void;
}

/**
 * One tool: a small lookup page. Use mode runs it and shows its blocks; Build mode edits it. The tool follows the app's environment or is
 * locked to one (see resolveToolEnvironment). Its lookup session and its unsaved edits live outside the page, so both go on while another tab is open.
 */
export function ToolPane({ tool, active, building, onBuilding, environments, onOpenRequest, onDelete }: Props) {
  const collections = useLibrary("collections", active);
  const findRequest = useMemo(() => requestLookup(collections), [collections]);
  const view = useItemState(toolViews, tool.id);
  useNoticeTimer(toolViews, tool.id);
  const set = (patch: Partial<ToolView>) => toolViews.set(tool.id, patch);
  const setNotice = (notice: string | null) => set({ notice });
  const { notice, starter } = view;
  const draft = view.draft ?? undefined;
  const dirty = isDirty(tool, draft);
  const toast = useToast();
  const sampleConfirm = useProductionConfirm(active && building);
  // The confirm step of an Action button: the dialog on screen, and the answer it will give.
  const [asking, setAsking] = useState<{ action: string; request: string; toolId: string; environmentId: string | null; environmentName: string; guard: WriteGuard | null; text?: string; answer: (ok: boolean) => void } | null>(null);

  const session = toolSessions.get(tool.id);
  const state = useToolSession(session);
  const inUse = active && !building;
  useEffect(() => {
    toolSessions.open(inUse ? tool.id : null);
    return () => toolSessions.open(null);
  }, [inUse, tool.id]);
  useEffect(() => {
    if (inUse && state.releasedFrom !== null) void session.restore(getLookup);
  }, [session, state.releasedFrom, inUse]);
  const buildSession = buildSessions.get(tool.id);
  const buildState = useToolSession(buildSession);
  const toolProblems = useMemo(() => validateTool(tool, findRequest), [tool, findRequest]);
  // What is typed in the inputs now can stop Look up too: a value that is not a number, a derived value that cannot be worked out.
  const problems = useMemo(() => [...toolProblems, ...inputProblems(tool, state.inputs)], [tool, toolProblems, state.inputs]);
  const appEnvironmentId = useActiveEnvironmentId();
  // Read the environment again at send time in case it changed since render.
  const on = resolveToolEnvironment(tool, environments, appEnvironmentId);
  const environment = on.usable ? on.environment : null;
  const toolEnvironmentId = on.usable ? environment?.id ?? null : on.environmentId;
  const toolEnvironmentName = on.usable ? environmentLabel(environment) : "Deleted environment";
  const questionCurrent = active && asking && on.usable && asking.toolId === tool.id
    && asking.environmentId === (environment?.id ?? null) && asking.environmentName === environmentLabel(environment);
  const askingRef = useRef(asking);
  askingRef.current = asking;
  useEffect(() => {
    if (asking && !questionCurrent) {
      asking.answer(false);
      setAsking(null);
    }
  }, [asking, questionCurrent]);
  // Closing the page answers no, so the action does not wait for ever.
  useEffect(() => () => askingRef.current?.answer(false), []);
  const guard = writeCallGuard(environment);

  const retryAlone = (t: Tool, s: SessionState, callId: string, requests: RequestLookup, env: Pick<EnvironmentDeps, "environmentId" | "environmentName">) =>
    canRetryAlone(t, callId, requests) && answersElsewhere(s, { id: env.environmentId, name: env.environmentName }) === null;
  const displayedEnvironment = { environmentId: environment?.id ?? null, environmentName: environment?.name };

  const blockedBy = (s: SessionState, t: Tool = tool): string | undefined => {
    if (!on.usable) return "The locked environment was deleted.";
    if (t.calls.every((c) => c.write) && Object.keys(s.results).length === 0) return undefined;
    const from = answersElsewhere(s, { id: environment?.id ?? null, name: environment?.name });
    return from === null ? undefined : `The answers are from ${from}. Look up again first.`;
  };


  /** Run with sample: the same lookup, on the draft, answering to Build mode's own session. Nothing is saved to history. */
  const runSample = (t: Tool) => {
    const env = sendingTo(t);
    if (!env) return;
    sampleConfirm.startOrAsk(env.environment, "Run with sample", t.name, () => runToolSample(t));
  };
  /** Asks before an Action button sends: on a guarded environment, or when the block has confirm text. */
  const askToConfirm = (t: Tool, callId: string, env: EnvironmentDeps, guard: WriteGuard | null): Promise<boolean> => {
    const call = t.calls.find((c) => c.id === callId);
    const block = t.blocks.find((b) => b.type === "action" && b.callId === callId);
    const line = requestLine(call ? requestLookup()(call.requestId) : null);
    return new Promise<boolean>((resolve) =>
      setAsking({ toolId: t.id, environmentId: env.environmentId, environmentName: environmentLabel(env.environment), action: block?.title || call?.name || "Action", request: line ? `${line.method} ${line.path}` : "", guard, text: block?.text?.trim() || undefined, answer: resolve }),
    );
  };
  const answerAsk = (ok: boolean) => {
    const current = tool && sendingTo(tool);
    asking?.answer(ok && !!questionCurrent && !!current && asking.environmentId === current.environmentId && asking.environmentName === environmentLabel(current.environment));
    setAsking(null);
  };
  /** An Action button: runs the write call with the answers on screen. Never part of Look up. */
  const runAction = async (s: ToolSession, t: Tool, callId: string) => {
      const requests = requestLookup();
      const env = sendingTo(t);
      if (!env) return;
      const block = t.blocks.find((b) => b.type === "action" && b.callId === callId);
      await s.runAction(
        t,
        callId,
        { ...env, findRequest: requests, send: sendRequest, scripts: requestScriptRunner(), share: shareFor(env, true), confirm: (guard) => askToConfirm(t, callId, env, guard) },
        !!block?.text?.trim(),
      );
  };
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
    const sendOne = () => s.retryCall(t, callId, { ...env, findRequest: requests, send: sendRequest, scripts: requestScriptRunner(), share: shared ? shareFor(env, true) : undefined });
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
    const sendOne = () => s.retryItem(t, callId, index, { ...env, findRequest: requestLookup(), send: sendRequest, scripts: requestScriptRunner(), share: shared ? shareFor(env, true) : undefined });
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
    const deps = { ...env, findRequest: requestLookup(), send: sendRequest, scripts: requestScriptRunner(), share: shared ? shareFor(env, false) : undefined };
    if (listId !== undefined) await s.changeListPick(t, callId, listId, index, deps);
    else await s.changePick(t, callId, index, deps);
  };
  /**
   * What a quiet refresh (the whole page, or one block) needs to send. `fresh` for a block's Refresh button, which skips stored
   * answers; the tool's timed refresh reuses them while they last.
   */
  const refreshDeps = (t: Tool, fresh: boolean) => {
    const env = sendingTo(t);
    return env && { ...env, findRequest: requestLookup(), send: sendRequest, scripts: requestScriptRunner(), record: recordMetrics, share: shareFor(env, fresh) };
  };
  /** The refresh button of a block: that block's call and what reads from it, without blanking the page. */
  const refreshBlock = async (s: ToolSession, t: Tool, callId: string) => {
    const deps = refreshDeps(t, true);
    if (deps) await s.refreshCall(t, callId, deps);
  };
  // Use mode with the tool on screen: looks up again by itself when the tool's Refresh setting says so.
  const visible = useDocumentVisible() && active && !building;
  const refreshPaused = tool.refresh
    ? refreshBlocker(tool, { inputs: state.inputs, viewing: !!state.viewing, running: state.running, stopped: state.stopped, ranAt: state.ranAt }, problems.find((p) => p.level === "error")?.message ?? blockedBy(state) ?? null)
    : null;
  useAutoRefresh({
    refresh: tool.refresh,
    pausedReason: refreshPaused,
    ranAt: state.ranAt,
    inFlight: runInFlight(state),
    visible,
    run: () => {
      const deps = refreshDeps(tool, false);
      if (deps) void session.refreshAll(tool, deps);
    },
  });

  // Opening a tool shows its latest saved lookup without sending anything (unless the tool asks to run on open).
  const { runOnOpen } = tool.settings;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  useEffect(() => {
    let live = true;
    const s = toolSessions.get(tool.id);
    readRecents(tool.id)
      .then((list) => {
        if (!live) return;
        const st = s.getState();
        if (st.loaded) return;
        s.markLoaded();
        if (st.running || Object.keys(st.results).length > 0) return;
        const t = toolRef.current;
        if (runOnOpen) lookUp(t);
        else if (list[0]) {
          const envs = loadEnvironments();
          const resolved = resolveToolEnvironment(t, envs, getActiveEnvironmentId());
          s.show(list[0], envs, resolved.usable ? resolved.environment?.id ?? null : undefined);
        }
      })
      .catch(() => live && s.markLoaded());
    return () => {
      live = false;
    };
  }, [tool.id, runOnOpen]);
  useEffect(() => {
    const again = () => void readRecents(tool.id).catch(() => {});
    const offs = [
      onRunSaved((kind) => {
        if (kind === "lookup") again();
      }),
      // Saved runs were removed elsewhere, such as by Clear in Settings, or are back.
      onRunsRemoved(() => {
        if (toolRef.current.settings.keepHistory) again();
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [tool.id]);

  useEffect(() => {
    if (!starter || starter.applied) return;
    const applied = applyTopSuggestion(draft ?? tool, starter.callId, buildState.results[starter.callId]);
    if (!applied) return;
    setDraft(tool.id, applied.tool);
    set({ starter: { ...starter, applied: { blockId: applied.blockId, views: applied.views, shownIndex: 0 } } });
  }, [starter, tool, draft, buildState.results]);
  const chooseStarterView = (index: number) => {
    if (!starter?.applied) return;
    const next = starter.applied.views[index];
    const cur = draft ?? tool;
    if (!next || !cur.blocks.some((b) => b.id === starter.applied!.blockId)) return;
    setDraft(tool.id, connectSuggestion(cur, starter.callId, next, starter.applied.blockId).tool);
    set({ starter: { ...starter, applied: { ...starter.applied, shownIndex: index } } });
  };
  const starterHints: StarterHints | null = (() => {
    if (!starter) return null;
    const a = starter.applied;
    const block = a ? (draft ?? tool).blocks.find((b) => b.id === a.blockId) : undefined;
    return { focusKey: starter.focusKey, askFor: starter.askFor, views: a && viewStillShown(block, a.views[a.shownIndex]) ? { list: a.views, shownIndex: a.shownIndex } : null };
  })();
  /** Fills this blank tool from a saved request. */
  const startFrom = (pick: PickableRequest, into: Tool) => {
    if (toolFromPick(pick, into).runsAtOnce) runSample(toolViews.get(tool.id).draft ?? into);
  };
  // A tool made from a request elsewhere asks for its first sample here, where the production question can be shown.
  useEffect(() => {
    if (!building || !view.sampleWaits) return;
    set({ sampleWaits: false });
    runSample(draft ?? tool);
  }, [building, view.sampleWaits]);

  const changeLock = (environment: ToolEnvironment) => patchTool(tool.id, (t) => ({ ...t, settings: { ...t.settings, environment } }));
  /** The Refresh choice in the Use header. */
  const changeRefresh = (refresh: ToolRefresh | undefined) => patchTool(tool.id, (t) => withRefresh(t, refresh));

  /** Save as HTML: the answers on screen as a page to send. Secret values are masked like in history and reports. */
  const saveHtml = async (t: Tool) => {
    const st = toolSessions.get(t.id).getState();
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

  const exportThis = (withSamples = false) => void exportTools([tool], withSamples).then((text) => text && setNotice(text));

  const copy = (text: string) => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => toast.show({ message: "Copied" }))
      .catch(() => setNotice("Could not copy."));
  };

  const deleted = on && !on.usable ? "The locked environment was deleted." : undefined;
  const originName = (from: AnswersFrom) => from.name || (from.id === null ? "No environment" : "(unnamed)");
  const shown = building ? buildState : state;
  const app = environments.find((e) => e.id === appEnvironmentId) ?? null;
  const runLabel = (from: AnswersFrom | null) => {
    if (!from || (from.id === appEnvironmentId && from.id === (environment?.id ?? null) && on.usable)) return null;
    return originName(from);
  };
  const runningOn = runLabel(shown.running || shown.refreshing || shown.sending.length ? shown.answersFrom : null);
  const oldAnswers = deleted && shown.answersFrom
    ? originName(shown.answersFrom)
    : answersElsewhere(shown, { id: toolEnvironmentId });
  const environmentBar = (
    <EnvironmentBar
      // A question or menu left open belongs to the tool it was asked about.
      key={tool.id}
      on={on}
      app={app}
      environments={environments}
      answersFrom={oldAnswers}
      actionOnly={(building ? draft ?? tool : tool)?.calls.every((c) => c.write)}
      runningOn={runningOn}
      lateAction={shown.lateAction}
      onChange={changeLock}
    />
  );


  return (
    <div className="tool-pane">
      <div className="tool-bar">
        <div className="segmented tools-mode" role="radiogroup" aria-label="Tool mode">
          {(["use", "build"] as const).map((m) => {
            const on = building === (m === "build");
            return (
              <button key={m} role="radio" aria-checked={on} className={on ? "on" : ""} onClick={() => {
                  if (on) return;
                  set({ buildSelect: null });
                  onBuilding(m === "build");
                }}>
                {m === "use" ? "Use" : "Build"}
              </button>
            );
          })}
        </div>
        <span className="flex-gap" />
        {notice && (
          <span className="small notice" role="status" title={notice}>
            {notice}
          </span>
        )}
        <RecentLookups
          recents={view.recents}
          activeId={state.recordId}
          onOpen={(record) => onBuilding(false, () => session.show(record, environments, on.usable ? (environment?.id ?? null) : undefined))}
          onClear={() => removeLookupsWithUndo(tool.id, false, toast.show)}
          keeps={tool.settings.keepHistory}
          onKeep={(keepHistory) => saveTool({ ...tool, settings: { ...tool.settings, keepHistory } }, toast.show)}
        />
        <OverflowMenu
          label="Tool actions"
          items={[
            { label: "Export tool", icon: <ExportIcon />, onSelect: () => exportThis(), title: "Save this tool, with the saved requests it uses and the names (never the values) of the environment variables it needs, to a file. Unsaved Build edits are not included." },
            { label: "Export with sample answers", icon: <ExportIcon />, onSelect: () => exportThis(true), title: "Also include the last successful answer of each call, with secrets masked, so the blocks have something to show on import." },
            { label: "Delete tool", icon: <TrashIcon />, onSelect: onDelete, danger: true, disabled: state.running || state.recording || buildState.running, title: state.running || state.recording || buildState.running ? "Stop the lookup first" : "Its recent lookups are removed too" },
          ]}
        />
      </div>
      {building && environmentBar}
      {building ? (
        <ToolBuild
          tool={draft ?? tool}
          initialSelectedId={view.buildSelect}
          dirty={dirty}
          findRequest={findRequest}
          state={buildState}
          onChange={(next) => setDraft(next.id, next)}
          onSave={() => void saveDraft(tool.id, toast.show)}
          onDiscard={() => setDraft(tool.id, null)}
          onRunSample={runSample}
          sampleGuard={guardFor(environment)}
          sampleConfirmOpen={!!sampleConfirm.dialog}
          blocked={deleted}
          onStop={() => buildSession.stop()}
          starter={starterHints}
          onStarterView={chooseStarterView}
          onStarterDismiss={() => set({ starter: null })}
          onStartFromRequest={isBlankTool(draft ?? tool) ? (r) => startFrom(r, draft ?? tool) : undefined}
          actions={{
            onInput: (name, value) => buildSession.setInput(name, value),
            onOpenRequest: onOpenRequest,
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
          locked={on.locked}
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
            onOpenRequest: onOpenRequest,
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
              set({ buildSelect: blockId });
              onBuilding(true);
            },
          }}
        />
      )}
      {asking && questionCurrent && <ConfirmActionDialog action={asking.action} environmentName={asking.environmentName} request={asking.request} guard={asking.guard} text={asking.text} onConfirm={() => answerAsk(true)} onCancel={() => answerAsk(false)} />}
      {active && sampleConfirm.dialog}
    </div>
  );
}
