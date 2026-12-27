import { FLOW_CANVAS_MIN, FLOW_PALETTE_WIDTH, FLOW_PANEL_MIN } from "../../lib/columnWidth";
import { useSchedules } from "../../lib/flows/scheduler";
import { flowJob } from "../../lib/runs/jobs/flow";
import { onRunSaved, stop } from "../../lib/runs/registry";
import { startRun } from "../../lib/runs/startRun";
import { useRuns } from "../useRuns";
import { scheduleChip } from "../../lib/flows/scheduleChip";
import { switcherId, switcherItems, switcherTarget } from "../../lib/flows/switcher";
import { flowRunEnvironment, manualScheduleEntry, scheduleEnvironment, scheduleEnvironmentText } from "../../lib/flows/scheduleEnv";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadCollections } from "../../lib/collections";
import { ENV_COLOR_VARS, environmentVars, guardFor, guardStyle } from "../../lib/environments";
import { preventRepeatedButtonActivation, useProductionConfirm } from "../shell/ConfirmProductionDialog";
import { requireStoredWrites, UNSAVED_ENVIRONMENTS } from "../../lib/pendingWrites";
import { getActiveEnvironmentId, setActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { useEnvironments } from "../useEnvironments";
import { SectionVariablesPanel } from "../variables/SectionVariablesPanel";
import { flowPlaceholders } from "../../lib/usedVariables";

import { stepStatusCode } from "../../lib/flows/flowReport";
import { activeEdgeIds } from "../../lib/flows/progress";
import { describeImport, importFlowsFile, toFlowsFile, type FlowsImport } from "../../lib/flows/flowFile";
import { deleteFlowRun, getFlowRun, listFlowRuns } from "../../lib/flows/flowRunStore";
import { newFlow, nodeLabel, shownSteps } from "../../lib/flows/flows";
import { readFlowItems } from "../../lib/flows/items";
import { libraryStore, maskAnswers, updateList, useLibrary } from "../../lib/library/libraryStore";
import { nextDueAfter } from "../../lib/flows/schedule";
import type { Flow, FlowNode, FlowRun, FlowRunSummary } from "../../lib/flows/types";
import { hasErrors, validateFlow } from "../../lib/flows/validate";
import { newId } from "../../lib/ids";
import { saveTextFile } from "../../lib/saveFile";
import { isString, load, save } from "../../lib/storage";
import type { CaseResult } from "../../lib/testing/types";
import type { ShellCommand, ShellProps } from "../../Root";
import { CopyIcon, TrashIcon, AlertIcon, ClockIcon, UndoIcon, RedoIcon, ExportIcon } from "../shell/Icons";
import { OverflowMenu } from "../shell/OverflowMenu";
import { useToast } from "../shell/Toast";
import { MOD_KEY, TopBar } from "../shell/TopBar";
import { useDeferredDelete } from "../shell/useDeferredDelete";
import { reinsert, removeById } from "../../lib/listUndo";
import { canRedo, canUndo, createUndoStack, pushUndo, redo, undo, type UndoStack } from "../../lib/undoStack";
import { TitleSwitcher } from "../shell/TitleSwitcher";
import { useCollapsed } from "../shell/useCollapsed";
import { RunningLine } from "./RunningLine";
import { FlowCanvas, type NodeRunState } from "./FlowCanvas";
import { FlowRunPanel, type FlowRunView } from "./FlowRunPanel";
import { FlowRunReport } from "./FlowRunReport";
import { ImportButton } from "../shell/ImportButton";
import { FlowsSidebar, type ScheduleInfo } from "./FlowsSidebar";
import { NodeSettings } from "./NodeSettings";
import { NAV_MAIN_MIN, navHandleProps, useNavWidth } from "../useNavWidth";
import { useViewportWidth } from "../useViewportWidth";
import { useFlowPanelWidth } from "./useFlowPanelWidth";
import "./flows.css";
import "../panelsSidebarMotion.css";
import { formatDateTime, formatTime, formatWeekday } from "../../lib/format";

const OPEN_FLOW_KEY = "rest-runner.flow-open";

const setFlows = (change: (flows: Flow[]) => Flow[]) => updateList("flows", change);
const findFlow = (id: string) => libraryStore.get().flows.find((f) => f.id === id);

interface Props {
  /** True when Flows is on screen. */
  active: boolean;
  shell: ShellProps;
  command: ShellCommand | null;
}

function viewOf(run: FlowRun): FlowRunView {
  return {
    flowId: run.flowId,
    environmentName: run.environmentName,
    environmentDetails: run.environmentDetails,
    running: false,
    steps: shownSteps(run.stepList, run.flow.nodes),
    runningNodeIds: [],
    startedAt: Date.parse(run.startedAt),
    finishedAt: Date.parse(run.finishedAt),
    end: run.end,
    endReason: run.endReason,
    broken: run.broken,
    passedSteps: run.passedSteps,
    failedSteps: run.failedSteps,
    runId: run.id,
  };
}

function runStateOf(view: FlowRunView | null): Map<string, NodeRunState> {
  const map = new Map<string, NodeRunState>();
  if (!view) return map;
  for (const s of [...view.steps].sort((a, b) => a.index - b.index)) map.set(s.nodeId, { status: s.status, runs: (map.get(s.nodeId)?.runs ?? 0) + 1, statusCode: stepStatusCode(s) });
  if (view.running) for (const id of view.runningNodeIds) map.set(id, { status: "running", runs: map.get(id)?.runs ?? 0 });
  return map;
}

/** The call a Run request step made the last time it ran in the shown run. */
function lastCallOf(view: FlowRunView | null, nodeId: string): CaseResult | null {
  const steps = (view?.steps ?? []).filter((s) => s.nodeId === nodeId).sort((a, b) => b.index - a.index);
  return steps[0]?.child?.results[0] ?? null;
}

function timeLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? formatTime(d) : `${formatWeekday(d)} ${formatTime(d)}`;
}

