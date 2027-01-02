import {
  discardDraft,
  lookUp,
  patchTool,
  readRecents,
  recordMetrics,
  removeLookupsWithUndo,
  runToolSample,
  saveDraft,
  saveTool,
  sendingTo,
  setDraft,
  shareFor,
  toolFromPick,
  toolViews,
  type ToolView,
} from "../../lib/tools/toolView";
import { exportTools } from "../../lib/library/exports";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { useItemState, useNoticeTimer } from "../useItemState";
import type { Environment } from "../../lib/environments";
import { Activity, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { guardFor, loadEnvironments } from "../../lib/environments";
import { resolveToolEnvironment, type EnvironmentDeps } from "../../lib/tools/environment";
import type { RequestLookup } from "../../lib/flows/flows";
import { useLibrary } from "../../lib/library/libraryStore";
import { sendRequest } from "../../lib/http";
import { requestScriptRunner } from "../../lib/requestScripts";
import { saveTextFile } from "../../lib/saveFile";
import { nameMasker, storedSecrets } from "../../lib/secrets";
import { requestLookup, type PickableRequest } from "../../lib/testing/requestSources";
import { nextByArrow } from "../../lib/arrowKeys";
import { captureDelete, isUndoShortcut, restoreDelete, type DeleteUndo } from "../../lib/tools/blockUndo";
import {
  addBlock,
  blankBlock,
  blockLabel,
  connectSuggestion,
  deleteBlock,
  duplicateBlock,
  isDirty,
  removeField,
  saveBlockers,
} from "../../lib/tools/builder";
import { canRetryAlone, inputChoices, writeCallGuard, type WriteGuard } from "../../lib/tools/engine";
import { applyTopSuggestion, isBlankTool, viewStillShown } from "../../lib/tools/fromRequest";
import { addActionButton, addAnswerField, addBlockForNonJson, type AnswerPick, type MissingFieldRef } from "../../lib/tools/liveEdit";
import type { DropTarget } from "../../lib/tools/layout";
import { onRunSaved } from "../../lib/runs/registry";
import { onRunsRemoved } from "../../lib/runs/runStore";
import { getLookup } from "../../lib/tools/lookupStore";
import { seriesFor } from "../../lib/tools/metricsStore";
import { refreshBlocker, runInFlight, withRefresh } from "../../lib/tools/refresh";
import { answersElsewhere, buildSessions, toolSessions, type AnswersFrom, type SessionState, type ToolSession } from "../../lib/tools/session";
import { callsSetup, valuesSetup } from "../../lib/tools/setup";
import { snapshotFileName, toToolSnapshot } from "../../lib/tools/snapshot";
import { inputProblems } from "../../lib/tools/inputs";
import { validateTool } from "../../lib/tools/tools";
import { newId } from "../../lib/ids";
import type { BlockType, Tool, ToolBlock, ToolEnvironment, ToolRefresh } from "../../lib/tools/types";
import { lookupAsText, progressCounts, requestLine } from "../../lib/tools/view";
import { TrashIcon, ExportIcon } from "../shell/Icons";
import { useToast } from "../shell/Toast";
import { useProductionConfirm } from "../shell/ConfirmProductionDialog";
import { ANSWER_FIELD_DRAG_TYPE, AnswersPanel } from "./AnswersPanel";
import { BlockInspector } from "./BlockInspector";
import { BlockPage, FIELD_DRAG_SOURCE } from "./BlockPage";
import { ConfirmActionDialog } from "./ConfirmActionDialog";
import { ConnectDialog, type ConnectTarget } from "./ConnectDialog";
import { EnvironmentBar, environmentLabel } from "./EnvironmentBar";
import { InputControl } from "./InputControl";
import { RecentLookups } from "./RecentLookups";
import { StarterViews } from "./StarterViews";
import { ToolSettingsDialog } from "./ToolSettingsDialog";
import { ToolUse } from "./ToolUse";
import { useAutoRefresh, useDocumentVisible, useToolSession } from "./useToolSession";
import "./tools.css";
import "./toolBuild.css";
import "./liveEdit.css";
import "../panelsSidebarMotion.css";

interface Props {
  tool: Tool;
  /** True while the tool is on screen. */
  active: boolean;
  /** True when editing this tool directly on its page. */
  building: boolean;
  /** Leaving editing asks about unsaved changes first; `then` runs once it was left. */
  onBuilding: (building: boolean, then?: () => void) => void;
  environments: Environment[];
  onOpenRequest: (id: string) => void;
  onDelete: () => void;
}

const UNDO_MS = 6000;
const EDIT_TABS = ["answers", "page"] as const;
type EditTab = (typeof EDIT_TABS)[number];
const EDIT_TAB_LABELS: Record<EditTab, string> = { answers: "Answers", page: "Page" };
const NARROW_EDIT_PX = 720;

/**
 * One tool on one page: use it with real lookups, and press Edit to add handles and the Answers list
 * without leaving the page. Editing starts from the latest saved lookup (or asks for an input first when
 * there is none, or when the tool keeps no history). Write calls are never sent while editing.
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
  const activeTool = building ? (draft ?? tool) : tool;
  const dirty = isDirty(tool, draft);
  const toast = useToast();
  const sampleConfirm = useProductionConfirm(active && building);

  // Selected block, floating inspector focus, Connect ("More" / "Call settings") and Tool settings dialogs.
  const [selected, setSelected] = useState<string | null>(view.buildSelect ?? null);
  const [focusInspector, setFocusInspector] = useState(false);
  const [connect, setConnect] = useState<ConnectTarget | null>(null);
  const [settings, setSettings] = useState<"inputs" | "settings" | null>(null);
  const [editAnnounce, setEditAnnounce] = useState("");
  const [narrowEdit, setNarrowEdit] = useState(false);
  const [editTab, setEditTab] = useState<EditTab>("page");
  const editTabsId = useId();
  const [fieldDragSource] = useState(newId);
  const paneRef = useRef<HTMLDivElement>(null);
  const editFormRef = useRef<HTMLFormElement>(null);
  const editBtnRef = useRef<HTMLButtonElement>(null);
  const editTabStripRef = useRef<HTMLDivElement>(null);

  // Action confirm dialog (Use mode only; Action blocks are inert while editing).
  const [asking, setAsking] = useState<{
    action: string;
    request: string;
    toolId: string;
    environmentId: string | null;
    environmentName: string;
    guard: WriteGuard | null;
    text?: string;
    answer: (ok: boolean) => void;
  } | null>(null);

  const session = toolSessions.get(tool.id);
  const state = useToolSession(session);
  const buildSession = buildSessions.get(tool.id);
  const buildState = useToolSession(buildSession);

  const inUse = active && !building;
  useEffect(() => {
    toolSessions.open(inUse ? tool.id : null);
    return () => toolSessions.open(null);
  }, [inUse, tool.id]);
  useEffect(() => {
    if (inUse && state.releasedFrom !== null) void session.restore(getLookup);
  }, [session, state.releasedFrom, inUse]);

  // Measure pane width so 900x600 with Variables docked cleanly tabs Answers / Page instead of overflowing.
  useLayoutEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const measure = () => setNarrowEdit(el.clientWidth > 0 && el.clientWidth < NARROW_EDIT_PX);
    measure();
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // The settings panel is not drawn while the page is off screen; coming back must not move the focus.
  useEffect(() => {
    if (!active) setFocusInspector(false);
  }, [active]);

  // Sync `buildSelect` (from "Choose another request" on a card in Use mode) into selection.
  useEffect(() => {
    if (building && view.buildSelect) {
      setSelected(view.buildSelect);
      setFocusInspector(false);
      set({ buildSelect: null });
    }
  }, [building, view.buildSelect]);

  // A call added from a request's page: shown in the Answers list, which is a tab of its own in a narrow pane.
  useEffect(() => {
    const id = view.revealCall;
    if (!building || !active || !id) return;
    setSelected(null);
    setEditTab("answers");
    // After the draw, and after a narrow pane has found that it is narrow.
    const frame = requestAnimationFrame(() => {
      const call = paneRef.current?.querySelector<HTMLElement>(`[data-call-id="${CSS.escape(id)}"]`);
      // Not at the bottom edge: the notice that it was added lies there.
      call?.scrollIntoView({ block: "center" });
      call?.querySelector<HTMLElement>(".answers-call-name")?.focus();
      set({ revealCall: null });
    });
    return () => cancelAnimationFrame(frame);
  }, [building, active, view.revealCall]);

  // Clear local editing UI state when switching tools or leaving editing.
  useEffect(() => {
    if (!building) {
      setSelected(null);
      setFocusInspector(false);
      setConnect(null);
      setSettings(null);
    }
  }, [building, tool.id]);

  // When entering editing, seed from the latest live/saved lookup (0 sends) if the tool keeps history;
  // otherwise clear edit answers so a tool that keeps no history asks for an input each time.
  const enteredEditRef = useRef<string | null>(null);
  const buildingRef = useRef(building);
  buildingRef.current = building;
  const toolRef = useRef(tool);
  toolRef.current = tool;

  useEffect(() => {
    const key = building ? tool.id : null;
    if (enteredEditRef.current === key) return;
    enteredEditRef.current = key;
    if (!building) return;

    const currentView = toolViews.get(tool.id);
    if (currentView.sampleWaits) return;
    // A call added from a request's page takes the focus itself.
    const focusForm = () => {
      if (currentView.revealCall) return;
      requestAnimationFrame(() => {
        const form = editFormRef.current;
        const target = form?.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled)") ?? form?.querySelector<HTMLElement>("button[type=submit]");
        target?.focus();
      });
    };

    if (!tool.settings.keepHistory) {
      buildSession.clear(true);
      focusForm();
      return;
    }

    const useState = session.getState();
    if (Object.keys(useState.results).length > 0) {
      if (useState.releasedFrom !== null) {
        const releasedId = useState.releasedFrom;
        const before = buildSession.getState();
        let live = true;
        void getLookup(releasedId).then((rec) => {
          if (!live || !rec || !buildingRef.current || toolRef.current.id !== tool.id || buildSession.getState() !== before) return;
          const envs = loadEnvironments();
          const resolved = resolveToolEnvironment(toolRef.current, envs, getActiveEnvironmentId());
          buildSession.show(rec, envs, resolved.usable ? (resolved.environment?.id ?? null) : undefined, toolRef.current);
        });
        return () => { live = false; };
      } else {
        buildSession.seed(useState);
      }
      return;
    }

    const latest = currentView.recents[0];
    if (latest) {
      const envs = loadEnvironments();
      const resolved = resolveToolEnvironment(tool, envs, getActiveEnvironmentId());
      buildSession.show(latest, envs, resolved.usable ? (resolved.environment?.id ?? null) : undefined, tool);
      return;
    }

    // No saved lookup yet: focus the first input or Look up so the user can enter an input first.
    buildSession.clear(true);
    focusForm();
  }, [building, tool.id, tool.settings.keepHistory, session, buildSession]);

  // Answers looked up with other calls than the tool has are never drawn under it. A lookup picked from Recent is history, and says so.
  useEffect(() => {
    if (building || state.viewing || !state.setup || Object.keys(state.results).length === 0) return;
    if (state.setup.calls !== callsSetup(tool)) session.outdate();
  }, [building, tool, state.viewing, state.setup, state.results, session]);

  const toolProblems = useMemo(() => validateTool(tool, findRequest), [tool, findRequest]);
  const problems = useMemo(() => [...toolProblems, ...inputProblems(tool, state.inputs)], [tool, toolProblems, state.inputs]);
  const blockers = useMemo(() => saveBlockers(activeTool, findRequest), [activeTool, findRequest]);
  const editInputErrors = useMemo(() => inputProblems(activeTool, buildState.inputs), [activeTool, buildState.inputs]);

  const appEnvironmentId = useActiveEnvironmentId();
  const on = resolveToolEnvironment(tool, environments, appEnvironmentId);
  const environment = on.usable ? on.environment : null;
  const toolEnvironmentId = on.usable ? (environment?.id ?? null) : on.environmentId;
  const toolEnvironmentName = on.usable ? environmentLabel(environment) : "Deleted environment";
  const questionCurrent =
    active &&
    !building &&
    asking &&
    on.usable &&
    asking.toolId === tool.id &&
    asking.environmentId === (environment?.id ?? null) &&
    asking.environmentName === environmentLabel(environment);
  const askingRef = useRef(asking);
  askingRef.current = asking;
  useEffect(() => {
    if (asking && !questionCurrent) {
      asking.answer(false);
      setAsking(null);
    }
  }, [asking, questionCurrent]);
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

  /** Runs only the read calls of the draft while editing. Never sends write calls, and asks before sending to production. */
  const runEditLookup = (t: Tool) => {
    const env = sendingTo(t);
    if (!env) return;
    sampleConfirm.startOrAsk(env.environment, "Look up", t.name, () => runToolSample(t, env));
  };

  const askToConfirm = (t: Tool, callId: string, env: EnvironmentDeps, g: WriteGuard | null): Promise<boolean> => {
    const call = t.calls.find((c) => c.id === callId);
    const block = t.blocks.find((b) => b.type === "action" && b.callId === callId);
    const line = requestLine(call ? requestLookup()(call.requestId) : null);
    return new Promise<boolean>((resolve) =>
      setAsking({
        toolId: t.id,
        environmentId: env.environmentId,
        environmentName: environmentLabel(env.environment),
        action: block?.title || call?.name || "Action",
        request: line ? `${line.method} ${line.path}` : "",
        guard: g,
        text: block?.text?.trim() || undefined,
        answer: resolve,
      }),
    );
  };
  const answerAsk = (ok: boolean) => {
    const current = tool && sendingTo(tool);
    asking?.answer(ok && !!questionCurrent && !!current && asking.environmentId === current.environmentId && asking.environmentName === environmentLabel(current.environment));
    setAsking(null);
  };

  const runAction = async (s: ToolSession, t: Tool, callId: string) => {
    if (buildingRef.current) return;
    const requests = requestLookup();
    const env = sendingTo(t);
    if (!env) return;
    const block = t.blocks.find((b) => b.type === "action" && b.callId === callId);
    await s.runAction(
      t,
      callId,
      { ...env, findRequest: requests, send: sendRequest, scripts: requestScriptRunner(), share: shareFor(env, true), confirm: (g) => askToConfirm(t, callId, env, g) },
      !!block?.text?.trim(),
    );
  };

  const retry = async (s: ToolSession, t: Tool, callId: string, whole: () => void, shared: boolean, ask?: (env: EnvironmentDeps, go: () => void) => void) => {
    const requests = requestLookup();
    const env = sendingTo(t);
    if (!env) return;
    if (!retryAlone(t, s.getState(), callId, requests, env)) return whole();
    const sendOne = () => s.retryCall(t, callId, { ...env, findRequest: requests, send: sendRequest, scripts: requestScriptRunner(), share: shared ? shareFor(env, true) : undefined });
    if (ask) {
      ask(env, () => void sendOne());
      return;
    }
    await sendOne();
  };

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

  const changeRow = async (s: ToolSession, t: Tool, callId: string, index: number | null, listId: string | undefined, shared: boolean) => {
    const env = sendingTo(t);
    if (!env) return;
    const deps = { ...env, findRequest: requestLookup(), send: sendRequest, scripts: requestScriptRunner(), share: shared ? shareFor(env, false) : undefined };
    if (listId !== undefined) await s.changeListPick(t, callId, listId, index, deps);
    else await s.changePick(t, callId, index, deps);
  };

  const refreshDeps = (t: Tool, fresh: boolean) => {
    const env = sendingTo(t);
    return env && { ...env, findRequest: requestLookup(), send: sendRequest, scripts: requestScriptRunner(), record: recordMetrics, share: shareFor(env, fresh) };
  };
  const refreshBlock = async (s: ToolSession, t: Tool, callId: string) => {
    const deps = refreshDeps(t, true);
    if (deps) await s.refreshCall(t, callId, deps);
  };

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

  // Load saved lookups on open: shows latest saved lookup without sending anything (and seeds edit session if opened straight into editing).
  const { runOnOpen } = tool.settings;
  useEffect(() => {
    let live = true;
    const s = toolSessions.get(tool.id);
    const bs = buildSessions.get(tool.id);
    readRecents(tool.id)
      .then((list) => {
        if (!live) return;
        const st = s.getState();
        const t = toolRef.current;
        if (!st.loaded) {
          s.markLoaded();
          if (!st.running && Object.keys(st.results).length === 0) {
            if (runOnOpen && !buildingRef.current) lookUp(t);
            else if (list[0]?.setup && list[0].setup !== callsSetup(t)) s.outdate();
            else if (list[0]) {
              const envs = loadEnvironments();
              const resolved = resolveToolEnvironment(t, envs, getActiveEnvironmentId());
              s.show(list[0], envs, resolved.usable ? (resolved.environment?.id ?? null) : undefined, t);
            }
          }
        }
        // If opened directly into editing with keepHistory on and no answers loaded yet, seed edit session from latest saved lookup.
        if (buildingRef.current && t.settings.keepHistory && list[0] && !bs.getState().running && Object.keys(bs.getState().results).length === 0 && !toolViews.get(t.id).sampleWaits) {
          const envs = loadEnvironments();
          const resolved = resolveToolEnvironment(t, envs, getActiveEnvironmentId());
          bs.show(list[0], envs, resolved.usable ? (resolved.environment?.id ?? null) : undefined, t);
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
      onRunsRemoved(() => {
        if (toolRef.current.settings.keepHistory) again();
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [tool.id]);

  // Tool made from a request: auto-apply top suggestion once its first answer arrives.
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

  const starterViews = (() => {
    if (!starter?.applied) return null;
    const block = (draft ?? tool).blocks.find((b) => b.id === starter.applied!.blockId);
    return viewStillShown(block, starter.applied.views[starter.applied.shownIndex])
      ? { list: starter.applied.views, shownIndex: starter.applied.shownIndex }
      : null;
  })();

  const startFrom = (pick: PickableRequest, into: Tool) => {
    if (toolFromPick(pick, into).runsAtOnce) runEditLookup(toolViews.get(tool.id).draft ?? into);
  };

  // A tool made from a request that can run at once starts its first read lookup here (asking on production).
  useEffect(() => {
    if (!building || !view.sampleWaits) return;
    set({ sampleWaits: false });
    runEditLookup(draft ?? tool);
  }, [building, view.sampleWaits]);

  const focusKey = starter?.focusKey;
  useEffect(() => {
    if (!building || focusKey === undefined) return;
    editFormRef.current?.querySelector<HTMLElement>("input, select")?.focus();
  }, [building, focusKey]);

  // Block delete with Undo + Ctrl+Z while editing.
  const undoRef = useRef<DeleteUndo | null>(null);
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const dialogOpenRef = useRef(false);
  dialogOpenRef.current = connect !== null || settings !== null;

  useEffect(() => {
    undoRef.current = null;
  }, [tool.id, building]);

  const changeDraft = useCallback(
    (next: Tool) => {
      setDraft(next.id, next);
    },
    [],
  );

  const undoDelete = useCallback(
    (expect?: DeleteUndo) => {
      const undo = undoRef.current;
      if (!undo || (expect && expect !== undo)) return;
      undoRef.current = null;
      const cur = activeToolRef.current;
      changeDraft({ ...cur, blocks: restoreDelete(cur.blocks, undo, cur.layout?.sections) });
      setSelected(undo.block.id);
    },
    [changeDraft],
  );

  useEffect(() => {
    if (!building) return;
    const onKey = (e: KeyboardEvent) => {
      if (!undoRef.current || dialogOpenRef.current || !isUndoShortcut(e)) return;
      e.preventDefault();
      undoDelete();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      undoRef.current = null;
    };
  }, [building, undoDelete]);

  const deleteWithUndo = (id: string) => {
    const sections = activeTool.layout?.sections;
    const undo = captureDelete(activeTool.blocks, id, sections);
    changeDraft({ ...activeTool, blocks: deleteBlock(activeTool.blocks, id, sections) });
    if (selected === id) {
      setSelected(null);
      setFocusInspector(false);
    }
    if (!undo) return;
    undoRef.current = undo;
    toast.show({
      message: `Deleted ${undo.block.title || blockLabel(undo.block.type)}`,
      ms: UNDO_MS,
      onUndo: () => undoDelete(undo),
      onExpire: () => {
        if (undoRef.current === undo) undoRef.current = null;
      },
    });
  };

  const addBlockOfType = (type: BlockType, sectionId?: string) => {
    const base = blankBlock(activeTool, type);
    const block: ToolBlock = sectionId ? { ...base, sectionId } : base;
    changeDraft({ ...activeTool, blocks: addBlock(activeTool.blocks, block, undefined, activeTool.layout?.sections) });
    setSelected(block.id);
    setFocusInspector(false);
    setConnect({ blockId: block.id });
  };

  const handleAddField = (pick: AnswerPick, drop?: { kind: "block"; blockId: string } | { kind: "slot"; target: DropTarget }) => {
    const res = addAnswerField(activeTool, pick, {
      selectedBlockId: selected,
      drop: drop ?? null,
      results: buildState.results,
      mask: nameMasker(storedSecrets()),
    });
    if (res.note) toast.show({ message: res.note });
    if (!res.blockId) {
      setEditAnnounce(res.description);
      return;
    }
    changeDraft(res.tool);
    setSelected(res.blockId);
    setFocusInspector(false);
    setEditAnnounce(res.description);
    if (narrowEdit && editTab === "answers") {
      setEditTab("page");
      requestAnimationFrame(() => paneRef.current?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(res.blockId)}"]`)?.focus());
    }
  };

  const handleAddNonJson = (callId: string, kind: "text" | "image" | "json") => {
    const res = addBlockForNonJson(activeTool, callId, kind);
    changeDraft(res.tool);
    setSelected(res.blockId);
    setFocusInspector(false);
    setEditAnnounce(res.description);
    if (narrowEdit) setEditTab("page");
  };

  const handleAddAction = (preferCallId?: string) => {
    const res = addActionButton(activeTool, preferCallId);
    changeDraft(res.tool);
    setSelected(res.blockId);
    setFocusInspector(false);
    setEditAnnounce(res.description);
    const added = res.tool.blocks.find((b) => b.id === res.blockId);
    if (!added?.callId) setConnect({ blockId: res.blockId });
    if (narrowEdit) setEditTab("page");
  };

  const handleRemoveMissingField = (ref: MissingFieldRef) => {
    const block = activeTool.blocks.find((b) => b.id === ref.blockId);
    if (!block) return;
    changeDraft({ ...activeTool, blocks: activeTool.blocks.map((b) => (b.id === block.id ? removeField(b, ref.fieldIndex) : b)) });
    setEditAnnounce(`Removed ${ref.label} from ${ref.blockTitle}.`);
  };

  /**
   * Puts the answers looked up while editing on the finished page, when the saved tool still sends and reads what they were
   * looked up with. The page's own answers are cleared only when the edits changed that. Typing another value or using
   * another environment is no edit: the page then keeps its answers and names their environment, as it does without editing.
   */
  const carryAnswers = (saved: Tool) => {
    const has = (s: SessionState) => Object.keys(s.results).length > 0 || s.releasedFrom !== null;
    const values = (t: Tool, s: SessionState) => valuesSetup(t, s.typed ?? s.inputs);
    const fits = (s: SessionState) => !s.setup || (s.setup.calls === callsSetup(saved) && s.setup.values === values(saved, s));
    if (has(buildState) && !buildState.running && fits(buildState)) {
      session.seed(buildState);
      return;
    }
    const used = session.getState();
    const edited = callsSetup(saved) !== callsSetup(tool) || values(saved, used) !== values(tool, used);
    if (has(used) || used.running ? edited && !fits(used) : has(buildState) && !fits(buildState)) session.outdate({ ...used.inputs, ...buildState.inputs });
  };

  const handleSaveAndFinish = () => {
    if (dirty && !saveDraft(tool.id, toast.show)) return;
    if (!dirty) setDraft(tool.id, null);
    if (starter) set({ starter: null });
    carryAnswers(dirty && draft ? draft : tool);
    setSelected(null);
    setFocusInspector(false);
    onBuilding(false);
    requestAnimationFrame(() => editBtnRef.current?.focus({ preventScroll: true }));
  };

  const handleDiscard = () => {
    discardDraft(tool.id, toast.show, () => onBuilding(true));
    setSelected(null);
    setFocusInspector(false);
    onBuilding(false);
    requestAnimationFrame(() => editBtnRef.current?.focus({ preventScroll: true }));
  };

  const changeLock = (envChoice: ToolEnvironment) => patchTool(tool.id, (t) => ({ ...t, settings: { ...t.settings, environment: envChoice } }));
  const changeRefresh = (refresh: ToolRefresh | undefined) => patchTool(tool.id, (t) => withRefresh(t, refresh));

  const saveHtml = async (t: Tool) => {
    const st = toolSessions.get(t.id).getState();
    const inputs = st.viewing?.inputs ?? st.inputs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let omittedHistory = false;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), 1000);
    });
    try {
      const html = await toToolSnapshot({
        tool: t,
        results: st.results,
        inputs,
        metricInputsByCall: Object.fromEntries(Object.entries(st.stamps).map(([id, stamp]) => [id, stamp.inputs])),
        findRequest: requestLookup(),
        environmentName: st.answersFrom?.name,
        metricEnvironmentId: toolEnvironmentId,
        metricEnvironmentName: st.answersFrom && st.answersFrom.id !== toolEnvironmentId ? toolEnvironmentName : undefined,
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
  const oldAnswers = deleted && shown.answersFrom ? originName(shown.answersFrom) : answersElsewhere(shown, { id: toolEnvironmentId });

  const environmentBar = (
    <EnvironmentBar
      key={tool.id}
      on={on}
      app={app}
      environments={environments}
      answersFrom={oldAnswers}
      actionOnly={activeTool.calls.every((c) => c.write)}
      runningOn={runningOn}
      lateAction={shown.lateAction}
      onChange={changeLock}
    />
  );

  const useNoticeExtra = notice ? (
    <span className="small notice" role="status" title={notice}>
      {notice}
    </span>
  ) : undefined;

  const useRecentLookups = (
    <RecentLookups
      recents={view.recents}
      activeId={state.recordId}
      onOpen={(record) => onBuilding(false, () => session.show(record, environments, on.usable ? (environment?.id ?? null) : undefined, tool))}
      onClear={() => removeLookupsWithUndo(tool.id, false, toast.show)}
      keeps={tool.settings.keepHistory}
      onKeep={(keepHistory) => saveTool({ ...tool, settings: { ...tool.settings, keepHistory } }, toast.show)}
    />
  );

  const useMenuItems = [
    { label: "Export tool", icon: <ExportIcon />, onSelect: () => exportThis(), title: "Save this tool, with the saved requests it uses and the names (never the values) of the environment variables it needs, to a file. Unsaved edits are not included." },
    { label: "Export with sample answers", icon: <ExportIcon />, onSelect: () => exportThis(true), title: "Also include the last successful answer of each call, with secrets masked, so the blocks have something to show on import." },
    { label: "Delete tool", icon: <TrashIcon />, onSelect: onDelete, danger: true, separated: true, disabled: state.running || state.recording || buildState.running, title: state.running || state.recording || buildState.running ? "Stop the lookup first" : "Its recent lookups are removed too" },
  ];

  // ---- Editing view (live page + left Answers list + floating BlockInspector) ----

  const shownInInputBlocks = useMemo(() => new Set(activeTool.blocks.filter((b) => b.type === "input").map((b) => b.inputName)), [activeTool.blocks]);
  const barInputs = useMemo(() => activeTool.inputs.filter((i) => !shownInInputBlocks.has(i.name)), [activeTool.inputs, shownInInputBlocks]);
  const editCounts = progressCounts(activeTool, buildState.results, buildState.sending);
  const editHasAny = Object.keys(buildState.results).length > 0 || buildState.running;
  const noReadCalls = activeTool.calls.filter((c) => !c.write).length === 0;
  const starterAsking = !!starter && starter.askFor.length > 0 && !editHasAny;
  const sampleGuard = guardFor(environment);
  const selectedBlock = building && selected ? activeTool.blocks.find((b) => b.id === selected) ?? null : null;

  const editRetry = (callId: string) => {
    void retry(buildSession, activeTool, callId, () => runEditLookup(activeTool), false, (env, go) =>
      sampleConfirm.startOrAsk(env.environment, "Look up", activeTool.name, go),
    );
  };
  const editRetryItem = (callId: string, index: number) => {
    void retryItem(buildSession, activeTool, callId, index, false, (env, go) =>
      sampleConfirm.startOrAsk(env.environment, "Look up", activeTool.name, go),
    );
  };

  const editBoardActions = {
    onInput: (name: string, value: string) => buildSession.setInput(name, value),
    onRunKey: () => runEditLookup(activeTool),
    onOpenRequest,
    onCopy: copy,
    onPick: (callId: string, index: number | null, listId?: string) => buildSession.choosePick(callId, index, listId),
    onRetry: editRetry,
    onRetryItem: editRetryItem,
    onRunAction: () => {
      // Action blocks are inert while editing: never send write calls.
    },
    guard,
    environmentId: toolEnvironmentId,
    environmentName: toolEnvironmentName,
    blocked: blockedBy(buildState, activeTool),
    retryAlone: (callId: string) => retryAlone(activeTool, buildState, callId, findRequest, displayedEnvironment),
  };

  const showEditTab = (tab: EditTab) => {
    setEditTab(tab);
    setFocusInspector(false);
  };
  const onEditTabKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") return;
    const to = nextByArrow(EDIT_TABS.indexOf(editTab), e.key, EDIT_TABS.length);
    if (to === null) return;
    e.preventDefault();
    showEditTab(EDIT_TABS[to]);
    editTabStripRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };

  return (
    <div className="tool-pane" ref={paneRef}>
      {building ? (
        <div
          className={`tool-live-shell${narrowEdit ? " editing-tabs" : ""}`}
          onDragStart={(e) => {
            if (e.dataTransfer.types.includes(ANSWER_FIELD_DRAG_TYPE)) e.dataTransfer.setData(FIELD_DRAG_SOURCE, fieldDragSource);
          }}
        >
          {narrowEdit && (
            <Tabs variant="underline" value={editTab} onValueChange={(v) => showEditTab(v as EditTab)} className="w-full gap-0">
              <TabsList className="tool-edit-tabs px-2" aria-label="Editing panels" ref={editTabStripRef} onKeyDown={onEditTabKeyDown}>
                {EDIT_TABS.map((t) => (
                  <TabsTrigger
                    key={t}
                    value={t}
                    id={`${editTabsId}-${t}-tab`}
                    aria-controls={`${editTabsId}-${t}-panel`}
                  >
                    {EDIT_TAB_LABELS[t]}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}

          <div
            id={`${editTabsId}-answers-panel`}
            role={narrowEdit ? "tabpanel" : undefined}
            aria-labelledby={narrowEdit ? `${editTabsId}-answers-tab` : undefined}
            className={narrowEdit && editTab !== "answers" ? "live-panel-hidden" : "answers-panel-wrap"}
            style={{ display: narrowEdit && editTab !== "answers" ? "none" : "flex", minHeight: 0 }}
          >
            <AnswersPanel
              tool={activeTool}
              findRequest={findRequest}
              state={buildState}
              onChange={changeDraft}
              onAddField={(pick) => handleAddField(pick)}
              onAddNonJson={handleAddNonJson}
              onAddAction={(callId) => handleAddAction(callId)}
              onRemoveMissingField={handleRemoveMissingField}
              onCallSettings={(callId) => setConnect({ callId })}
              onEditInputs={() => setSettings("inputs")}
              onOpenRequest={onOpenRequest}
              onRetry={editRetry}
              retryAlone={(callId) => retryAlone(activeTool, buildState, callId, findRequest, displayedEnvironment)}
            />
          </div>

          <main
            id={`${editTabsId}-page-panel`}
            role={narrowEdit ? "tabpanel" : undefined}
            aria-labelledby={narrowEdit ? `${editTabsId}-page-tab` : undefined}
            className={`tool-main tool-build${narrowEdit && editTab !== "page" ? " live-panel-hidden" : ""}`}
          >
            <div className="tool-head tool-use-head">
              <div className="tool-head-top">
                <div className="tool-title">
                  <div className="tool-title-row">
                    <h2>{activeTool.name || "(unnamed)"}</h2>
                    <span className={`tool-editing-chip${dirty ? " dirty" : ""}`} role="status" title={dirty ? "Editing, not saved yet" : undefined}>
                      Editing{dirty && <span className="visually-hidden">, not saved yet</span>}
                    </span>
                  </div>
                  {activeTool.description && <p className="muted small">{activeTool.description}</p>}
                </div>
                <div className="tool-head-actions">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setSettings("settings")}>
                    Settings
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={handleDiscard}>
                    Discard
                  </Button>
                  <Button
                    type="button"
                    variant={dirty ? "primary" : "secondary"}
                    size="sm"
                    className={cn("build-save", dirty && "dirty")}
                    onClick={handleSaveAndFinish}
                    disabled={blockers.length > 0}
                    title={blockers[0]?.message ?? (dirty ? "Save edits and return to using this tool" : "Finish editing")}
                  >
                    Save and finish
                  </Button>
                </div>
              </div>
              {environmentBar}
              {blockers.length > 0 && (
                <ul className="build-problems" role="alert">
                  {blockers.map((p, i) => (
                    <li key={i} className="tone-bad">
                      {p.message} {p.code === "cycle" ? "This tool cannot be saved until that is fixed." : "Fix it to save."}
                    </li>
                  ))}
                </ul>
              )}
              <form
                ref={editFormRef}
                className="tool-use-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  runEditLookup(activeTool);
                }}
                aria-label="Tool inputs"
              >
                {barInputs.map((i) => (
                  <InputControl
                    key={i.name}
                    input={i}
                    value={buildState.inputs[i.name] ?? ""}
                    onChange={(v) => buildSession.setInput(i.name, v)}
                    onEnter={() => runEditLookup(activeTool)}
                    choices={inputChoices(i, buildState.results)}
                  />
                ))}
                <Button
                  type="submit"
                  variant={sampleGuard ? "guarded" : "primary"}
                  size="lg"
                  className={cn("send tool-lookup px-4", sampleGuard && "guarded")}
                  style={sampleGuard ? ({ "--guard": sampleGuard.cssColor } as React.CSSProperties) : undefined}
                  disabled={!!deleted || buildState.running || blockers.length > 0 || editInputErrors.length > 0 || noReadCalls}
                  title={
                    deleted ??
                    blockers[0]?.message ??
                    editInputErrors[0]?.message ??
                    (noReadCalls ? "Only write calls are in this tool. Write calls never run while editing." : "Look up real read answers to edit this page. Write calls are never sent.")
                  }
                >
                  Look up{sampleGuard && ` on ${sampleGuard.name}`}
                </Button>
                {buildState.running && (
                  <Button type="button" variant="destructive" size="sm" className="send cancel" onClick={() => buildSession.stop()}>
                    Stop
                  </Button>
                )}
                <div className="tool-status" role="status">
                  {starterAsking && !buildState.running ? (
                    <span className="muted">Type {starter.askFor.join(", ")}, then press Look up. This tool is not saved yet.</span>
                  ) : buildState.running ? (
                    <span className="muted">
                      {buildState.pending.length > 0 ? "Waiting for you to pick a row in the table, or press Stop." : "Looking up…"}
                    </span>
                  ) : editHasAny ? (
                    <span className="tool-counts">
                      {editCounts.done} of {editCounts.total} calls done{buildState.stopped ? " · stopped" : ""}
                    </span>
                  ) : noReadCalls ? (
                    <span className="muted">Write calls are never sent while editing.</span>
                  ) : (
                    <span className="muted">
                      {barInputs.length > 0 ? "Enter an input and press Look up to edit with real answers." : "Press Look up to edit with real answers."}
                    </span>
                  )}
                </div>
              </form>
              {buildState.error && (
                <p className="tool-error tone-bad" role="alert">
                  {buildState.error}
                </p>
              )}
              {editInputErrors.length > 0 && !buildState.error && (
                <p className="tool-error tone-bad" role="alert">
                  {editInputErrors[0].message}
                </p>
              )}
            </div>

            {starterViews && (
              <div className="starter-views-wrap">
                <StarterViews
                  views={starterViews.list}
                  shownIndex={starterViews.shownIndex}
                  onChoose={chooseStarterView}
                  onDismiss={() => set({ starter: null })}
                />
              </div>
            )}

            <BlockPage
              tool={activeTool}
              state={buildState}
              findRequest={findRequest}
              actions={editBoardActions}
              selectedId={selected}
              onSelect={(id, focus = false) => {
                setSelected(id);
                setFocusInspector(focus);
              }}
              onConnect={(id) => setConnect({ blockId: id })}
              onBlocks={(blocks) => changeDraft({ ...activeTool, blocks })}
              onTool={changeDraft}
              onAdd={addBlockOfType}
              onDuplicate={(id) => changeDraft({ ...activeTool, blocks: duplicateBlock(activeTool.blocks, id, newId(), activeTool.layout?.sections) })}
              onDelete={deleteWithUndo}
              onDropField={(pick, dropTarget) => {
                if (pick.source === fieldDragSource && activeTool.calls.some((call) => call.id === pick.callId)) handleAddField(pick, dropTarget);
              }}
              onStartFromRequest={isBlankTool(activeTool) ? (r) => startFrom(r, activeTool) : undefined}
            />

            <div className="visually-hidden" role="status" aria-live="polite">
              {editAnnounce}
            </div>
          </main>

          {active && (!narrowEdit || editTab === "page") && selectedBlock && !connect && !settings && !sampleConfirm.dialog && (
            <BlockInspector
              tool={activeTool}
              block={selectedBlock}
              results={buildState.results}
              state={buildState}
              focusOnOpen={focusInspector}
              onChange={changeDraft}
              onBlock={(next) => changeDraft({ ...activeTool, blocks: activeTool.blocks.map((b) => (b.id === next.id ? next : b)) })}
              onAddButton={() => handleAddAction()}
              onMore={() => setConnect({ blockId: selectedBlock.id })}
              onRemove={() => deleteWithUndo(selectedBlock.id)}
              onClose={(returnFocus) => {
                const backId = selectedBlock.id;
                setSelected(null);
                setFocusInspector(false);
                if (returnFocus) {
                  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(backId)}"]`)?.focus({ preventScroll: true }));
                }
              }}
            />
          )}

          {connect && (
            <Activity mode={sampleConfirm.dialog ? "hidden" : "visible"}>
              <ConnectDialog
                tool={activeTool}
                target={connect}
                findRequest={findRequest}
                state={buildState}
                blocked={deleted}
                sampleGuard={sampleGuard}
                onRunSample={runEditLookup}
                onStop={() => buildSession.stop()}
                onOpenRequest={onOpenRequest}
                onCancel={() => setConnect(null)}
                onDone={(next) => {
                  if (next.calls.some((call) => call.write && activeTool.calls.some((previous) => previous.id === call.id && !previous.write))) {
                    buildSession.stop();
                  }
                  changeDraft(next);
                  setConnect(null);
                }}
              />
            </Activity>
          )}

          {settings && <ToolSettingsDialog tool={activeTool} focus={settings} onChange={changeDraft} onClose={() => setSettings(null)} />}
        </div>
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
          onEdit={() => {
            set({ buildSelect: null });
            onBuilding(true);
          }}
          editBtnRef={editBtnRef}
          recentLookups={useRecentLookups}
          menuItems={useMenuItems}
          headerExtra={useNoticeExtra}
          actions={{
            onInput: (name, value) => session.setInput(name, value),
            onRetry: (callId) => void retry(session, tool, callId, () => void lookUp(tool, true), true),
            onRunAction: (callId) => void runAction(session, tool, callId),
            guard,
            environmentId: toolEnvironmentId,
            environmentName: toolEnvironmentName,
            blocked: blockedBy(state),
            retryAlone: (callId) => retryAlone(tool, state, callId, findRequest, displayedEnvironment),
            onOpenRequest,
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
      {asking && questionCurrent && (
        <ConfirmActionDialog
          action={asking.action}
          environmentName={asking.environmentName}
          request={asking.request}
          guard={asking.guard}
          text={asking.text}
          onConfirm={() => answerAsk(true)}
          onCancel={() => answerAsk(false)}
        />
      )}
      {active && sampleConfirm.dialog}
    </div>
  );
}
