import { AlertTriangle, Clock, Copy, Download, MoreHorizontal, Play, Redo2, Square, Trash2, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { closeStep, editFlow, findFlow, flowViews, stepHistory, type FlowView } from "../../lib/flows/flowView";
import { readSteps, resolveFlowView, setSavedFlowView, type FlowViewMode } from "../../lib/flows/steps";
import { formatMs as formatRunMs, whenLabel } from "../../lib/earlierSends";
import { exportFlows } from "../../lib/library/exports";
import { useItemState, useNoticeTimer } from "../useItemState";
import type { Environment } from "../../lib/environments";
import { FLOW_PALETTE_WIDTH } from "../../lib/columnWidth";
import { useSchedules } from "../../lib/flows/scheduler";
import { flowItem, flowJob } from "../../lib/runs/jobs/flow";
import { onRunSaved, stop, watch } from "../../lib/runs/registry";
import { isRunClearing, onRunsRemoved } from "../../lib/runs/runStore";
import { startRun } from "../../lib/runs/startRun";
import { useRuns } from "../useRuns";
import { scheduleChip } from "../../lib/flows/scheduleChip";
import { flowRunEnvironment, manualScheduleEntry, scheduleEnvironment } from "../../lib/flows/scheduleEnv";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ENV_COLOR_VARS, environmentVars, guardFor, guardStyle } from "../../lib/environments";
import { useProductionConfirm } from "../shell/ConfirmProductionDialog";
import { UNSAVED_ENVIRONMENTS } from "../../lib/pendingWrites";
import { getActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";

import { stepStatusCode } from "../../lib/flows/flowReport";
import { activeEdgeIds } from "../../lib/flows/progress";
import { getFlowRun, listFlowRuns } from "../../lib/flows/flowRunStore";
import { nodeLabel, shownSteps } from "../../lib/flows/flows";
import { readFlowItems } from "../../lib/flows/items";
import { libraryStore, useLibrary } from "../../lib/library/libraryStore";
import type { Flow, FlowNode, FlowRun, FlowRunSummary } from "../../lib/flows/types";
import { hasErrors, validateFlow } from "../../lib/flows/validate";
import type { CaseResult } from "../../lib/testing/types";
import { MOD_KEY } from "../shell/TopBar";
import { EarlierRuns } from "../EarlierRuns";
import { useDeferredDelete } from "../shell/useDeferredDelete";
import { canRedo, canUndo } from "../../lib/undoStack";
import { RunningLine } from "./RunningLine";
import { FlowCanvas, type NodeRunState } from "./FlowCanvas";
import { FlowRunPanel, type FlowRunView } from "./FlowRunPanel";
import { FlowRunReport } from "./FlowRunReport";
import { NodeSettings } from "./NodeSettings";
import { StepDetailPanel } from "./steps/StepDetailPanel";
import { StepsView } from "./steps/StepsView";
import { buildUpdatedNode, initialInlineFields, settleEditor } from "./steps/InlineFieldEditor";
import { useFlowPanelWidth } from "./useFlowPanelWidth";
import "./flows.css";
import "../panelsSidebarMotion.css";
import { formatDateTime } from "../../lib/format";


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

interface Props {
  flowId: string;
  /** True while the flow is on screen. */
  active: boolean;
  environments: Environment[];
  prepareRunEnvironments: () => Environment[] | null;
  onOpenSuite: (suiteId: string, caseId?: string) => void;
  onOpenRequest: (id: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** The last thing shown was a run of a flow that is deleted. */
  onGone: () => void;
}

/** The editor of one flow: canvas, step settings and run panel, or the report of one of its runs. What must outlive it is in flowView.ts. */
export function FlowPane({ flowId, active, environments, prepareRunEnvironments, onOpenSuite, onOpenRequest, onDuplicate, onDelete, onGone }: Props) {
  const layoutRef = useRef<HTMLDivElement>(null);
  const flows = useLibrary("flows");
  const suites = useLibrary("suites", active);
  const collections = useLibrary("collections", active);
  const envId = useActiveEnvironmentId();
  const items = useMemo(() => readFlowItems({ suites, collections }), [suites, collections]);
  const { selectedId, deselectNonce, focusNodeId, viewed, reportId, notice, stack: flowStack, view, settingsOpen, stepsDraft, singleResults, singleErrors } = useItemState(flowViews, flowId);
  const set = (patch: Partial<FlowView>) => flowViews.set(flowId, patch);
  const setNotice = (notice: string | null) => set({ notice });
  useNoticeTimer(flowViews, flowId);
  const closeSettings = () => {
    set({ settingsOpen: false });
    closeStep(flowId);
  };
  const focusStep = useCallback((id: string | null) => flowViews.set(flowId, { focusNodeId: id, ...(id ? { selectedId: id } : {}) }), [flowId]);
  const clearFocusNode = useCallback(() => flowViews.set(flowId, { focusNodeId: null }), [flowId]);
  const selectStep = useCallback((id: string | null) => flowViews.set(flowId, { selectedId: id, settingsOpen: false }), [flowId]);
  const flowRuns = useRuns("flow");
  const [runs, setRuns] = useState<FlowRunSummary[]>([]);
  const [latest, setLatest] = useState<FlowRun | null>(null);
  const schedules = useSchedules();
  const confirmRun = useProductionConfirm(active);

  const refreshRuns = useCallback(() => {
    listFlowRuns()
      .then(setRuns)
      .catch(() => setRuns([]));
  }, []);
  useEffect(() => {
    refreshRuns();
    return onRunSaved((kind) => kind === "flow" && refreshRuns());
  }, [refreshRuns]);
  const runDelete = useDeferredDelete(refreshRuns);

  const saved = flows.find((f) => f.id === flowId) ?? null;
  const flow = viewed ? viewed.flow : saved;
  const readOnly = viewed !== null;
  const problems = useMemo(() => (flow && !readOnly ? validateFlow(flow, items.suites, items.findRequest, { environmentIds: environments.map((e) => e.id) }) : []), [flow, items, readOnly, environments]);
  // A run deleted with Undo pending is already gone from the Last run panel.
  const latestRunId = flow && !readOnly ? (runs.find((r) => r.flowId === flow.id && !runDelete.hidden.has(r.id))?.id ?? null) : null;
  const current = flowRuns.find((r) => r.view.flowId === flow?.id);
  const liveRun = current?.view ?? null;
  const live = liveRun && !liveRun.running && liveRun.runId && (runDelete.hidden.has(liveRun.runId) || isRunClearing(liveRun.runId)) ? null : liveRun;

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

  const updateNode = (node: FlowNode) => {
    if (!flow) return;
    // An editor in Steps would show the old values of a step that the settings changed. One with typed text stays.
    const { editor } = stepsDraft;
    const before = flow.nodes.find((n) => n.id === node.id);
    if (before && editor?.nodeId === node.id && !editor.error) {
      const saved = initialInlineFields(before, editor.field, editor.itemId);
      const built = buildUpdatedNode(before, editor.field, editor.itemId, editor.fields);
      // Text such as "5000 ms" is saved, though it is not how the step writes it.
      const kept = Object.entries(editor.fields).every(([key, value]) => saved[key] === value) || (built.ok && JSON.stringify(built.node) === JSON.stringify(before));
      if (kept) set({ stepsDraft: { ...stepsDraft, editor: null } });
    }
    const now = findFlow(flow.id) ?? flow;
    editFlow({ ...now, nodes: now.nodes.map((n) => (n.id === node.id ? node : n)) }, `node:${node.id}`);
  };
  const deleteNode = (id: string) => {
    if (!flow) return;
    editFlow({ ...flow, nodes: flow.nodes.filter((n) => n.id !== id), edges: flow.edges.filter((e) => e.source !== id && e.target !== id) });
    set({ selectedId: null });
  };
  const step = (direction: "undo" | "redo") => {
    if (readOnly || reportId) return;
    // Asked now: the Undo of a notice can be older than the run.
    if (activeView === "steps" && watch(flowItem(flowId))?.running) return setNotice("The flow is running. Undo works again when it is done.");
    // An open editor would still show what was just undone.
    const draft = flowViews.get(flowId).stepsDraft;
    if (draft.editor || draft.prompt) set({ stepsDraft: { ...draft, editor: null, prompt: null } });
    stepHistory(flowId, direction);
    // The step that had focus can be gone.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        layoutRef.current?.querySelector<HTMLElement>(".step-card.selected, .steps-bottom-composer input")?.focus();
      }
    });
  };

  /** Several flows can run at once, but one flow only once at a time. Switching the environment while it runs, or is being confirmed, does not move it. */
  const runByHand = (given: Flow, what: string, entryNodeId?: string, onlyRows?: { loopNodeId: string; rows: number[] }, onStart?: () => void) => {
    const environments = prepareRunEnvironments();
    if (!environments) {
      setNotice(UNSAVED_ENVIRONMENTS);
      return;
    }
    // A form in Steps that adds something: added first, or shown with what is missing.
    if (!settleEditor(flowId, items, environments.map((e) => e.id), true)) {
      set({ view: "steps", reportId: null, viewed: null });
      return;
    }
    const f = findFlow(given.id) ?? given;
    if (flowViews.get(flowId).notice === UNSAVED_ENVIRONMENTS) setNotice(null);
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
        closeSettings();
        onStart?.();
      },
      // A schedule can start this flow while the question is open.
      onBusy: () => setNotice("This flow is already running."),
    });
  };
  const runButton = useRef<HTMLButtonElement>(null);

  const openReport = (id: string) => set({ viewed: null, selectedId: null, reportId: id });

  /** Runs the flow again from Start with one Loop limited to the rows that failed. Uses the flow as it is now. */
  const rerunFailed = (id: string, loopNodeId: string, rows: number[]) => {
    const f = findFlow(id);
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
      set({ viewed: null, reportId: null, selectedId: null });
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) runButton.current?.focus({ preventScroll: true });
      });
    });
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
      step(key === "y" || e.shiftKey ? "redo" : "undo");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const runningIds = flowRuns.filter((r) => r.running).map((r) => r.view.flowId);
  const flowRunning = !!flow && runningIds.includes(flow.id);
  const warningCount = problems.filter((p) => p.level === "warning").length;
  const chip = flow ? scheduleChip(flow, new Date(), environments, envId) : null;
  const selected = flow && selectedId ? (flow.nodes.find((n) => n.id === selectedId) ?? null) : null;
  const stepsModel = useMemo(() => (flow ? readSteps(flow) : null), [flow]);
  const activeView: FlowViewMode = flow && stepsModel ? resolveFlowView(flow.id, view, stepsModel.editable, readOnly) : "map";
  const switchView = useCallback(
    (next: FlowViewMode) => {
      flowViews.set(flowId, { view: next, ...(next === "map" ? { settingsOpen: false } : {}) });
      if (flow && stepsModel && (stepsModel.editable || next === "map")) {
        setSavedFlowView(flow.id, next);
      }
      // After the draw: a settings panel that closes with the old view would take focus back to where it opened.
      requestAnimationFrame(() => modeRadioRefs.current[next]?.focus());
    },
    [flowId, flow, stepsModel],
  );
  const modeRadioRefs = useRef<Record<FlowViewMode, HTMLButtonElement | null>>({ steps: null, map: null });
  const palette = readOnly || activeView === "steps" ? 0 : FLOW_PALETTE_WIDTH;
  const panel = useFlowPanelWidth(layoutRef, 0, palette);
  const labelFor = (id: string) => {
    const n = flow?.nodes.find((x) => x.id === id);
    return n ? nodeLabel(n, items.suites, items.findRequest) : "";
  };
  const hasStart = !!flow?.nodes.some((n) => n.type === "start");
  const runEntry = flow ? manualScheduleEntry(flow) : undefined;
  const appEnv = environments.find((e) => e.id === envId);
  const flowEnv = flowRunEnvironment(flow ?? { nodes: [] }, runEntry?.id, environments, envId);
  const guard = guardFor(flowEnv);
  const stepNumbers = stepsModel?.editable ? stepsModel.numbers : new Map<string, number>();
  const lastSummary = useMemo(() => {
    if (!shownRun || shownRun.running || !shownRun.end) return null;
    const label = shownRun.end === "passed" ? "Passed" : shownRun.end === "passed-handled" ? "Passed (handled)" : shownRun.end === "failed" ? "Failed" : "Stopped";
    const tone = shownRun.end === "passed" ? "ok" : shownRun.end === "passed-handled" ? "warn" : shownRun.end === "failed" ? "bad" : "";
    const dur = formatRunMs(Math.max(0, (shownRun.finishedAt ?? shownRun.startedAt) - shownRun.startedAt));
    const when = whenLabel(new Date(shownRun.startedAt).toISOString());
    return { text: `${label} ${when}, ${dur}`, tone };
  }, [shownRun]);

  const closeReport = () => {
    set({ reportId: null });
    if (!saved) onGone();
  };

  useEffect(() => {
    if (!reportId) return;
    const check = (removed?: readonly string[]) => {
      if (isRunClearing(reportId) || removed?.includes(reportId)) {
        set({ reportId: null });
        if (!libraryStore.get().flows.some((f) => f.id === flowId)) onGone();
      }
    };
    check();
    return onRunsRemoved(check);
  }, [flowId, reportId]);

  if (reportId)
    return (
      <main className="workspace full-view">
        <FlowRunReport
          runId={reportId}
          currentEnvironment={appEnv}
          notice={notice}
          onBack={closeReport}
          onDelete={(run) => {
            runDelete.request(run.id, run.stepList.some((s) => s.child) ? "Deleted the flow run and its suite results" : "Deleted the flow run");
            closeReport();
          }}
          onShowCanvas={(run) => set({ reportId: null, selectedId: null, viewed: run })}
          onRerunFailed={rerunFailed}
          rerunOff={(id) => (runningIds.includes(id) ? "This flow is running now." : undefined)}
        />
        {confirmRun.dialog}
      </main>
    );
  if (!flow) return null;
  return (
    <div ref={layoutRef} className="flow-pane" style={{ "--panel-w": `${panel.width}px`, "--palette-w": `${palette}px` } as React.CSSProperties}>
      <div className="flow-head">
          {readOnly ? (
            <div className="flow-viewing flex w-full items-center gap-2">
              <span className="flex-1 text-xs text-muted-foreground">
                Viewing the run of <strong className="text-foreground">{viewed.flowName}</strong> from {formatDateTime(viewed.startedAt)}, as the flow was then.
              </span>
              <Button variant="secondary" size="sm" onClick={() => openReport(viewed.id)}>
                Open report
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  set({ viewed: null });
                  if (!saved) onGone();
                }}
              >
                Back to editing
              </Button>
            </div>
          ) : (
            <>
              <div className="flow-title">
                <div className="flow-title-row">
                  <Input
                    className="flow-name h-7 border-transparent bg-transparent px-1.5 text-[14px] font-semibold shadow-none hover:border-border/60 focus-visible:border-ring focus-visible:bg-background"
                    value={flow.name}
                    onChange={(e) => editFlow({ ...flow, name: e.target.value }, "name")}
                    aria-label="Flow name"
                    placeholder="Flow name"
                    title={flow.name || undefined}
                  />
                  {lastSummary && (
                    <Badge
                      variant={lastSummary.tone === "ok" ? "success" : lastSummary.tone === "warn" ? "warning" : lastSummary.tone === "bad" ? "destructive" : "secondary"}
                      className={cn("flow-last-summary shrink-0 px-2 py-0 text-[10px]", lastSummary.tone && `tone-${lastSummary.tone}`)}
                    >
                      {lastSummary.text}
                    </Badge>
                  )}
                </div>
                <Input
                  className="flow-desc h-6 border-transparent bg-transparent px-1.5 text-[12px] text-muted-foreground shadow-none hover:border-border/60 focus-visible:border-ring focus-visible:bg-background focus-visible:text-foreground"
                  value={flow.description}
                  onChange={(e) => editFlow({ ...flow, description: e.target.value }, "description")}
                  aria-label="Description"
                  title={flow.description || undefined}
                  placeholder="What this flow checks (optional)"
                />
              </div>
              {notice && (
                <span className="small notice" role="status" title={notice}>
                  {notice}
                </span>
              )}
              {selected && warningCount > 0 && (
                <Button variant="outline" size="xs" className="warning-chip shrink-0 gap-1 border-warning/40 bg-warning-subtle text-warning hover:bg-warning/15" onClick={closeSettings} title="Show the list of warnings">
                  <AlertTriangle className="size-3" /> {warningCount} warning{warningCount === 1 ? "" : "s"}
                </Button>
              )}
              {chip && (
                <div className={cn("schedule-chip flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px]", chip.enabled ? "on border-border bg-secondary/70 text-foreground" : "off border-border/60 bg-muted/40 text-muted-foreground")} title={`${chip.label} · ${chip.environment}${chip.next ? ` · ${chip.next}` : ""}${chip.count > 1 ? ` (first of ${chip.count} schedules)` : ""}. Runs only while the app is open.`}>
                  <Clock className="size-3 shrink-0" />
                  <span className="schedule-text">
                    {chip.label} ·{" "}
                    {chip.env && chip.env.color && chip.env.color !== "none" && <span className="env-dot" style={{ background: ENV_COLOR_VARS[chip.env.color] }} aria-hidden />}
                    {chip.environment}
                    {chip.next ? ` · ${chip.next}` : ""}
                  </span>
                  <Switch
                    checked={chip.enabled}
                    aria-label={`Schedule ${chip.label}`}
                    onCheckedChange={(checked) => flow.nodes.forEach((n) => n.type === "schedule" && n.id === chip.nodeId && updateNode({ ...n, enabled: checked }))}
                    className="h-4 w-7 [&_[data-slot=switch-thumb]]:size-3 [&_[data-slot=switch-thumb]]:data-[state=checked]:translate-x-3"
                  />
                </div>
              )}
              {flowRunning && live && <RunningLine flow={flow} run={live} />}
              <div className="flow-head-actions flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  data-history
                  onClick={() => step("undo")}
                  disabled={!flowStack || !canUndo(flowStack) || (flowRunning && activeView === "steps")}
                  aria-label="Undo"
                  title={`Undo (${MOD_KEY}+Z)`}
                >
                  <Undo2 className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  data-history
                  onClick={() => step("redo")}
                  disabled={!flowStack || !canRedo(flowStack) || (flowRunning && activeView === "steps")}
                  aria-label="Redo"
                  title={`Redo (${MOD_KEY}+Shift+Z)`}
                >
                  <Redo2 className="size-3.5" />
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="Flow actions">
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => void exportFlows([flow]).then((text) => text && setNotice(text))}
                      title="Save this flow, with the suites and saved requests it runs, to a file"
                    >
                      <Download className="size-3.5" />
                      Export
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={onDuplicate}>
                      <Copy className="size-3.5" />
                      Duplicate
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={onDelete}
                      disabled={flowRunning}
                      title={flowRunning ? "Stop the run first" : "Its saved runs are kept"}
                    >
                      <Trash2 className="size-3.5" />
                      Delete flow
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <Tabs
                  variant="segmented"
                  size="md"
                  value={activeView}
                  onValueChange={(value) => {
                    if (value === "steps" || value === "map") switchView(value);
                  }}
                  className="flow-mode-switch shrink-0 gap-0"
                >
                  <TabsList aria-label="Flow view">
                    {(["steps", "map"] as const).map((m) => (
                      <TabsTrigger
                        key={m}
                        ref={(el) => { modeRadioRefs.current[m] = el; }}
                        value={m}
                      >
                        {m === "steps" ? "Steps" : "Map"}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
                {/* Run and Stop are one button element, so focus stays on it after a confirmation. */}
                {flowRunning ? (
                  <Button ref={runButton} variant="destructive" size="sm" className="send cancel shrink-0 gap-1.5" onClick={() => current && stop(current.id)}>
                    <Square className="size-3 fill-current" /> Stop
                  </Button>
                ) : (
                  <Button
                    ref={runButton}
                    variant={guard ? "guarded" : "primary"}
                    size="sm"
                    className={cn("send shrink-0 gap-1.5", guard && "guarded")}
                    style={guardStyle(guard) as React.CSSProperties | undefined}
                    onClick={() => runByHand(flow, "Run flow", runEntry?.id)}
                    disabled={hasErrors(problems)}
                    title={hasErrors(problems) ? "Fix the problems listed on the right first" : hasStart ? "Run the flow from its Start step" : "Run the flow from its Schedule step now"}
                  >
                    <Play className="size-3 fill-current" /> {guard ? guard.run : "Run"}{warningCount > 0 && ` · ${warningCount} warning${warningCount === 1 ? "" : "s"}`}
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      <div className="flow-body">
        <main className="flow-main">
          {activeView === "steps" && stepsModel ? (
          <StepsView
            flowId={flowId}
            flow={flow}
            model={stepsModel}
            items={items}
            envVars={environmentVars(flowEnv ?? undefined)}
            environmentId={appEnv?.id ?? null}
            environmentIds={environments.map((e) => e.id)}
            shownRun={shownRun}
            problems={problems}
            selectedId={selectedId}
            locked={flowRunning}
            readOnly={readOnly}
            stepsDraft={stepsDraft}
            onSelect={selectStep}
            onCommitFlow={editFlow}
            onUndo={() => step("undo")}
            onRun={() => runByHand(flow, "Run flow", runEntry?.id)}
            canRun={!hasErrors(problems)}
            onNotice={setNotice}
            onOpenSettings={(nodeId) => flowViews.set(flowId, { selectedId: nodeId, settingsOpen: true })}
            onSwitchToMap={() => switchView("map")}
            focusNodeId={focusNodeId}
            onFocused={clearFocusNode}
          />
        ) : (
          <FlowCanvas
            flow={flow}
            items={items}
            problems={problems}
            runState={runState}
            animatedEdges={animatedEdges}
            readOnly={readOnly}
            onChange={editFlow}
            onSelect={selectStep}
            selectedId={selectedId}
            focusNodeId={focusNodeId}
            onFocused={clearFocusNode}
            deselectNonce={deselectNonce}
            environmentId={appEnv?.id ?? null}
          />
        )}
        </main>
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
        {selected && activeView === "steps" && !settingsOpen ? (
          <StepDetailPanel
            flowId={flowId}
            flow={flow}
            node={selected}
            stepNumber={stepNumbers.get(selected.id)}
            items={items}
            env={flowEnv}
            shownRun={shownRun}
            liveSteps={live?.runId && live.runId === shownRun?.runId ? live.steps : undefined}
            numbers={stepNumbers}
            problems={problems}
            singleResult={singleResults[selected.id]}
            sendError={singleErrors[selected.id]}
            flowRunning={flowRunning}
            readOnly={readOnly}
            askConfirm={confirmRun.askFor}
            onOpenSettings={() => set({ settingsOpen: true })}
            onClose={closeSettings}
          />
        ) : (
          <>
            {selected && !readOnly ? (
              <NodeSettings
                node={selected}
                flow={flow}
                envVars={environmentVars((activeView === "steps" ? flowEnv : appEnv) ?? undefined)}
                items={items}
                problems={problems}
                scheduleState={selected.type === "schedule" ? schedules[selected.id] : undefined}
                environments={environments}
                appEnvironmentId={envId}
                lastCall={selected.type === "run-request" ? lastCallOf(shownRun, selected.id) : undefined}
                onChange={updateNode}
                onDelete={() => deleteNode(selected.id)}
                onClose={activeView === "steps" ? () => set({ settingsOpen: false }) : closeSettings}
                onOpenSuite={onOpenSuite}
                onOpenRequest={onOpenRequest}
                locked={flowRunning}
              />
            ) : null}
            {/* Settings overlay the run panel in the same reserved column. */}
            <FlowRunPanel
              problems={problems}
              run={shownRun}
              currentEnvironment={appEnv}
              inList={activeView === "steps"}
              labelFor={labelFor}
              onFocusNode={focusStep}
              onOpenReport={shownRun?.runId ? () => openReport(shownRun.runId!) : undefined}
              onRerunFailed={flow && !readOnly ? (loopId, rows) => rerunFailed(flow.id, loopId, rows) : undefined}
              earlier={<EarlierRuns kind="flow" itemId={flowId} hidden={runDelete.hidden} onOpen={openReport} />}
              inert={Boolean(selected && !readOnly)}
            />
          </>
        )}
      </div>
      {confirmRun.dialog}
    </div>
  );
}
