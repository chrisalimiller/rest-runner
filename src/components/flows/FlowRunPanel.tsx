import type { FlowView } from "../../lib/runs/jobs/flow";
import { currentMasker } from "../../lib/secrets";
import { useEffect, useState } from "react";
import { Collapse } from "../Collapse";
import { formatMs, whenLabel } from "../../lib/earlierSends";
import type { FlowStep } from "../../lib/flows/types";
import type { FlowProblem } from "../../lib/flows/validate";
import { flowEndLabel, varChanges } from "../../lib/flows/flowReport";
import { loopSteps } from "../../lib/flows/rowsView";
import { FlowRowsView } from "./FlowRowsView";
import type { Environment } from "../../lib/environments";
import { RunEnvironmentLabel } from "../RunEnvironmentLabel";
import { Mark } from "../shell/Icons";
import { formatDateTime } from "../../lib/format";
import { shortNote } from "../../lib/flows/values";

/** The run in progress, or the finished run being shown, for the open flow. */
export type FlowRunView = FlowView;

interface Props {
  currentEnvironment: Environment | undefined;
  problems: FlowProblem[];
  run: FlowRunView | null;
  labelFor: (nodeId: string) => string;
  onFocusNode: (nodeId: string) => void;
  /** Opens the saved run's full report. Only given once the run is saved. */
  onOpenReport?: () => void;
  /** The button that lists the earlier runs of the flow. */
  earlier?: React.ReactNode;
  /** Re-runs the flow with one Loop limited to its failed rows. */
  onRerunFailed?: (loopNodeId: string, rows: number[]) => void;
  /** True while an overlay panel covers this panel, removing hidden controls from tab order. */
  inert?: boolean;
  /** The flow is shown as a list of steps, not on the canvas. */
  inList?: boolean;
}

function elapsed(ms: number): string {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
}

function StepRow({ step, inList, onFocus }: { step: FlowStep; inList: boolean; onFocus: () => void }) {
  const [open, setOpen] = useState(false);
  const mask = currentMasker();
  const changes = varChanges(step.varsBefore, step.varsAfter).map(mask);
  const mark = step.status === "passed" || step.status === "done" ? "✓" : step.status === "failed" ? "✕" : "■";
  const child = step.child;
  return (
    <li className={`flow-step st-${step.status}`}>
      <button className="flow-step-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className={`flow-step-mark st-${step.status}`}><Mark glyph={mark} /></span>
        <span className="flow-step-name">{step.label}</span>
        {(step.branch || step.row !== undefined) && (
          <span className="flow-step-where" title={[step.branch && `Branch ${step.branch}`, step.row !== undefined && `CSV row ${step.row + 1}`].filter(Boolean).join(", ")}>
            {step.branch ? `⑂${step.branch}` : ""}
            {step.branch && step.row !== undefined ? " " : ""}
            {step.row !== undefined ? `row ${step.row + 1}` : ""}
          </span>
        )}
        {step.output && step.output !== "next" && <span className={`flow-step-out out-${step.output}`}>{step.output}</span>}
        <span className="muted mono small">{formatMs(step.durationMs)}</span>
      </button>
      <Collapse open={open}>
        <div className="flow-step-body small">
          {step.notes.map((n, i) => (
            <p key={i}>{shortNote(mask(n))}</p>
          ))}
          {child && (
            <p className="muted">
              {child.passed} of {child.completed} case run{child.completed === 1 ? "" : "s"} passed · {child.checksPassed} of {child.checksPassed + child.checksFailed} checks
            </p>
          )}
          {step.attempts && step.attempts.length > 1 && (
            <ol className="flow-attempts">
              {step.attempts.map((a, i) => (
                <li key={i} className={a.passed ? "tone-ok" : "tone-bad"}>
                  Try {i + 1}: {a.passed ? "passed" : "failed"} · {formatMs(a.durationMs)}
                  {a.reason ? ` · ${mask(a.reason)}` : ""}
                </li>
              ))}
            </ol>
          )}
          {changes.length > 0 && (
            <div className="flow-var-changes mono">
              {changes.map((c) => (
                <div key={c}>{c}</div>
              ))}
            </div>
          )}
          <button className="link-btn" onClick={onFocus}>
            {inList ? "Show in the list" : "Show on canvas"}
          </button>
        </div>
      </Collapse>
    </li>
  );
}

