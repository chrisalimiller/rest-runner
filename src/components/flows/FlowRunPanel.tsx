import { AlertCircle, AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import type { FlowView } from "../../lib/runs/jobs/flow";
import { currentMasker } from "../../lib/secrets";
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

function StepRow({ step, onFocus }: { step: FlowStep; onFocus: () => void }) {
  const [open, setOpen] = useState(false);
  const mask = currentMasker();
  const changes = varChanges(step.varsBefore, step.varsAfter).map(mask);
  const mark = step.status === "passed" || step.status === "done" ? "✓" : step.status === "failed" ? "✕" : "■";
  const child = step.child;
  return (
    <li className={`flow-step st-${step.status}`}>
      <Button
        variant="ghost"
        size="sm"
        className="flow-step-head h-auto w-full justify-start font-normal text-foreground"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className={`flow-step-mark st-${step.status}`}><Mark glyph={mark} /></span>
        <span className="flow-step-name">{step.label}</span>
        {(step.branch || step.row !== undefined) && (
          <span className="flow-step-where" title={[step.branch && `Branch ${step.branch}`, step.row !== undefined && `CSV row ${step.row + 1}`].filter(Boolean).join(", ")}>
            {step.branch ? `⑂${step.branch}` : ""}
            {step.branch && step.row !== undefined ? " " : ""}
            {step.row !== undefined ? `row ${step.row + 1}` : ""}
          </span>
        )}
        {step.output && step.output !== "next" && <span className={`flow-step-out shrink-0 out-${step.output}`}>{step.output}</span>}
        <span className="muted mono small shrink-0">{formatMs(step.durationMs)}</span>
      </Button>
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
          <Button variant="link" size="xs" className="link-btn h-auto p-0" onClick={onFocus}>
            Show in the flow
          </Button>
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
        <section className="flow-problems flex flex-col gap-1.5">
          <span className="section-title">{errors.length ? "Fix before running" : "Check"}</span>
          {[...errors, ...warnings].map((p, i) => (
            <Button
              key={i}
              type="button"
              variant="ghost"
              size="sm"
              className={cn(
                "flow-problem flex h-auto w-full cursor-pointer items-start justify-start gap-2 whitespace-normal rounded-md border px-2.5 py-2 text-left text-xs font-normal transition-colors disabled:cursor-default disabled:opacity-100",
                p.level === "error"
                  ? "error border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive"
                  : "warning border-warning/35 bg-warning-subtle text-warning hover:bg-warning/15 hover:text-warning",
              )}
              onClick={() => p.nodeId && onFocusNode(p.nodeId)}
              disabled={!p.nodeId}
            >
              {p.level === "error" ? <AlertCircle className="mt-0.5 size-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />}
              <span>{p.message}</span>
            </Button>
          ))}
        </section>
      )}

      {!run && <p className="muted small">{inList ? "Press Run to start the flow. Each step's result shows here and in the list." : "Press Run to start the flow at its Start node. Each step's result shows here and on the Map."}</p>}
      {earlier && <div className="flow-earlier">{earlier}</div>}

      {run?.error && (
        <Alert variant="destructive" className="flow-problem error py-2 text-xs">
          <AlertCircle className="size-3.5" />
          <AlertDescription>{run.error}</AlertDescription>
        </Alert>
      )}

      {run && !run.error && (
        <section className="flow-run">
          <div className="flow-panel-head">
            <span className="section-title" title={formatDateTime(run.startedAt)}>{run.running ? "Running" : `Last run · ${whenLabel(new Date(run.startedAt).toISOString())}`}</span>
            <RunEnvironmentLabel run={run} current={currentEnvironment} />
            <Badge variant="outline" className="shrink-0 font-mono text-[10px] tabular-nums">{elapsed((run.finishedAt ?? now) - run.startedAt)}</Badge>
          </div>
          {run.end && (
            <div className={`flow-run-end end-${run.end}`}>
              <strong>{flowEndLabel(run)}</strong>
              <span className="small">
                {run.passedSteps ?? 0} run step{run.passedSteps === 1 ? "" : "s"} passed, {run.failedSteps ?? 0} failed
              </span>
              {run.endReason && run.end !== "passed" && run.end !== "passed-handled" && <span className="small">{run.endReason}</span>}
              {onOpenReport && (
                <Button variant="link" size="xs" className="link-btn h-auto p-0" onClick={onOpenReport}>
                  Open report
                </Button>
              )}
            </div>
          )}
          {run.running && run.runningNodeIds.length > 0 && (
            <p className="small">
              <span className="pulse-dot" aria-hidden /> {[...new Set(run.runningNodeIds)].map(labelFor).join(", ")}
            </p>
          )}
          {run.saveError && (
            <Alert variant="warning" className="py-2 text-xs">
              <AlertTriangle className="size-3.5" />
              <AlertDescription>Could not save this run: {run.saveError}</AlertDescription>
            </Alert>
          )}
          {loopSteps(run.steps).length > 0 && (
            <Tabs variant="segmented" size="sm" value={view} onValueChange={(v) => setView(v as "steps" | "rows")} className="flow-view-switch gap-0">
              <TabsList aria-label="Run view">
                <TabsTrigger value="steps">Steps</TabsTrigger>
                <TabsTrigger value="rows">Rows</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {view === "rows" && loopSteps(run.steps).length > 0 ? (
            <FlowRowsView steps={run.steps} onRerunFailed={onRerunFailed} rerunOff={run.running ? "Wait for this run to finish." : undefined} />
          ) : (
            <ol className="flow-steps">
              {[...run.steps].sort((a, b) => a.index - b.index).map((s) => (
                <StepRow key={s.index} step={s} onFocus={() => onFocusNode(s.nodeId)} />
              ))}
            </ol>
          )}
        </section>
      )}
    </aside>
  );
}
