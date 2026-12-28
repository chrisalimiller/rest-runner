import { triggerText } from "../../lib/flows/scheduleChip";
import { OverflowMenu } from "../shell/OverflowMenu";
import { TrashIcon, Mark, ArrowLeftIcon } from "../shell/Icons";
import { currentMasker, storedSecrets } from "../../lib/secrets";
import { useEffect, useMemo, useState } from "react";
import { formatMs } from "../../lib/earlierSends";
import { getFlowRun } from "../../lib/flows/flowRunStore";
import { captureLoops, flowEndLabel, flowReportFileName, flowRunWallMs, orderedSteps, singleCall, stepResultLabel, stepWhere, toFlowCaptureCsv, toFlowCsvReport, toFlowHtmlReport, variableRows } from "../../lib/flows/flowReport";
import { NODE_TYPE_LABELS, shownSteps } from "../../lib/flows/flows";
import type { FlowRun, FlowStep } from "../../lib/flows/types";
import { saveTextFile } from "../../lib/saveFile";
import { CaseResultView } from "../testing/CaseResultView";
import { FlowRowsView } from "./FlowRowsView";
import { loopSteps } from "../../lib/flows/rowsView";
import { TestRunExplorer } from "../testing/TestRunExplorer";
import type { Environment } from "../../lib/environments";
import { RunEnvironmentLabel } from "../RunEnvironmentLabel";
import { formatDateTime, formatTime } from "../../lib/format";
import { shortNote } from "../../lib/flows/values";

interface Props {
  currentEnvironment: Environment | undefined;
  runId: string;
  notice?: string | null;
  backLabel?: string;
  onBack: () => void;
  onDelete: (run: FlowRun) => void;
  /** Show the flow as it was for this run, read-only, with each step's result. */
  onShowCanvas: (run: FlowRun) => void;
  /** Re-runs that flow from Start with the Loop limited to its failed rows. */
  onRerunFailed?: (flowId: string, loopNodeId: string, rows: number[]) => void;
  /** Why re-running is off for a flow (for example, it is running now). */
  rerunOff?: (flowId: string) => string | undefined;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
}

const MARK: Record<FlowStep["status"], string> = { passed: "✓", done: "✓", failed: "✕", cancelled: "■" };