/** The right-hand panel when no step is selected: what blocks a run, then live progress or the shown run. */
export function FlowRunPanel({ problems, run, currentEnvironment, labelFor, onFocusNode, onOpenReport, earlier, onRerunFailed, inert = false, inList = false }: Props) {
  const [now, setNow] = useState(Date.now());
  const [view, setView] = useState<"steps" | "rows">("steps");
  useEffect(() => {
    if (!run?.running) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [run?.running]);

  const errors = problems.filter((p) => p.level === "error");
  const warnings = problems.filter((p) => p.level === "warning");

  return (
    <aside className="flow-panel" aria-label="Flow run" inert={inert || undefined} aria-hidden={inert || undefined}>
      {(errors.length > 0 || warnings.length > 0) && (
        <section className="flow-problems">
          <span className="section-title">{errors.length ? "Fix before running" : "Check"}</span>
          {[...errors, ...warnings].map((p, i) => (
            <button key={i} className={`flow-problem ${p.level} small`} onClick={() => p.nodeId && onFocusNode(p.nodeId)} disabled={!p.nodeId}>
              {p.message}
            </button>
          ))}
        </section>
      )}

      {!run && <p className="muted small">{inList ? "Press Run to start the flow. Each step's result shows here and in the list." : "Press Run to start the flow at its Start node. Each step's result shows here and on the canvas."}</p>}
      {earlier && <div className="flow-earlier">{earlier}</div>}

      {run?.error && <p className="small flow-problem error">{run.error}</p>}

      {run && !run.error && (
        <section className="flow-run">
          <div className="flow-panel-head">
            <span className="section-title" title={formatDateTime(run.startedAt)}>{run.running ? "Running" : `Last run · ${whenLabel(new Date(run.startedAt).toISOString())}`}</span>
            <RunEnvironmentLabel run={run} current={currentEnvironment} />
            <span className="muted mono small">{elapsed((run.finishedAt ?? now) - run.startedAt)}</span>
          </div>
          {run.end && (
            <div className={`flow-run-end end-${run.end}`}>
              <strong>{flowEndLabel(run)}</strong>
              <span className="small">
                {run.passedSteps ?? 0} run step{run.passedSteps === 1 ? "" : "s"} passed, {run.failedSteps ?? 0} failed
              </span>
              {run.endReason && run.end !== "passed" && run.end !== "passed-handled" && <span className="small">{run.endReason}</span>}
              {onOpenReport && (
                <button className="link-btn small" onClick={onOpenReport}>
                  Open report
                </button>
              )}
            </div>
          )}
          {run.running && run.runningNodeIds.length > 0 && (
            <p className="small">
              <span className="pulse-dot" aria-hidden /> {[...new Set(run.runningNodeIds)].map(labelFor).join(", ")}
            </p>
          )}
          {run.saveError && <p className="small warning">Could not save this run: {run.saveError}</p>}
          {loopSteps(run.steps).length > 0 && (
            <div className="flow-view-switch" role="tablist" aria-label="Run view">
              <button role="tab" aria-selected={view === "steps"} className={view === "steps" ? "on" : ""} onClick={() => setView("steps")}>
                Steps
              </button>
              <button role="tab" aria-selected={view === "rows"} className={view === "rows" ? "on" : ""} onClick={() => setView("rows")}>
                Rows
              </button>
            </div>
          )}
          {view === "rows" && loopSteps(run.steps).length > 0 ? (
            <FlowRowsView steps={run.steps} onRerunFailed={onRerunFailed} rerunOff={run.running ? "Wait for this run to finish." : undefined} />
          ) : (
            <ol className="flow-steps">
              {[...run.steps].sort((a, b) => a.index - b.index).map((s) => (
                <StepRow key={s.index} step={s} inList={inList} onFocus={() => onFocusNode(s.nodeId)} />
              ))}
            </ol>
          )}
        </section>
      )}
    </aside>
  );
}
