import { useEffect, useMemo, useState } from "react";
import { getActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { environmentVars, guardFor, type Environment } from "../../lib/environments";
import { ensureScheduleFlow, scheduleEnvironmentId } from "../../lib/flows/suiteSchedule";
import { flowsUsingSuiteOrItsCases, usedByLabel } from "../../lib/flows/usedBy";
import { newId } from "../../lib/ids";
import { holdDeleted } from "../../lib/library/deleted";
import { libraryStore, updateList, useLibrary } from "../../lib/library/libraryStore";
import { reinsert, removeById } from "../../lib/listUndo";
import { UNSAVED_ENVIRONMENTS } from "../../lib/pendingWrites";
import { suiteJob } from "../../lib/runs/jobs/suite";
import { onRunSaved, stop } from "../../lib/runs/registry";
import { startRun } from "../../lib/runs/startRun";
import { editSuite, requestFinder, resolveSuite } from "../../lib/testing/caseRequest";
import { forgetTries, isTrying, suiteViews, tryCase, tryUpTo, type OpenReport } from "../../lib/testing/suiteView";
import type { TestRun } from "../../lib/testing/testRun";
import { deleteTestRun, lastTestRunOf } from "../../lib/testing/testRunStore";
import type { TestCase, TestSuite } from "../../lib/testing/types";
import { useProductionConfirm } from "../shell/ConfirmProductionDialog";
import { CloseIcon } from "../shell/Icons";
import { Modal } from "../shell/Modal";
import { useToast } from "../shell/Toast";
import { useDeferredDelete } from "../shell/useDeferredDelete";
import { useItemState, useNoticeTimer } from "../useItemState";
import { useRuns } from "../useRuns";
import { LastRunPanel } from "./LastRunPanel";
import { SuiteEditor } from "./SuiteEditor";
import { SuiteSettings } from "./SuiteSettings";

interface Props {
  suiteId: string;
  /** True while the suite is on screen. Leaving it drops a production question that was not answered. */
  active: boolean;
  environments: Environment[];
  prepareRunEnvironments: () => Environment[] | null;
  onOpenReport: (report: OpenReport) => void;
  onOpenRequest: (id: string) => void;
  onOpenFlow: (flowId: string, nodeId?: string) => void;
  /** Shows another suite, such as the copy, or this one again after Undo of its delete. */
  onOpenSuite: (id: string) => void;
  onDeleted: () => void;
}

/** The editor of one suite with its last run. It keeps no list of its own; what must outlive it is in suiteView.ts. */
export function SuitePane({ suiteId, active, environments, prepareRunEnvironments, onOpenReport, onOpenRequest, onOpenFlow, onOpenSuite, onDeleted }: Props) {
  const suites = useLibrary("suites");
  const collections = useLibrary("collections");
  const flows = useLibrary("flows", active);
  const findRequest = useMemo(() => requestFinder(collections), [collections]);
  const envId = useActiveEnvironmentId();
  const view = useItemState(suiteViews, suiteId);
  useNoticeTimer(suiteViews, suiteId);
  const setNotice = (notice: string | null) => suiteViews.set(suiteId, { notice });
  const [latestRun, setLatestRun] = useState<TestRun | null>(null);
  const suiteRuns = useRuns("suite");
  const going = suiteRuns.find((r) => r.running);
  const confirmRun = useProductionConfirm(active);
  const toast = useToast();

  useEffect(() => {
    if (!libraryStore.store("suites")) setNotice("Could not save suites: local storage is full. Try removing large CSV files from suites.");
  }, [suites]);

  const env = environments.find((e) => e.id === envId) ?? null;
  const envVars = useMemo(() => environmentVars(env), [env]);
  const savedSuite = suites.find((s) => s.id === suiteId) ?? null;
  const suite = useMemo(() => savedSuite && resolveSuite(savedSuite, findRequest), [savedSuite, findRequest]);

  const [saves, setSaves] = useState(0);
  const again = useMemo(() => () => setSaves((n) => n + 1), []);
  useEffect(() => onRunSaved(again), [again]);
  const { hidden } = useDeferredDelete(deleteTestRun, again);
  // Load the latest saved run of the open suite directly from `suite:<id>`, not the newest 500 of all suites.
  useEffect(() => {
    let live = true;
    lastTestRunOf(suiteId, hidden)
      .then((r) => live && setLatestRun(r ?? null))
      .catch(() => live && setLatestRun(null));
    return () => {
      live = false;
    };
  }, [suiteId, saves, hidden]);

  if (!suite || !savedSuite) return null;

  const updateSuite = (next: TestSuite) => updateList("suites", (list) => list.map((s) => (s.id === next.id ? editSuite(s, next, findRequest) : s)));

  /** The environment to run on, or null when it could not be saved first. */
  const runTarget = (): { env: Environment | null } | null => {
    const fresh = prepareRunEnvironments();
    if (!fresh) {
      setNotice(UNSAVED_ENVIRONMENTS);
      return null;
    }
    suiteViews.set(suiteId, ({ notice }) => ({ notice: notice === UNSAVED_ENVIRONMENTS ? null : notice }));
    const id = getActiveEnvironmentId();
    return { env: fresh.find((e) => e.id === id) ?? null };
  };

  const run = () => {
    const target = runTarget();
    if (!target) return;
    startRun(suiteJob(suite, target.env), {
      ask: confirmRun.askFor(target.env, "Run suite", suite.name),
      onStarted: () => forgetTries(suite),
      onBusy: () => setNotice("This suite is already running."),
    });
  };

  const tryByHand = (what: string, tc: TestCase, start: typeof tryCase) => {
    const caseIsRunning = () => {
      if (!isTrying()) return false;
      setNotice("Another case is already running.");
      return true;
    };
    if (caseIsRunning()) return;
    const target = runTarget();
    if (!target) return;
    confirmRun.startOrAsk(target.env, what, tc.name, () => {
      if (!caseIsRunning()) void start(suite, tc, target.env);
    });
  };

  const deleteSuite = () => {
    const taken = removeById(suites, suite.id);
    if (!taken) return;
    const held = holdDeleted(taken.item);
    updateList("suites", (list) => list.filter((s) => s.id !== suite.id));
    onDeleted();
    const uses = flowsUsingSuiteOrItsCases(flows, suite.id);
    toast.show({
      message: `Deleted the suite "${suite.name}"${uses.length ? `. ${usedByLabel(uses)}` : ""}`,
      onUndo: () => {
        held.putBack((list, back) => reinsert(list, back, taken.index));
        onOpenSuite(taken.item.id);
      },
      onExpire: held.end,
    });
  };

  const duplicateSuite = () => {
    const copy = { ...structuredClone(savedSuite), id: newId(), name: `${suite.name} copy` };
    updateList("suites", (list) => [...list, copy]);
    onOpenSuite(copy.id);
  };

  /** Suite ⋯ › Schedule…: open the suite's schedule flow, making a switched-off one first when there is none. */
  const scheduleSuite = () => {
    const made = ensureScheduleFlow(libraryStore.get().flows, suite, scheduleEnvironmentId());
    if (made.created) {
      if (!libraryStore.update((now) => ({ ...now, flows: [...now.flows, made.flow] }), { onlyIfStored: true }).stored) {
        setNotice("Could not save the schedule: local storage is full.");
        return;
      }
      toast.show({ message: `Made the flow "${made.flow.name}". It is switched off until you turn it on.` });
    }
    onOpenFlow(made.flow.id, made.scheduleNodeId);
  };

  const live = suiteRuns.find((r) => r.view.suiteId === suite.id)?.view ?? null;
  const latest = latestRun?.suiteId === suite.id ? latestRun : null;

  return (
    <>
      <SuiteEditor
        suite={suite}
        saved={savedSuite}
        onChange={updateSuite}
        onOpenRequest={onOpenRequest}
        onSchedule={scheduleSuite}
        onDelete={deleteSuite}
        onDuplicate={duplicateSuite}
        openCaseId={view.openCaseId === undefined ? (suite.cases[0]?.id ?? null) : view.openCaseId}
        onOpenCase={(id) => suiteViews.set(suite.id, { openCaseId: id })}
        onOpenSettings={() => suiteViews.set(suite.id, { settingsOpen: true })}
        running={!!live?.running}
        live={live?.running ? { results: live.results, iterations: live.iterations, planned: live.planned } : null}
        anyRunning={!!going}
        onRun={run}
        onStop={() => going && stop(going.id)}
        onTryCase={(tc) => tryByHand("Try case", tc, tryCase)}
        onTryUpTo={(tc) => tryByHand("Try up to here", tc, tryUpTo)}
        tryingCaseId={view.trying?.caseId ?? null}
        tryingEnvironment={view.trying?.environment}
        tryResults={view.tryResults}
        latestRun={latest}
        envVars={envVars}
        envName={env?.name}
        currentEnvironment={env}
        guard={guardFor(env)}
        notice={view.notice}
        flows={flows}
        onOpenFlow={onOpenFlow}
      />
      <LastRunPanel live={live} currentEnvironment={env} run={latest} onOpenReport={(id, caseId, index, check) => onOpenReport({ id, caseId, index, check })} />
      {view.settingsOpen && (
        <Modal sheet label="Run settings and data" onClose={() => suiteViews.set(suite.id, { settingsOpen: false })}>
          <div className="modal-head">
            <h3>Run settings &amp; data</h3>
            <button className="icon-btn" onClick={() => suiteViews.set(suite.id, { settingsOpen: false })} aria-label="Close">
              <CloseIcon />
            </button>
          </div>
          <div className="sheet-body">
            <SuiteSettings suite={suite} onChange={updateSuite} envVarNames={Object.keys(envVars)} />
          </div>
        </Modal>
      )}
      {confirmRun.dialog}
    </>
  );
}