function StepDetail({ step, onOpenChild }: { step: FlowStep; onOpenChild: () => void }) {
  const rows = variableRows(step.varsBefore, step.varsAfter);
  const mask = currentMasker();
  const changed = rows.filter((r) => r.change !== null).length;
  const child = step.child;
  const call = singleCall(step);
  const notSent = !!child && child.results.length === 0;
  return (
    <div className="flow-report-detail">
      <h3>{step.label}</h3>
      <p className="muted small">
        {NODE_TYPE_LABELS[step.nodeType]}
        {stepWhere(step) ? ` · ${stepWhere(step)}` : ""} · started {formatTime(step.startedAt, { seconds: true })} · {formatDuration(step.durationMs)}
        {step.status === "failed" && step.nextNodeId === null && step.nodeType === "loop"
          ? " · stopped: a row failed"
          : step.output
            ? ` · left by "${step.output}"`
            : ""}
      </p>
      {step.notes.length > 0 && (
        <ul className="flow-report-notes small">
          {step.notes.map((n, i) => (
            <li key={i}>{shortNote(mask(n))}</li>
          ))}
        </ul>
      )}
      {step.attempts && step.attempts.length > 1 && (
        <>
          <h4 className="section-title">Tries</h4>
          <ol className="flow-attempts small">
            {step.attempts.map((a, i) => (
              <li key={i} className={a.passed ? "tone-ok" : "tone-bad"}>
                {a.passed ? "passed" : "failed"} · {formatMs(a.durationMs)}
                {a.reason ? ` · ${mask(a.reason)}` : ""}
              </li>
            ))}
          </ol>
        </>
      )}
      {call && (
        <div className="flow-report-call">
          <CaseResultView key={step.index} result={call} title={call.caseName} initialTab={call.passed ? "response" : "checks"} />
        </div>
      )}
      {notSent && <p className="muted small">The request was not sent.</p>}
      {child && !call && !notSent && (
        <div className="flow-report-child">
          <span>
            <strong>{child.suiteName}</strong>: {child.passed} of {child.completed} case run{child.completed === 1 ? "" : "s"} passed · {child.checksPassed} of{" "}
            {child.checksPassed + child.checksFailed} checks
          </span>
          <button className="secondary" onClick={onOpenChild}>
            Open full report
          </button>
        </div>
      )}
      <h4 className="section-title">
        Variables after this step{" "}
        <span className="muted">{changed === 0 ? "· none changed" : `· ${changed} changed`}</span>
      </h4>
      {rows.length === 0 ? (
        <p className="muted small">No variables yet.</p>
      ) : (
        <table className="kv readonly small flow-var-table">
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} className={r.change ? `var-${r.change}` : undefined}>
                <td>{r.name}</td>
                <td>{r.change === "removed" ? <s>{mask(r.value)}</s> : mask(r.value)}</td>
                <td className="var-change">{r.change ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** A saved flow run: summary, run log, every step, and each Run step's full test report. */
export function FlowRunReport({ runId, currentEnvironment, notice, backLabel = "Back to flow", onBack, onDelete, onShowCanvas, onRerunFailed, rerunOff }: Props) {
  const [run, setRun] = useState<FlowRun | null | undefined>(undefined);
  const [selected, setSelected] = useState<number | null>(null);
  const [child, setChild] = useState<number | null>(null);
  const [onlyFailed, setOnlyFailed] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [view, setView] = useState<"steps" | "rows">("steps");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setRun(undefined);
    setChild(null);
    setMessage(null);
    getFlowRun(runId)
      .then((r) => {
        if (!live) return;
        setRun(r ?? null);
        const steps = r ? orderedSteps(r) : [];
        const firstFail = steps.find((s) => s.status === "failed");
        setSelected(firstFail?.index ?? steps[0]?.index ?? null);
      })
      .catch(() => live && setRun(null));
    return () => {
      live = false;
    };
  }, [runId]);

  const steps = useMemo(() => (run ? shownSteps(orderedSteps(run), run.flow.nodes) : []), [run]);
  const shown = onlyFailed ? steps.filter((s) => s.status === "failed") : steps;
  // From all steps, so filtering does not move the columns.
  const hasWhere = steps.some((s) => stepWhere(s) !== "");

  if (run === undefined) return <section className="explorer muted">Loading flow run…</section>;
  if (run === null)
    return (
      <section className="explorer">
        <button className="link-btn" onClick={onBack}>
          <ArrowLeftIcon label="←" /> {backLabel}
        </button>
        <p className="muted">This flow run could not be found. It may have been removed.</p>
      </section>
    );

  const childStep = child !== null ? steps.find((s) => s.index === child) : undefined;
  if (childStep?.child) {
    return <TestRunExplorer preloaded={childStep.child} currentEnvironment={currentEnvironment ?? null} backLabel="Back to the flow run" onBack={() => setChild(null)} />;
  }

  const hasRows = loopSteps(steps).length > 0;
  const picked = selected !== null ? steps.find((s) => s.index === selected) : undefined;
  const exportReport = async (kind: "html" | "csv" | "captures") => {
    setMessage(null);
    try {
      const secrets = storedSecrets();
      const content = kind === "html" ? toFlowHtmlReport(run, { secrets }) : kind === "captures" ? toFlowCaptureCsv(run, { secrets }) : toFlowCsvReport(run, { secrets });
      const result = await saveTextFile(kind === "captures" ? flowReportFileName(run, "csv").replace(/\.csv$/, " captured values.csv") : flowReportFileName(run, kind), content, kind === "html" ? "HTML report" : kind === "captures" ? "Captured values CSV" : "CSV report", kind === "html" ? "html" : "csv");
      if (result.saved) setMessage(result.path ? `Saved to ${result.path}` : "Report downloaded.");
    } catch (e) {
      setMessage(`Could not save the report: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <section className="explorer flow-report">
      <div className="explorer-head">
        <div>
          <button className="link-btn" onClick={onBack}>
            <ArrowLeftIcon label="←" /> {backLabel}
          </button>
          <h2>{run.flowName}</h2>
          <p className="muted small">
            {formatDateTime(run.startedAt)} · {triggerText(run) ?? "Run button"} · <RunEnvironmentLabel run={run.environmentName === undefined ? { environmentName: "" } : run} current={currentEnvironment} />
          </p>
        </div>
        <div className="explorer-actions">
          <button className="secondary" onClick={() => onShowCanvas(run)}>
            Show in the flow
          </button>
          <button className="secondary" onClick={() => void exportReport("html")}>
            Export HTML report
          </button>
          <button className="secondary" onClick={() => void exportReport("csv")}>
            Export CSV report
          </button>
          {captureLoops(run).length > 0 && (
            <button className="secondary" onClick={() => void exportReport("captures")} title="One line per loop row with the captured values and a status for each">
              Export captured values CSV
            </button>
          )}
          <OverflowMenu
            label="Run actions"
            items={[{ label: "Delete run", icon: <TrashIcon />, onSelect: () => onDelete(run), danger: true, title: "Exported reports are not affected" }]}
          />
        </div>
      </div>
      {notice && <p className="small notice" role="status">{notice}</p>}
      {message && <p className="small save-message">{message}</p>}

      <div className="stat-cards">
        <div className="stat">
          <b className={run.end === "passed" ? "status ok" : run.end === "passed-handled" ? "status warn" : run.end === "failed" ? "status bad" : ""}>{flowEndLabel(run)}</b>
          <span>result</span>
        </div>
        <div className="stat">
          <b>{run.steps}</b>
          <span>steps ran</span>
        </div>
        <div className="stat">
          <b className="status ok">{run.passedSteps}</b>
          <span>run steps passed</span>
        </div>
        <div className="stat">
          <b className={run.failedSteps ? "status bad" : ""}>{run.failedSteps}</b>
          <span>run steps failed</span>
        </div>
        <div className="stat">
          <b>{formatDuration(flowRunWallMs(run))}</b>
          <span>total time</span>
        </div>
      </div>
      {run.endReason && run.end !== "passed" && run.end !== "passed-handled" && <p className="small flow-problem error">{run.endReason}</p>}

      <div className="explorer-meta small">
        <button className="link-btn" onClick={() => setShowLog((v) => !v)}>
          {showLog ? "Hide run log" : `Show run log (${run.log.length})`}
        </button>
      </div>
      {showLog && (
        <ul className="run-log small">
          {run.log.map((l, i) => (
            <li key={i}>
              <time>{formatTime(l.at, { seconds: true })}</time> {l.message}
            </li>
          ))}
        </ul>
      )}

      {hasRows && (
        <div className="flow-view-switch" role="tablist" aria-label="Report view">
          <button role="tab" aria-selected={view === "steps"} className={view === "steps" ? "on" : ""} onClick={() => setView("steps")}>
            Steps
          </button>
          <button role="tab" aria-selected={view === "rows"} className={view === "rows" ? "on" : ""} onClick={() => setView("rows")}>
            Rows
          </button>
        </div>
      )}
      {hasRows && view === "rows" ? (
        <FlowRowsView steps={steps} selectedStep={selected} onOpenChild={setChild} onRerunFailed={onRerunFailed ? (loopId, rows) => onRerunFailed(run.flowId, loopId, rows) : undefined} rerunOff={rerunOff?.(run.flowId)} />
      ) : (
      <div className="explorer-body">
        <div className="results-list">
          <div className="results-toolbar">
            <label className="radio">
              <input type="radio" checked={!onlyFailed} onChange={() => setOnlyFailed(false)} />
              All ({steps.length})
            </label>
            <label className="radio">
              <input type="radio" checked={onlyFailed} onChange={() => setOnlyFailed(true)} />
              Failed ({steps.filter((s) => s.status === "failed").length})
            </label>
          </div>
          <div className="results-scroll">
            <table className={`results flow-report-steps ${hasWhere ? "" : "no-where"}`}>
              <thead>
                <tr>
                  <th className="col-n">#</th>
                  <th className="col-step">Step</th>
                  {hasWhere && <th className="col-where">Where</th>}
                  <th className="col-result">Result</th>
                  <th className="col-time">Time</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.index} className={selected === s.index ? "selected" : ""} onClick={() => setSelected(s.index)}>
                    <td className="muted">{s.index + 1}</td>
                    <td className="col-step">
                      <span className={`flow-step-mark st-${s.status}`}><Mark glyph={MARK[s.status]} /></span> {s.label}
                      <span className="muted small"> · {NODE_TYPE_LABELS[s.nodeType]}</span>
                    </td>
                    {hasWhere && <td className="muted small">{stepWhere(s)}</td>}
                    <td className={s.status === "failed" ? "status bad" : s.status === "passed" ? "status ok" : "muted"}>{stepResultLabel(s)}</td>
                    <td className="muted">{formatMs(s.durationMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length === 0 && <p className="muted small pad">No steps match.</p>}
          </div>
        </div>
        <div className="result-detail">
          {picked ? <StepDetail key={picked.index} step={picked} onOpenChild={() => setChild(picked.index)} /> : <p className="muted small">Select a step to see its details.</p>}
        </div>
      </div>
      )}
    </section>
  );
}