/** Flows mode: chain test cases, suites and saved requests on a canvas and run them as one. */
export function FlowsApp({ active, shell, command }: Props) {
  const [navCollapsed, toggleNav, navAnimating] = useCollapsed("rest-runner.flows-nav-collapsed");
  const layoutRef = useRef<HTMLDivElement>(null);
  const flows = useLibrary("flows");
  const [openFlowId, setOpenFlowId] = useState<string | null>(() => load<string | null>(OPEN_FLOW_KEY, null, isString));
  const { environments, readEnvironments, storeEnvironments, prepareRunEnvironments } = useEnvironments();
  const envId = useActiveEnvironmentId();
  const suites = useLibrary("suites", active);
  const collections = useLibrary("collections", active);
  const items = useMemo(() => readFlowItems({ suites, collections }), [suites, collections]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deselectNonce, setDeselectNonce] = useState(0);
  const closeSettings = () => {
    setSelectedId(null);
    setDeselectNonce((n) => n + 1);
  };
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  const clearFocusNode = useCallback(() => setFocusNodeId(null), []);
  const flowRuns = useRuns("flow");
  const [runs, setRuns] = useState<FlowRunSummary[]>([]);
  /** The saved run whose report is open full width. */
  const [reportId, setReportId] = useState<string | null>(null);
  /** A saved run shown on the canvas: its flow as it was, read-only. */
  const [viewed, setViewed] = useState<FlowRun | null>(null);
  const [latest, setLatest] = useState<FlowRun | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const schedules = useSchedules();
  const confirmRun = useProductionConfirm(active);

  useEffect(() => {
    if (!libraryStore.store("flows")) setNotice("Could not save flows: local storage is full.");
  }, [flows]);
  useEffect(() => {
    save(OPEN_FLOW_KEY, openFlowId);
  }, [openFlowId]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  // Environments are edited in the other modes; pick up changes whenever Flows is shown.
  useEffect(() => {
    if (active) readEnvironments();
  }, [active]);

  const refreshRuns = useCallback(() => {
    listFlowRuns()
      .then(setRuns)
      .catch(() => setRuns([]));
  }, []);
  useEffect(() => {
    refreshRuns();
    return onRunSaved((kind) => kind === "flow" && refreshRuns());
  }, [refreshRuns]);
  const toast = useToast();
  const runDelete = useDeferredDelete(deleteFlowRun, refreshRuns);

  const flow = viewed ? viewed.flow : (flows.find((f) => f.id === openFlowId) ?? null);
  const readOnly = viewed !== null;
  const usedNames = useMemo(() => (flow ? flowPlaceholders(flow, items) : []), [flow, items]);
  const problems = useMemo(() => (flow && !readOnly ? validateFlow(flow, items.suites, items.findRequest, { environmentIds: environments.map((e) => e.id) }) : []), [flow, items, readOnly, environments]);
  // A run deleted with Undo pending is already gone from the Last run panel.
  const latestRunId = flow && !readOnly ? (runs.find((r) => r.flowId === flow.id && !runDelete.hidden.has(r.id))?.id ?? null) : null;
  const current = flowRuns.find((r) => r.view.flowId === flow?.id);
  const liveRun = current?.view ?? null;
  const live = liveRun && !liveRun.running && liveRun.runId && runDelete.hidden.has(liveRun.runId) ? null : liveRun;

  useEffect(() => {
    let on = true;
    if (!latestRunId) {
      setLatest(null);
      return;
    }
    getFlowRun(latestRunId)
      .then((r) => on && setLatest(r ?? null))
      .catch(() => on && setLatest(null));
    return () => {
      on = false;
    };
  }, [latestRunId]);

  const shownRun: FlowRunView | null = useMemo(() => {
    if (!flow) return null;
    if (viewed) return viewOf(viewed);
    if (live && (live.running || !live.runId || live.runId !== latest?.id)) return live;
    if (latest && latest.flowId === flow.id) return viewOf(latest);
    return null;
  }, [flow, viewed, live, latest]);
  const runState = useMemo(() => runStateOf(shownRun), [shownRun]);
  const animatedEdges = useMemo(
    () => (flow && shownRun?.running ? activeEdgeIds(flow, shownRun.steps, shownRun.runningNodeIds) : undefined),
    [flow, shownRun],
  );

  /** Undo/redo history per flow (snapshots of the whole flow). */
  const [stacks, setStacks] = useState<Record<string, UndoStack<Flow>>>({});
  const stacksRef = useRef(stacks);
  stacksRef.current = stacks;
  /** An edit made by the person: saved, and recorded so it can be undone. `group` merges a burst of typing into one step. */
  const updateFlow = useCallback((next: Flow, group?: string) => {
    const before = findFlow(next.id) ?? next;
    setFlows((list) => list.map((f) => (f.id === next.id ? next : f)));
    setStacks((all) => ({ ...all, [next.id]: pushUndo(all[next.id] ?? createUndoStack(before), next, { group }) }));
  }, []);
  const updateNode = (node: FlowNode) => flow && updateFlow({ ...flow, nodes: flow.nodes.map((n) => (n.id === node.id ? node : n)) }, `node:${node.id}`);
  const deleteNode = (id: string) => {
    if (!flow) return;
    updateFlow({ ...flow, nodes: flow.nodes.filter((n) => n.id !== id), edges: flow.edges.filter((e) => e.source !== id && e.target !== id) });
    setSelectedId(null);
  };
  const stepHistory = (direction: "undo" | "redo") => {
    if (!flow || viewed) return;
    const stack = stacksRef.current[flow.id] ?? createUndoStack(flow);
    const next = direction === "undo" ? undo(stack) : redo(stack);
    if (next === stack) return;
    setStacks((all) => ({ ...all, [flow.id]: next }));
    setFlows((list) => list.map((f) => (f.id === flow.id ? next.present : f)));
    if (selectedId && !next.present.nodes.some((n) => n.id === selectedId)) closeSettings();
  };
  const flowStack = flow ? stacks[flow.id] : undefined;

  const openFlow = (id: string) => {
    setViewed(null);
    setReportId(null);
    setOpenFlowId(id);
    setSelectedId(null);
  };

  const createFlow = () => {
    const f = newFlow();
    setFlows((list) => [...list, f]);
    openFlow(f.id);
  };

  /** Several flows can run at once, but one flow only once at a time. Switching the environment while it runs, or is being confirmed, does not move it. */
  const runByHand = (f: Flow, what: string, entryNodeId?: string, onlyRows?: { loopNodeId: string; rows: number[] }, onStart?: () => void) => {
    const environments = prepareRunEnvironments();
    if (!environments) {
      setNotice(UNSAVED_ENVIRONMENTS);
      return;
    }
    setNotice((n) => (n === UNSAVED_ENVIRONMENTS ? null : n));
    const appEnvironmentId = getActiveEnvironmentId();
    const runEntry = manualScheduleEntry(f);
    if (runEntry && scheduleEnvironment(runEntry, environments, appEnvironmentId).missing) {
      setNotice("Could not run flow: its Schedule step's environment was deleted.");
      return;
    }
    const env = flowRunEnvironment(f, runEntry?.id, environments, appEnvironmentId);
    startRun(flowJob(f, env, { entryNodeId, onlyRows }), {
      ask: confirmRun.askFor(env, what, f.name),
      onStarted: () => {
        // The run panel takes the right-hand side; a step picked while it runs shows read-only settings.
        if (f.id === openFlowId) closeSettings();
        onStart?.();
      },
      // A schedule can start this flow while the question is open.
      onBusy: () => setNotice("This flow is already running."),
    });
  };
  const runButton = useRef<HTMLButtonElement>(null);

  const scheduleInfo = useMemo(() => {
    const out: Record<string, ScheduleInfo> = {};
    const now = new Date();
    for (const f of flows) {
      let next: Date | null = null;
      let nextEnv = "";
      let skipped: { due: string; reason: string } | undefined;
      for (const n of f.nodes) {
        if (n.type !== "schedule" || !n.enabled) continue;
        const due = nextDueAfter(n.schedule, now);
        if (due && (!next || due < next)) {
          next = due;
          nextEnv = scheduleEnvironmentText(scheduleEnvironment(n, environments, envId));
        }
        const s = schedules[n.id]?.skipped;
        if (s && (!skipped || s.due > skipped.due)) skipped = s;
      }
      if (next || skipped) {
        out[f.id] = {
          next: next ? timeLabel(next.toISOString()) : undefined,
          environment: next ? nextEnv : undefined,
          skipped: skipped ? `Skipped the ${timeLabel(skipped.due)} run: ${skipped.reason}.` : undefined,
        };
      }
    }
    return out;
    // Recomputed when the scheduler state changes, which happens at least on every due time.
  }, [flows, schedules, environments, envId]);

  const duplicateFlow = (source: Flow) => {
    const copy = { ...structuredClone(source), id: newId(), name: `${source.name} copy` };
    // Schedule steps get new ids so the copy keeps its own schedule state.
    const ids = new Map(copy.nodes.map((n) => [n.id, n.type === "schedule" ? newId() : n.id]));
    copy.nodes = copy.nodes.map((n) => ({ ...n, id: ids.get(n.id)! }));
    copy.edges = copy.edges.map((e) => ({ ...e, source: ids.get(e.source)!, target: ids.get(e.target)! }));
    setFlows((list) => [...list, copy]);
    openFlow(copy.id);
  };

  const deleteFlow = (target: Flow) => {
    const taken = removeById(flows, target.id);
    if (!taken) return;
    setFlows((list) => list.filter((f) => f.id !== target.id));
    setOpenFlowId(null);
    toast.show({
      message: `Deleted the flow "${target.name || "(unnamed)"}"`,
      onUndo: () => {
        setFlows((list) => reinsert(list, taken.item, taken.index));
        setOpenFlowId(taken.item.id);
      },
    });
  };

  const openRunReport = (id: string) => {
    setViewed(null);
    setSelectedId(null);
    setReportId(id);
  };

  /** Runs the flow again from Start with one Loop limited to the rows that failed. Uses the flow as it is now. */
  const rerunFailed = (flowId: string, loopNodeId: string, rows: number[]) => {
    const f = findFlow(flowId);
    if (!f) {
      setNotice("That flow was deleted, so it can't be run again.");
      return;
    }
    if (!f.nodes.some((n) => n.id === loopNodeId && n.type === "loop")) {
      setNotice("The Loop over CSV step is no longer in this flow, so its failed rows can't be re-run.");
      return;
    }
    // Cancel leaves the report open.
    runByHand(f, `Re-run ${rows.length} failed row${rows.length === 1 ? "" : "s"}`, undefined, { loopNodeId, rows }, () => {
      setViewed(null);
      setReportId(null);
      setOpenFlowId(flowId);
      setSelectedId(null);
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) runButton.current?.focus({ preventScroll: true });
      });
    });
  };

  const showRunOnCanvas = (r: FlowRun) => {
    setReportId(null);
    setSelectedId(null);
    setViewed(r);
  };

  const exportFlows = async (list: Flow[]) => {
    try {
      const { suites } = libraryStore.get();
      // As stored: an answer there is masked with the secrets known when it was saved, also one that was replaced since.
      const collections = loadCollections();
      const fileName = list.length === 1 ? `${list[0].name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "flow"}.flow.json` : "rest-runner-flows.json";
      const result = await saveTextFile(fileName, toFlowsFile(list, suites, collections), "REST Runner flows", "json");
      if (result.saved) setNotice(result.path ? `Exported to ${result.path}` : "Export downloaded.");
    } catch (e) {
      setNotice(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const importFlows = async (file: File) => {
    try {
      const text = await file.text();
      requireStoredWrites();
      let result!: FlowsImport;
      const { stored } = libraryStore.update((now) => {
        result = importFlowsFile(text, now);
        const [added, replaced] = result.counts.suites;
        return { ...now, flows: result.flows, suites: added + replaced > 0 ? result.suites : now.suites, collections: maskAnswers(result.collections) };
      }, { onlyIfStored: true });
      if (!stored) throw new Error("local storage is full");
      setNotice(null);
      // Several sentences, which the one line for notices would cut off.
      toast.show({ message: describeImport(file.name, result) });
    } catch (e) {
      setNotice(`Could not import ${file.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || reportId) return;
      const key = e.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, [contenteditable=true], .cm-editor") || document.querySelector(".modal-backdrop, .sheet-backdrop"))) return;
      e.preventDefault();
      stepHistory(key === "y" || e.shiftKey ? "redo" : "undo");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const lastCommand = useRef<number | null>(null);
  useEffect(() => {
    if (!command || lastCommand.current === command.nonce) return;
    lastCommand.current = command.nonce;
    if (command.type === "environments-changed") readEnvironments();
    if (command.type === "open-flow") {
      readEnvironments();
      const target = findFlow(command.flowId);
      if (!target) {
        setNotice("That flow no longer exists.");
        return;
      }
      openFlow(target.id);
      if (command.nodeId && target.nodes.some((n) => n.id === command.nodeId)) {
        setSelectedId(command.nodeId);
        setFocusNodeId(command.nodeId);
      }
      return;
    }
    if (command.type !== "open") return;
    const item = command.item;
    if (item.kind === "flow") {
      if (flows.some((f) => f.id === item.id)) openFlow(item.id);
      else setNotice("That flow no longer exists.");
    } else if (item.kind === "flow-run") {
      openRunReport(item.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [command]);

  const runningIds = flowRuns.filter((r) => r.running).map((r) => r.view.flowId);
  const flowRunning = !!flow && runningIds.includes(flow.id);
  const warningCount = problems.filter((p) => p.level === "warning").length;
  const chip = flow ? scheduleChip(flow, new Date(), environments, envId) : null;
  const selected = flow && selectedId ? (flow.nodes.find((n) => n.id === selectedId) ?? null) : null;
  const palette = readOnly ? 0 : FLOW_PALETTE_WIDTH;
  const reserved = flow && !reportId ? FLOW_CANVAS_MIN + palette + FLOW_PANEL_MIN - NAV_MAIN_MIN : 0;
  const nav = useNavWidth("rest-runner.flows-nav-width", layoutRef, 240, reserved);
  const viewportWidth = useViewportWidth();
  // Match the compact sidebar breakpoint in flows.css and the collapsed track in layout.css.
  const sidebarWidth = viewportWidth <= 1000 ? 0 : navCollapsed ? 40 : nav.width;
  const panel = useFlowPanelWidth(layoutRef, sidebarWidth, palette);
  const labelFor = (id: string) => {
    const n = flow?.nodes.find((x) => x.id === id);
    return n ? nodeLabel(n, items.suites, items.findRequest) : "";
  };
  const hasStart = !!flow?.nodes.some((n) => n.type === "start");
  const runEntry = flow ? manualScheduleEntry(flow) : undefined;
  const appEnv = environments.find((e) => e.id === envId);
  const guard = guardFor(flowRunEnvironment(flow ?? { nodes: [] }, runEntry?.id, environments, envId));
  const shownRuns = runs.filter((r) => !runDelete.hidden.has(r.id));
  const small = viewportWidth <= 1000;
  const openRunId = reportId ?? viewed?.id;
  const showSwitcher = small || (!!flow && !reportId);

  return (
    <div className="mode flows-mode" onKeyDownCapture={preventRepeatedButtonActivation}>
      <TopBar
        mode="flows"
        onQuickOpen={shell.onQuickOpen}
        searchPlaceholder="Jump to a flow, flow run, suite or case…"
        switcher={
          showSwitcher ? (
            <TitleSwitcher
              noun="Flows"
              title={reportId ? (shownRuns.find((r) => r.id === reportId)?.flowName ?? "Flow run") : (flow?.name ?? "Pick a flow")}
              items={switcherItems(flows, small ? shownRuns : [])}
              activeId={small && openRunId ? switcherId({ kind: "run", id: openRunId }) : openFlowId && switcherId({ kind: "flow", id: openFlowId })}
              onOpen={(value) => {
                const { kind, id } = switcherTarget(value);
                if (kind === "run") openRunReport(id);
                else openFlow(id);
              }}
              onNew={createFlow}
              onImport={(f) => void importFlows(f)}
              onExport={flows.length > 0 ? () => void exportFlows(flows) : undefined}
            />
          ) : undefined
        }
        environments={environments}
        activeEnvId={envId}
        onEnvChange={setActiveEnvironmentId}
        envTitle="The whole app uses this environment. A Schedule step can pin its own. Environments are edited in Requests mode."
      />
      <div
        ref={layoutRef}
        data-sidebar-animate={navAnimating ? "true" : undefined}
        className={`flows-layout ${reportId ? "with-report" : ""} ${navCollapsed ? "nav-collapsed" : ""}`}
        style={{ "--panel-w": `${panel.width}px`, "--palette-w": `${palette}px`, "--nav-w": navCollapsed ? undefined : `${nav.width}px` } as React.CSSProperties}
      >
        {!navCollapsed && <div className="nav-resize" {...navHandleProps(nav)} />}
        <FlowsSidebar
          collapsed={navCollapsed}
          onToggleCollapsed={() => toggleNav()}
          flows={flows}
          activeFlowId={openFlowId}
          onOpenFlow={openFlow}
          onNewFlow={createFlow}
          onExport={() => void exportFlows(flows)}
          onImport={(f) => void importFlows(f)}
          runs={shownRuns}
          activeRunId={reportId ?? viewed?.id ?? null}
          onOpenRun={openRunReport}
          runningFlowIds={runningIds}
          scheduleInfo={scheduleInfo}
        />
        {reportId ? (
          <main className="workspace full-view">
            <FlowRunReport
              runId={reportId}
              currentEnvironment={appEnv}
              notice={notice}
              onBack={() => setReportId(null)}
              onDelete={(run) => {
                runDelete.request(run.id, run.stepList.some((s) => s.child) ? "Deleted the flow run and its suite results in Testing" : "Deleted the flow run");
                setReportId(null);
              }}
              onShowCanvas={showRunOnCanvas}
              onRerunFailed={rerunFailed}
              rerunOff={(id) => (runningIds.includes(id) ? "This flow is running now." : undefined)}
            />
          </main>
        ) : flow ? (
          <>
            <main className="flow-main">
              <div className="flow-head">
                {readOnly ? (
                  <div className="flow-viewing">
                    <span>
                      Viewing the run of <strong>{viewed.flowName}</strong> from {formatDateTime(viewed.startedAt)}, as the flow was then.
                    </span>
                    <button className="secondary" onClick={() => openRunReport(viewed.id)}>
                      Open report
                    </button>
                    <button
                      className="secondary"
                      onClick={() => {
                        setViewed(null);
                        if (flows.some((f) => f.id === viewed.flowId)) setOpenFlowId(viewed.flowId);
                      }}
                    >
                      Back to editing
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flow-title">
                      <input className="flow-name" value={flow.name} onChange={(e) => updateFlow({ ...flow, name: e.target.value }, "name")} aria-label="Flow name" placeholder="Flow name" title={flow.name || undefined} />
                      <input
                        className="flow-desc"
                        value={flow.description}
                        onChange={(e) => updateFlow({ ...flow, description: e.target.value }, "description")}
                        aria-label="Description"
                        title={flow.description || undefined}
                        placeholder="What this flow checks (optional)"
                      />
                    </div>
                    <span className="flex-gap" />
                    {notice && (
                      <span className="small notice" role="status" title={notice}>
                        {notice}
                      </span>
                    )}
                    {selected && warningCount > 0 && (
                      <button className="warning-chip" onClick={closeSettings} title="Show the list of warnings">
                        <AlertIcon size={12} label="⚠" /> {warningCount} warning{warningCount === 1 ? "" : "s"}
                      </button>
                    )}
                    {chip && (
                      <label className={`schedule-chip ${chip.enabled ? "on" : "off"}`} title={`${chip.label} · ${chip.environment}${chip.next ? ` · ${chip.next}` : ""}${chip.count > 1 ? ` (first of ${chip.count} schedules)` : ""}. Runs only while the app is open.`}>
                        <ClockIcon size={12} />
                        <span className="schedule-text">
                          {chip.label} ·{" "}
                          {chip.env && chip.env.color && chip.env.color !== "none" && <span className="env-dot" style={{ background: ENV_COLOR_VARS[chip.env.color] }} aria-hidden />}
                          {chip.environment}
                          {chip.next ? ` · ${chip.next}` : ""}
                        </span>
                        <input
                          type="checkbox"
                          role="switch"
                          checked={chip.enabled}
                          aria-label={`Schedule ${chip.label}`}
                          onChange={(e) => flow.nodes.forEach((n) => n.type === "schedule" && n.id === chip.nodeId && updateNode({ ...n, enabled: e.target.checked }))}
                        />
                      </label>
                    )}
                    <button className="icon-btn" onClick={() => stepHistory("undo")} disabled={!flowStack || !canUndo(flowStack)} aria-label="Undo" title={`Undo (${MOD_KEY}+Z)`}>
                      <UndoIcon />
                    </button>
                    <button className="icon-btn" onClick={() => stepHistory("redo")} disabled={!flowStack || !canRedo(flowStack)} aria-label="Redo" title={`Redo (${MOD_KEY}+Shift+Z)`}>
                      <RedoIcon />
                    </button>
                    <OverflowMenu
                      label="Flow actions"
                      items={[
                        { label: "Export", icon: <ExportIcon />, onSelect: () => void exportFlows([flow]), title: "Save this flow, with the suites and saved requests it runs, to a file" },
                        { label: "Duplicate", icon: <CopyIcon />, onSelect: () => duplicateFlow(flow) },
                        { label: "Delete flow", icon: <TrashIcon />, onSelect: () => deleteFlow(flow), danger: true, separated: true, disabled: flowRunning, title: flowRunning ? "Stop the run first" : "Its saved runs are kept" },
                      ]}
                    />
                    {flowRunning && live && <RunningLine flow={flow} run={live} />}
                    {/* Run and Stop are one button element, so focus stays on it after a confirmation. */}
                    {flowRunning ? (
                      <button ref={runButton} className="send cancel" onClick={() => current && stop(current.id)}>
                        Stop
                      </button>
                    ) : (
                      <button
                        ref={runButton}
                        className={`send ${guard ? "guarded" : ""}`}
                        style={guardStyle(guard) as React.CSSProperties | undefined}
                        onClick={() => runByHand(flow, "Run flow", runEntry?.id)}
                        disabled={hasErrors(problems)}
                        title={hasErrors(problems) ? "Fix the problems listed on the right first" : hasStart ? "Run the flow from its Start step" : "Run the flow from its Schedule step now"}
                      >
                        {guard ? guard.run : "Run"}{warningCount > 0 && ` · ${warningCount} warning${warningCount === 1 ? "" : "s"}`}
                      </button>
                    )}
                  </>
                )}
              </div>
              <FlowCanvas
                flow={flow}
                items={items}
                problems={problems}
                runState={runState}
                animatedEdges={animatedEdges}
                readOnly={readOnly}
                onChange={updateFlow}
                onSelect={setSelectedId}
                focusNodeId={focusNodeId}
                onFocused={clearFocusNode}
                deselectNonce={deselectNonce}
                environmentId={appEnv?.id ?? null}
              />
            </main>
            {!reportId && (
              <div
                className="splitter flows-panel-splitter"
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize the right panel"
                aria-valuenow={panel.width}
                tabIndex={0}
                onPointerDown={panel.onPointerDown}
                onKeyDown={panel.onKeyDown}
                onDoubleClick={panel.reset}
              />
            )}
            {selected && !readOnly ? (
              <NodeSettings
                node={selected}
                flow={flow}
                envVars={environmentVars(appEnv)}
                items={items}
                problems={problems}
                scheduleState={selected.type === "schedule" ? schedules[selected.id] : undefined}
                environments={environments}
                appEnvironmentId={envId}
                lastCall={selected.type === "run-request" ? lastCallOf(shownRun, selected.id) : undefined}
                onChange={updateNode}
                onDelete={() => deleteNode(selected.id)}
                onClose={closeSettings}
                onOpenSuite={shell.onOpenSuite}
                onOpenRequest={shell.onOpenRequest}
                locked={flowRunning}
              />
            ) : null}
            {/* Settings overlay the run panel in the same reserved column. */}
            <FlowRunPanel
              problems={problems}
              run={shownRun}
              currentEnvironment={appEnv}
              labelFor={labelFor}
              onFocusNode={setFocusNodeId}
              onOpenReport={shownRun?.runId ? () => openRunReport(shownRun.runId!) : undefined}
              onRerunFailed={flow && !readOnly ? (loopId, rows) => rerunFailed(flow.id, loopId, rows) : undefined}
              inert={Boolean(selected && !readOnly)}
            />
          </>
        ) : (
          <main className="suite-doc testing-empty flows-empty">
            <div>
              <h2>Flows</h2>
              <p className="muted">Order, branching and schedules live here. Checks live in Testing suites, or on a Run request step.</p>
              <p className="muted">
                Chain test cases, whole suites and saved requests on a canvas. Branch on pass or fail, run steps in parallel, loop over CSV rows, retry, and run it all at once or on a schedule.
              </p>
              {notice && <p className="small notice">{notice}</p>}
              <div className="flows-empty-actions">
                <button className="secondary" onClick={createFlow}>
                  Create a flow
                </button>
                <ImportButton className="secondary" title="Import flows from a file" onImport={(f) => void importFlows(f)} />
              </div>
            </div>
          </main>
        )}
      </div>
      {shell.section === "flows" && (
        <SectionVariablesPanel
          environments={environments}
          activeEnvId={envId}
          setEnvironments={storeEnvironments}
          setActiveEnvId={setActiveEnvironmentId}
          used={usedNames}
          scope="This flow"
          onEditEnvironments={shell.onEditEnvironments}
        />
      )}
      {confirmRun.dialog}
    </div>
  );
}
