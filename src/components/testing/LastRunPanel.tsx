import { useMemo, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { storedSecrets } from "../../lib/secrets";
import { formatMs, whenLabel } from "../../lib/earlierSends";
import { saveTextFile } from "../../lib/saveFile";
import { groupFailures, type FailureGroup } from "../../lib/testing/testReport";
import { testReportFileName, toTestCsvReport, toTestHtmlReport } from "../../lib/testing/testReport";
import { caseRunsLabel } from "../../lib/testing/plan";
import { iterationsLabel, sourceLabel, testRunTimes, type TestRun } from "../../lib/testing/testRun";
import { LiveRun, type LiveRunState } from "./LiveRun";
import type { Environment } from "../../lib/environments";
import { EarlierRuns } from "../EarlierRuns";
import { RunEnvironmentLabel } from "../RunEnvironmentLabel";
import { Marked } from "../shell/Icons";
import { formatDateTime } from "../../lib/format";

interface Props {
  suiteId: string;
  /** Runs whose delete can still be undone. */
  hidden: ReadonlySet<string>;
  currentEnvironment: Environment | null;
  /** The run in progress or just finished for this suite, if any. */
  live: LiveRunState | null;
  /** The latest saved run of this suite. */
  run: TestRun | null;
  /** `check` limits the report to one failing check of a case. */
  onOpenReport: (runId: string, caseId?: string, index?: number, check?: string) => void;
}

const SHOWN_GROUPS = 6;

/** "8 of 12 rows · worst 371 ms". */
function groupSummary(g: FailureGroup, total: number, csv: boolean): string {
  const unit = csv ? "row" : "iteration";
  const n = g.rows.length;
  const where = n === 0 ? (g.count > 1 ? `${g.count} times` : "once") : total > 1 ? `${n} of ${total} ${unit}s` : g.count > 1 ? `${g.count} times` : "once";
  return [where, g.worstActual ? `worst ${g.worstActual}` : ""].filter(Boolean).join(" · ");
}

/** The right-hand panel: live progress while running, otherwise a summary of the latest run. */
export function LastRunPanel({ suiteId, hidden, live, run, currentEnvironment, onOpenReport }: Props) {
  const [message, setMessage] = useState<string | null>(null);
  const times = useMemo(() => (run ? testRunTimes(run) : null), [run]);
  const groups = useMemo(() => (run ? groupFailures(run.results, run.suite.cases) : []), [run]);

  const earlier = <EarlierRuns kind="suite" itemId={suiteId} hidden={hidden} onOpen={(id) => onOpenReport(id)} />;

  // While a run is going, or when it finished but could not be saved, show its live progress.
  if (live && (live.running || !live.runId || !run || run.id !== live.runId)) {
    return (
      <aside className="last-run" aria-label="Current run">
        <div className="last-run-head">
          <span className="section-title">{live.running ? "Running" : "Last run"}</span>
          <RunEnvironmentLabel run={live} current={currentEnvironment} />
          {earlier}
        </div>
        <LiveRun live={live} onOpenReport={(id) => onOpenReport(id)} compact />
      </aside>
    );
  }

  if (!run || !times) {
    return (
      <aside className="last-run" aria-label="Last run">
        <span className="section-title">Last run</span>
        <p className="muted small">No runs yet. Press Run suite to see the results here.</p>
      </aside>
    );
  }

  const exportReport = async (kind: "html" | "csv") => {
    setMessage(null);
    try {
      const secrets = storedSecrets();
      const content = kind === "html" ? toTestHtmlReport(run, { secrets }) : toTestCsvReport(run, { secrets });
      const result = await saveTextFile(testReportFileName(run, kind), content, kind === "html" ? "HTML report" : "CSV report", kind);
      if (result.saved) setMessage(result.path ? `Saved to ${result.path}` : "Report downloaded.");
    } catch (e) {
      setMessage(`Could not save the report: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const total = run.completed;
  const passPct = total ? (run.passed / total) * 100 : 0;
  const checks = run.checksPassed + run.checksFailed;

  return (
    <aside className="last-run" aria-label="Last run">
      <div className="last-run-head">
        <span className="section-title" title={formatDateTime(run.startedAt)}>Last run · {whenLabel(run.startedAt)}</span>
        <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => onOpenReport(run.id)}>
          Open report
        </Button>
      </div>
      <div className="last-run-head">
        <span className="muted small last-run-source">
          <Marked text={sourceLabel(run.source)} />{sourceLabel(run.source) && run.environmentName !== undefined && " · "}
          <RunEnvironmentLabel run={run} current={currentEnvironment} />
        </span>
        {earlier}
      </div>
      <div className="last-run-big">
        <span className={`mono big-num ${run.failed ? "tone-bad" : "tone-ok"}`}>{run.passed}</span>
        <span className="muted">
          of {caseRunsLabel(total)} passed
        </span>
      </div>
      <div className="pass-bar" aria-hidden>
        <span className="pass" style={{ width: `${passPct}%` }} />
        <span className="fail" style={{ width: `${total ? 100 - passPct : 0}%` }} />
      </div>
      {run.end !== "completed" && (
        <Alert variant="warning" className="py-2">
          <AlertDescription className="text-xs">
            {run.broken ?? (run.end === "cancelled" ? "Stopped before the end." : run.results.some((r) => r.phase === "before" && !r.passed) ? "Setup failed, so the rows were not run." : "Stopped after a failure.")}
          </AlertDescription>
        </Alert>
      )}
      <div className="stat-grid">
        <Card className="mini-stat gap-0.5 rounded-md border-border bg-card p-2 shadow-none">
          <span>Iterations</span>
          <b className="mono">{iterationsLabel(run)}</b>
        </Card>
        <Card className="mini-stat gap-0.5 rounded-md border-border bg-card p-2 shadow-none">
          <span>Checks</span>
          <b className="mono">
            {run.checksPassed}/{checks}
          </b>
        </Card>
        <Card className="mini-stat gap-0.5 rounded-md border-border bg-card p-2 shadow-none">
          <span>Avg time</span>
          <b className="mono">{formatMs(times.avgMs)}</b>
        </Card>
        <Card className="mini-stat gap-0.5 rounded-md border-border bg-card p-2 shadow-none">
          <span>p95</span>
          <b className="mono">{formatMs(times.p95Ms)}</b>
        </Card>
      </div>
      {groups.length > 0 && (
        <div className="failures">
          <span className="section-title">Failures</span>
          <div className="failure-list">
            {groups.slice(0, SHOWN_GROUPS).map((g) => {
              const summary = groupSummary(g, run.iterations, run.csvName !== undefined);
              return (
                <Button
                  key={JSON.stringify([g.caseId, g.checkFilter])}
                  variant="ghost"
                  size="sm"
                  className="failure-row failure-group h-auto w-full justify-start whitespace-normal text-left font-normal"
                  onClick={() => onOpenReport(run.id, g.caseId, undefined, g.checkFilter)}
                  title={`${g.caseName} · ${g.checkName} · ${summary}`}
                >
                  <span className="failure-case">{g.caseName}</span>
                  <span className="tone-bad failure-reason">{g.checkName}</span>
                  <span className="muted small failure-count">{summary}</span>
                </Button>
              );
            })}
          </div>
          {groups.length > SHOWN_GROUPS && (
            <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => onOpenReport(run.id)}>
              and {groups.length - SHOWN_GROUPS} more
            </Button>
          )}
        </div>
      )}
      <div className="last-run-exports">
        <Button variant="secondary" size="sm" onClick={() => void exportReport("html")}>
          Export HTML
        </Button>
        <Button variant="secondary" size="sm" onClick={() => void exportReport("csv")}>
          Export CSV
        </Button>
      </div>
      {message && <p className="small notice">{message}</p>}
    </aside>
  );
}
