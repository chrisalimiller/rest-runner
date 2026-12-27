import { exportFlows } from "../../lib/library/exports";
import { flowViews, showFlow, findFlow } from "../../lib/flows/flowView";
import { useItemState } from "../useItemState";
import { FlowPane } from "./FlowPane";
import { FLOW_CANVAS_MIN, FLOW_PALETTE_WIDTH, FLOW_PANEL_MIN } from "../../lib/columnWidth";
import { useSchedules } from "../../lib/flows/scheduler";
import { onRunSaved } from "../../lib/runs/registry";
import { useRuns } from "../useRuns";
import { switcherId, switcherItems, switcherTarget } from "../../lib/flows/switcher";
import { scheduleEnvironment, scheduleEnvironmentText } from "../../lib/flows/scheduleEnv";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { preventRepeatedButtonActivation } from "../shell/ConfirmProductionDialog";
import { requireStoredWrites } from "../../lib/pendingWrites";
import { setActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { useEnvironments } from "../useEnvironments";
import { SectionVariablesPanel } from "../variables/SectionVariablesPanel";
import { flowPlaceholders } from "../../lib/usedVariables";

import { describeImport, importFlowsFile, type FlowsImport } from "../../lib/flows/flowFile";
import { deleteFlowRun, getFlowRun, listFlowRuns } from "../../lib/flows/flowRunStore";
import { newFlow } from "../../lib/flows/flows";
import { readFlowItems } from "../../lib/flows/items";
import { libraryStore, maskAnswers, updateList, useLibrary } from "../../lib/library/libraryStore";
import { nextDueAfter } from "../../lib/flows/schedule";
import type { Flow, FlowRunSummary } from "../../lib/flows/types";
import { isString, load, save } from "../../lib/storage";
import type { ShellCommand, ShellProps } from "../../Root";
import { useToast } from "../shell/Toast";
import { TopBar } from "../shell/TopBar";
import { useDeferredDelete } from "../shell/useDeferredDelete";
import { TitleSwitcher } from "../shell/TitleSwitcher";
import { useCollapsed } from "../shell/useCollapsed";
import { ImportButton } from "../shell/ImportButton";
import { FlowsSidebar, type ScheduleInfo } from "./FlowsSidebar";
import { NAV_MAIN_MIN, navHandleProps, useNavWidth } from "../useNavWidth";
import { useViewportWidth } from "../useViewportWidth";
import "./flows.css";
import "../panelsSidebarMotion.css";
import { formatTime, formatWeekday } from "../../lib/format";

const OPEN_FLOW_KEY = "rest-runner.flow-open";

const setFlows = (change: (flows: Flow[]) => Flow[]) => updateList("flows", change);
interface Props {
  /** True when Flows is on screen. */
  active: boolean;
  shell: ShellProps;
  command: ShellCommand | null;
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
  const flowRuns = useRuns("flow");
  const [runs, setRuns] = useState<FlowRunSummary[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const schedules = useSchedules();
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

  const flow = flows.find((f) => f.id === openFlowId) ?? null;
  const view = useItemState(flowViews, openFlowId ?? "");
  const { reportId, viewed } = view;
  const shownFlow = viewed ? viewed.flow : flow;
  const usedNames = useMemo(() => (shownFlow ? flowPlaceholders(shownFlow, items) : []), [shownFlow, items]);

  const openFlow = (id: string, nodeId?: string) => {
    showFlow(id, nodeId);
    setOpenFlowId(id);
  };

  const createFlow = () => {
    const f = newFlow();
    setFlows((list) => [...list, f]);
    openFlow(f.id);
  };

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

  const openRunReport = (id: string) => {
    const show = (flowId: string) => {
      flowViews.set(flowId, { viewed: null, selectedId: null, reportId: id });
      setOpenFlowId(flowId);
    };
    const listed = runs.find((r) => r.id === id);
    if (listed) show(listed.flowId);
    else void getFlowRun(id).then((r) => (r ? show(r.flowId) : setNotice("That run is no longer saved.")));
  };

  const exportAll = () => void exportFlows(flows).then((text) => text && setNotice(text));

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
      openFlow(target.id, target.nodes.find((n) => n.id === command.nodeId)?.id);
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
  const reserved = shownFlow && !reportId ? FLOW_CANVAS_MIN + (viewed ? 0 : FLOW_PALETTE_WIDTH) + FLOW_PANEL_MIN - NAV_MAIN_MIN : 0;
  const nav = useNavWidth("rest-runner.flows-nav-width", layoutRef, 240, reserved);
  const viewportWidth = useViewportWidth();
  const shownRuns = runs.filter((r) => !runDelete.hidden.has(r.id));
  const small = viewportWidth <= 1000;
  const openRunId = reportId ?? viewed?.id;
  const showSwitcher = small || (!!shownFlow && !reportId);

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
              title={reportId ? (shownRuns.find((r) => r.id === reportId)?.flowName ?? "Flow run") : (shownFlow?.name ?? "Pick a flow")}
              items={switcherItems(flows, small ? shownRuns : [])}
              activeId={small && openRunId ? switcherId({ kind: "run", id: openRunId }) : openFlowId && switcherId({ kind: "flow", id: openFlowId })}
              onOpen={(value) => {
                const { kind, id } = switcherTarget(value);
                if (kind === "run") openRunReport(id);
                else openFlow(id);
              }}
              onNew={createFlow}
              onImport={(f) => void importFlows(f)}
              onExport={flows.length > 0 ? exportAll : undefined}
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
        className={`flows-layout ${navCollapsed ? "nav-collapsed" : ""}`}
        style={{ "--nav-w": navCollapsed ? undefined : `${nav.width}px` } as React.CSSProperties}
      >
        {!navCollapsed && <div className="nav-resize" {...navHandleProps(nav)} />}
        <FlowsSidebar
          collapsed={navCollapsed}
          onToggleCollapsed={() => toggleNav()}
          flows={flows}
          activeFlowId={openFlowId}
          onOpenFlow={openFlow}
          onNewFlow={createFlow}
          onExport={exportAll}
          onImport={(f) => void importFlows(f)}
          runs={shownRuns}
          activeRunId={reportId ?? viewed?.id ?? null}
          onOpenRun={openRunReport}
          runningFlowIds={runningIds}
          scheduleInfo={scheduleInfo}
        />
        {openFlowId && (flow || reportId || viewed) ? (
          <FlowPane
            key={openFlowId}
            flowId={openFlowId}
            active={active}
            environments={environments}
            prepareRunEnvironments={prepareRunEnvironments}
            onOpenSuite={shell.onOpenSuite}
            onOpenRequest={shell.onOpenRequest}
            onOpenFlow={openFlow}
            onGone={() => setOpenFlowId(null)}
          />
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
    </div>
  );
}
