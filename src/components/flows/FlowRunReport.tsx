import { AlertCircle, ArrowLeft, MoreHorizontal, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { triggerText } from "../../lib/flows/scheduleChip";
import { Mark } from "../shell/Icons";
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
          <Button variant="secondary" size="sm" onClick={onOpenChild}>
            Open full report
          </Button>
        </div>
      )}
      <h4 className="section-title">
        Variables after this step{" "}
        <span className="muted">{changed === 0 ? "· none changed" : `· ${changed} changed`}</span>
      </h4>
      {rows.length === 0 ? (
        <p className="muted small">No variables yet.</p>
      ) : (
        <div className="overflow-hidden rounded-md border border-border">
          <Table className="kv readonly small flow-var-table text-xs">
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.name} className={r.change ? `var-${r.change}` : undefined}>
                  <TableCell className="px-2.5 py-1.5 font-mono">{r.name}</TableCell>
                  <TableCell className="px-2.5 py-1.5 font-mono">{r.change === "removed" ? <s>{mask(r.value)}</s> : mask(r.value)}</TableCell>
                  <TableCell className="var-change px-2.5 py-1.5">{r.change ? <Badge variant="outline" className="px-1.5 py-0 text-[10px]">{r.change}</Badge> : ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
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
        <Button variant="link" size="sm" className="link-btn h-auto gap-1.5 p-0" onClick={onBack}>
          <ArrowLeft className="size-3.5" /> {backLabel}
        </Button>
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
          <Button variant="link" size="sm" className="link-btn h-auto gap-1.5 p-0" onClick={onBack}>
            <ArrowLeft className="size-3.5" /> {backLabel}
          </Button>
          <h2>{run.flowName}</h2>
          <p className="muted small">
            {formatDateTime(run.startedAt)} · {triggerText(run) ?? "Run button"} · <RunEnvironmentLabel run={run.environmentName === undefined ? { environmentName: "" } : run} current={currentEnvironment} />
          </p>
        </div>
        <div className="explorer-actions flex flex-wrap items-center gap-1.5">
          <Button variant="secondary" size="sm" onClick={() => onShowCanvas(run)}>
            Show in the flow
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void exportReport("html")}>
            Export HTML report
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void exportReport("csv")}>
            Export CSV report
          </Button>
          {captureLoops(run).length > 0 && (
            <Button variant="secondary" size="sm" onClick={() => void exportReport("captures")} title="One line per loop row with the captured values and a status for each">
              Export captured values CSV
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Run actions">
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem variant="destructive" onSelect={() => onDelete(run)} title="Exported reports are not affected">
                <Trash2 className="size-3.5" />
                Delete run
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {notice && <p className="small notice" role="status">{notice}</p>}
      {message && <p className="small save-message">{message}</p>}

      <div className="stat-cards">
        <Card className="stat gap-0.5 rounded-md border-border bg-card px-3 py-2 shadow-none">
          <b className={run.end === "passed" ? "status ok" : run.end === "passed-handled" ? "status warn" : run.end === "failed" ? "status bad" : ""}>{flowEndLabel(run)}</b>
          <span>result</span>
        </Card>
        <Card className="stat gap-0.5 rounded-md border-border bg-card px-3 py-2 shadow-none">
          <b>{run.steps}</b>
          <span>steps ran</span>
        </Card>
        <Card className="stat gap-0.5 rounded-md border-border bg-card px-3 py-2 shadow-none">
          <b className="status ok">{run.passedSteps}</b>
          <span>run steps passed</span>
        </Card>
        <Card className="stat gap-0.5 rounded-md border-border bg-card px-3 py-2 shadow-none">
          <b className={run.failedSteps ? "status bad" : ""}>{run.failedSteps}</b>
          <span>run steps failed</span>
        </Card>
        <Card className="stat gap-0.5 rounded-md border-border bg-card px-3 py-2 shadow-none">
          <b className="tabular-nums">{formatDuration(flowRunWallMs(run))}</b>
          <span>total time</span>
        </Card>
      </div>
      {run.endReason && run.end !== "passed" && run.end !== "passed-handled" && (
        <Alert variant="destructive" className="flow-problem error py-2 text-xs">
          <AlertCircle className="size-3.5" />
          <AlertDescription>{run.endReason}</AlertDescription>
        </Alert>
      )}

      <div className="explorer-meta small">
        <Button variant="link" size="xs" className="link-btn h-auto p-0" onClick={() => setShowLog((v) => !v)}>
          {showLog ? "Hide run log" : `Show run log (${run.log.length})`}
        </Button>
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
        <Tabs variant="segmented" size="sm" value={view} onValueChange={(v) => setView(v as "steps" | "rows")} className="flow-view-switch gap-0">
          <TabsList aria-label="Report view">
            <TabsTrigger value="steps">Steps</TabsTrigger>
            <TabsTrigger value="rows">Rows</TabsTrigger>
          </TabsList>
        </Tabs>
      )}
      {hasRows && view === "rows" ? (
        <FlowRowsView steps={steps} selectedStep={selected} onOpenChild={setChild} onRerunFailed={onRerunFailed ? (loopId, rows) => onRerunFailed(run.flowId, loopId, rows) : undefined} rerunOff={rerunOff?.(run.flowId)} />
      ) : (
      <div className="explorer-body">
        <div className="results-list">
          <RadioGroup
            value={onlyFailed ? "failed" : "all"}
            onValueChange={(v) => setOnlyFailed(v === "failed")}
            className="results-toolbar flex items-center gap-4"
          >
            <Label className="radio flex cursor-pointer items-center gap-1.5 text-xs font-normal text-foreground">
              <RadioGroupItem value="all" id="flow-report-all" />
              All ({steps.length})
            </Label>
            <Label className="radio flex cursor-pointer items-center gap-1.5 text-xs font-normal text-foreground">
              <RadioGroupItem value="failed" id="flow-report-failed" />
              Failed ({steps.filter((s) => s.status === "failed").length})
            </Label>
          </RadioGroup>
          <div className="results-scroll">
            <Table className={cn("results flow-report-steps text-xs", !hasWhere && "no-where")}>
              <TableHeader>
                <TableRow>
                  <TableHead className="col-n h-7 px-2.5">#</TableHead>
                  <TableHead className="col-step h-7 px-2.5">Step</TableHead>
                  {hasWhere && <TableHead className="col-where h-7 px-2.5">Where</TableHead>}
                  <TableHead className="col-result h-7 px-2.5">Result</TableHead>
                  <TableHead className="col-time h-7 px-2.5">Time</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((s) => (
                  <TableRow
                    key={s.index}
                    data-state={selected === s.index ? "selected" : undefined}
                    className={cn("cursor-pointer", selected === s.index && "selected")}
                    onClick={() => setSelected(s.index)}
                  >
                    <TableCell className="muted px-2.5 py-1.5 tabular-nums">{s.index + 1}</TableCell>
                    <TableCell className="col-step px-2.5 py-1.5">
                      <span className={`flow-step-mark st-${s.status}`}><Mark glyph={MARK[s.status]} /></span> {s.label}
                      <span className="muted small"> · {NODE_TYPE_LABELS[s.nodeType]}</span>
                    </TableCell>
                    {hasWhere && <TableCell className="muted small px-2.5 py-1.5">{stepWhere(s)}</TableCell>}
                    <TableCell className={cn("px-2.5 py-1.5", s.status === "failed" ? "status bad" : s.status === "passed" ? "status ok" : "muted")}>{stepResultLabel(s)}</TableCell>
                    <TableCell className="muted px-2.5 py-1.5 tabular-nums">{formatMs(s.durationMs)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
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
