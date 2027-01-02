import { ArrowLeft, Download, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { OverflowMenu } from "../shell/OverflowMenu";
import { TrashIcon, Mark, Marked } from "../shell/Icons";
import { storedSecrets } from "../../lib/secrets";
import { saveTextFile } from "../../lib/saveFile";
import { describeMode } from "../../lib/testing/describe";
import { iterationText } from "../../lib/testing/caseStatus";
import { buildGrid } from "../../lib/testing/grid";
import { clearReportCheck, matchesReportSelection, reportSelection, toggleReportCase, type ReportSelection } from "../../lib/testing/reportSelection";
import { failureCheckLabel, testReportFileName, toTestCsvReport, toTestHtmlReport } from "../../lib/testing/testReport";
import { caseStats, endText, iterationsLabel, sourceLabel, testRunTimes, type TestRun } from "../../lib/testing/testRun";
import { getTestRun } from "../../lib/testing/testRunStore";
import { keepSelected } from "../../lib/selection";
import { CaseResultView } from "./CaseResultView";
import { ResultRow, resultStatus } from "./ResultRow";
import type { Environment } from "../../lib/environments";
import { RunEnvironmentLabel } from "../RunEnvironmentLabel";
import { localizeTrigger } from "../../lib/flows/schedule";
import { formatDateTime, formatTime } from "../../lib/format";

interface Props {
  /** A saved test run to load. */
  runId?: string;
  /** Or a run already in hand (a flow step's report). */
  preloaded?: TestRun;
  currentEnvironment?: Environment | null;
  onBack: () => void;
  /** For a run a flow started: opens that flow run's report. */
  onOpenFlowRun?: (flowRunId: string) => void;
  backLabel?: string;
  /** Missing hides Delete (a flow step's report is part of its flow run). */
  onDelete?: (id: string) => void;
  /** Open with the list filtered to this case, and this result selected (an index into the run's results). */
  initialCaseId?: string;
  /** With a case: only results where this check failed (or the case failed without one). */
  initialCheck?: string;
  initialIndex?: number;
}

type Filter = "all" | "passed" | "failed";
const PAGE_SIZE = 500;

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
}

/** A saved test run: summary, per-case breakdown, run log, and every case result. */
export function TestRunExplorer({ runId, preloaded, currentEnvironment, onBack, onOpenFlowRun, backLabel = "Back to suite", onDelete, initialCaseId, initialCheck, initialIndex }: Props) {
  const [run, setRun] = useState<TestRun | null | undefined>(undefined);
  const [filter, setFilter] = useState<Filter>("all");
  const [selection, setSelection] = useState<ReportSelection>(null);
  const caseFilter = selection?.caseId;
  const checkFilter = selection?.check;
  const [failuresFirst, setFailuresFirst] = useState(true);
  const [view, setView] = useState<"list" | "grid">("list");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [showLog, setShowLog] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setRun(undefined);
    setMessage(null);
    const initialSelection = reportSelection(initialCaseId, initialCheck);
    setSelection(initialSelection);
    (preloaded ? Promise.resolve(preloaded) : runId ? getTestRun(runId) : Promise.resolve(undefined))
      .then((r) => {
        if (!live) return;
        setRun(r ?? null);
        const firstFail = r?.results.findIndex((x) => !x.passed && matchesReportSelection(x, initialSelection)) ?? -1;
        const wanted = initialIndex !== undefined && r && initialIndex < r.results.length ? initialIndex : null;
        setSelected(r && r.results.length ? (wanted ?? Math.max(0, firstFail)) : null);
      })
      .catch(() => live && setRun(null));
    return () => {
      live = false;
    };
  }, [runId, preloaded, initialCaseId, initialCheck, initialIndex]);

  const grid = useMemo(() => (run && run.csvName ? buildGrid(run, failuresFirst) : null), [run, failuresFirst]);
  const perCase = useMemo(() => (run ? caseStats(run) : []), [run]);
  const times = useMemo(() => (run ? testRunTimes(run) : null), [run]);
  const checkLabel = useMemo(
    () => run && caseFilter && checkFilter ? failureCheckLabel(run, caseFilter, checkFilter) : undefined,
    [run, caseFilter, checkFilter],
  );

  const filtered = useMemo(() => {
    if (!run) return [];
    const q = query.trim().toLowerCase();
    const list = run.results
      .map((r, index) => ({ r, index }))
      .filter(({ r }) => {
        if (filter === "passed" && !r.passed) return false;
        if (filter === "failed" && r.passed) return false;
        if (!matchesReportSelection(r, selection)) return false;
        if (!q) return true;
        const hay = `${iterationText(r)} ${r.caseName} ${resultStatus(r).label} ${r.outcome?.request.url ?? ""} ${Object.values(r.vars).join(" ")} ${r.checks
          .map((c) => `${c.name} ${c.message ?? ""}`)
          .join(" ")} ${r.notes.join(" ")}`;
        return hay.toLowerCase().includes(q);
      });
    // With CSV data, the rows that failed come first so they are not buried under hundreds of passes.
    return run.csvName && failuresFirst ? [...list.filter(({ r }) => !r.passed), ...list.filter(({ r }) => r.passed)] : list;
  }, [run, filter, selection, failuresFirst, query]);

  useEffect(() => setLimit(PAGE_SIZE), [filter, caseFilter, checkFilter, query]);
  // In the list, a filter that hides the selected result moves the selection, so the detail matches the list.
  // The grid shows every result whatever the filter, so a pick there stays.
  useEffect(() => {
    if (!run || view !== "list") return;
    const next = keepSelected(selected, filtered.map((f) => f.index));
    if (next !== selected) setSelected(next);
  }, [filtered, view]);

  if (run === undefined) return <section className="explorer muted">Loading test run…</section>;
  if (run === null || !times)
    return (
      <section className="explorer">
        <Button variant="ghost" size="sm" className="-ml-2 mb-2 text-muted-foreground hover:text-foreground" onClick={onBack}>
          <ArrowLeft className="size-3.5" /> {backLabel}
        </Button>
        <p className="muted">This test run could not be found. It may have been removed.</p>
      </section>
    );

  const visible = filtered.slice(0, limit);
  const picked = selected !== null ? run.results[selected] : null;
  const endLabel = endText(run);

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

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = visible.findIndex((v) => v.index === selected);
    const next = visible[Math.max(0, Math.min(visible.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) setSelected(next.index);
  };

  const totalChecks = run.checksPassed + run.checksFailed;

  return (
    <section className="explorer">
      <div className="explorer-head">
        <div>
          <Button variant="ghost" size="sm" className="-ml-2 mb-1 h-7 text-muted-foreground hover:text-foreground" onClick={onBack}>
            <ArrowLeft className="size-3.5" /> {backLabel}
          </Button>
          <h2>{run.suiteName}</h2>
          <p className="muted small">
            {formatDateTime(run.startedAt)} · {iterationsLabel(run)} iteration{run.iterations === 1 ? "" : "s"}
            {run.csvName ? ` from ${run.csvName}` : ""}
            {run.environmentName !== undefined && (
              <>
                {" · "}
                {currentEnvironment !== undefined
                  ? <RunEnvironmentLabel run={run} current={currentEnvironment} />
                  : (run.environmentName || "No environment")}
              </>
            )} · {describeMode(run.options)} · {endLabel}
          </p>
          {run.source && (
            <p className="muted small">
              <Marked text={sourceLabel(run.source)} />
              {run.source.triggerLabel ? ` · ${localizeTrigger(run.source.triggerLabel)}` : ""}
              {onOpenFlowRun && (
                <>
                  {" · "}
                  <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => onOpenFlowRun(run.source!.flowRunId)}>
                    Open flow run
                  </Button>
                </>
              )}
            </p>
          )}
        </div>
        <div className="explorer-actions flex flex-wrap items-center gap-1.5">
          <Button variant="secondary" size="sm" onClick={() => void exportReport("html")}>
            <Download className="size-3.5" /> Export HTML report
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void exportReport("csv")}>
            <Download className="size-3.5" /> Export CSV report
          </Button>
          {onDelete && (
            <OverflowMenu
              label="Run actions"
              items={[{ label: "Delete run", icon: <TrashIcon />, onSelect: () => onDelete(run.id), danger: true, title: "Exported reports are not affected" }]}
            />
          )}
        </div>
      </div>
      {message && (
        <Alert className="py-2 text-xs">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}
      {run.broken && (
        <Alert variant="warning" className="py-2" role="note">
          <AlertDescription className="text-xs">{run.broken}</AlertDescription>
        </Alert>
      )}

      <div className="stat-cards">
        <div className="stat rounded-lg border border-border bg-card">
          <b>
            {run.completed} / {run.plannedCases}
          </b>
          <span>case runs done</span>
        </div>
        <div className="stat rounded-lg border border-border bg-card">
          <b className="status ok">{run.passed}</b>
          <span>passed</span>
        </div>
        <div className="stat rounded-lg border border-border bg-card">
          <b className={run.failed ? "status bad" : ""}>{run.failed}</b>
          <span>failed</span>
        </div>
        <div className="stat rounded-lg border border-border bg-card">
          <b className={run.checksFailed ? "status bad" : ""}>
            {run.checksPassed} / {totalChecks}
          </b>
          <span>checks passed</span>
        </div>
        <div className="stat rounded-lg border border-border bg-card">
          <b>{formatDuration(times.wallMs)}</b>
          <span>total time</span>
        </div>
        <div className="stat rounded-lg border border-border bg-card">
          <b>{times.avgMs} ms</b>
          <span>avg · p95 {times.p95Ms} ms</span>
        </div>
      </div>

      <div className="case-summary rounded-md border border-border bg-card">
        <Table className="results">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>#</TableHead>
              <TableHead>Test case</TableHead>
              <TableHead>Passed</TableHead>
              <TableHead>Failed</TableHead>
              <TableHead>Avg</TableHead>
              <TableHead>Max</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {perCase.map((c) => (
              <TableRow
                key={c.caseId}
                data-state={caseFilter === c.caseId ? "selected" : undefined}
                className={cn("cursor-pointer", caseFilter === c.caseId && "selected")}
                onClick={() => setSelection((current) => toggleReportCase(current, c.caseId))}
                title="Show only this case's results"
              >
                <TableCell className="tabular-nums text-muted-foreground">{c.caseIndex + 1}</TableCell>
                <TableCell>
                  <span className={`pass-mark ${c.failed ? "bad" : "ok"}`}><Mark glyph={c.failed ? "✕" : "✓"} /></span> {c.caseName}
                </TableCell>
                <TableCell className="status ok tabular-nums">{c.passed}</TableCell>
                <TableCell className={cn("tabular-nums", c.failed ? "status bad" : "muted")}>{c.failed}</TableCell>
                <TableCell className="font-mono text-xs tabular-nums text-muted-foreground">{c.avgMs} ms</TableCell>
                <TableCell className="font-mono text-xs tabular-nums text-muted-foreground">{c.maxMs} ms</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="explorer-meta small">
        {caseFilter && (
          <Button variant="ghost" size="xs" className="h-auto cursor-pointer border-0 bg-transparent p-0 hover:bg-transparent" onClick={() => setSelection(null)}>
            <Badge variant="default" className="gap-1 rounded-md px-2 py-0.5 text-[11px]">
              Case: {perCase.find((c) => c.caseId === caseFilter)?.caseName} <X className="size-3" />
            </Badge>
          </Button>
        )}
        {checkFilter && (
          <Button
            variant="ghost"
            size="xs"
            className="h-auto cursor-pointer border-0 bg-transparent p-0 hover:bg-transparent"
            onClick={() => setSelection(clearReportCheck)}
            title={checkLabel ? `${checkLabel.caseName} · ${checkLabel.checkName}` : undefined}
            aria-label={checkLabel ? `Remove check filter: ${checkLabel.checkName}` : "Remove check filter"}
          >
            <Badge variant="default" className="max-w-[36rem] gap-1 rounded-md px-2 py-0.5 text-[11px]">
              <span className="truncate">Check: {checkLabel?.checkName ?? "Failed check"}</span>
              <X className="size-3 shrink-0" aria-hidden="true" />
            </Badge>
          </Button>
        )}
        {grid && (
          <Tabs variant="segmented" size="sm" value={view} onValueChange={(v) => setView(v as "list" | "grid")}>
            <TabsList aria-label="Results view">
              <TabsTrigger value="list">
                List
              </TabsTrigger>
              <TabsTrigger value="grid" title="Rows of the CSV against cases">
                Grid
              </TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        {run.csvName && (
          <Label className="check flex cursor-pointer items-center gap-1.5 text-xs font-normal">
            <Checkbox checked={failuresFirst} onCheckedChange={(v) => setFailuresFirst(v === true)} />
            Failures first
          </Label>
        )}
        <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => setShowLog((v) => !v)}>
          {showLog ? "Hide run log" : `Show run log (${run.log.length})`}
        </Button>
      </div>
      {showLog && (
        <ul className="run-log small rounded-lg border border-border bg-card">
          {run.log.map((l, i) => (
            <li key={i}>
              <time>{formatTime(l.at, { seconds: true })}</time> {l.message}
            </li>
          ))}
        </ul>
      )}

      <div className="explorer-body">
        {grid && view === "grid" ? (
          <div className="results-list">
            <div className="results-scroll result-grid-scroll">
              <Table className="result-grid">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>CSV row</TableHead>
                    {grid.columns.map((c) => (
                      <TableHead key={c.caseId} title={c.caseName}>
                        {c.caseIndex + 1}. {c.caseName}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {grid.rows.map((row) => (
                    <TableRow key={row.iteration} className="hover:bg-transparent">
                      <TableHead scope="row" title={row.title}>
                        {row.title}
                      </TableHead>
                      {row.cells.map((cell, i) => (
                        <TableCell key={i} className="p-0">
                          {cell ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              className={`grid-cell h-auto w-full rounded-none font-normal ${cell.passed ? "ok" : "bad"} ${selected === cell.resultIndex ? "selected" : ""}`}
                              onClick={() => setSelected(cell.resultIndex)}
                              aria-label={`${row.title}, ${grid.columns[i].caseName}: ${cell.passed ? "passed" : "failed"}, ${cell.label}`}
                              aria-pressed={selected === cell.resultIndex}
                            >
                              {cell.label}
                            </Button>
                          ) : (
                            <span className="muted" title="Not run">
                              ·
                            </span>
                          )}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        ) : (
        <div className="results-list">
          <div className="results-toolbar">
            <RadioGroup
              value={filter}
              onValueChange={(v) => setFilter(v as Filter)}
              className="flex flex-row items-center gap-3"
              aria-label="Filter test results"
            >
              {(["all", "passed", "failed"] as const).map((f) => {
                const id = `test-run-filter-${f}`;
                return (
                  <div key={f} className="flex items-center gap-1.5">
                    <RadioGroupItem value={f} id={id} />
                    <Label htmlFor={id} className="cursor-pointer text-xs font-normal text-foreground">
                      {f === "all" ? `All (${run.completed})` : f === "passed" ? `Passed (${run.passed})` : `Failed (${run.failed})`}
                    </Label>
                  </div>
                );
              })}
            </RadioGroup>
            <Input className="search ml-auto h-7 max-w-[260px] text-xs" type="search" placeholder="Search case, URL, value, check" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="results-scroll rounded-md border border-border" tabIndex={0} onKeyDown={onKeyDown}>
            <Table className="results test-results">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Iter.</TableHead>
                  <TableHead>Case</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Checks</TableHead>
                  <TableHead>Time</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map(({ r, index }) => (
                  <ResultRow key={index} result={r} selected={selected === index} onSelect={() => setSelected(index)} />
                ))}
              </TableBody>
            </Table>
            {filtered.length === 0 && <p className="muted small pad">No results match.</p>}
            {filtered.length > visible.length && (
              <Button variant="link" size="xs" className="link-btn show-more text-xs" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
                Showing {visible.length} of {filtered.length}. Show {Math.min(PAGE_SIZE, filtered.length - visible.length)} more
              </Button>
            )}
          </div>
        </div>
        )}
        <div className="result-detail">
          {picked ? (
            <CaseResultView key={selected} result={picked} title={`${picked.caseName} · ${picked.phase ? (picked.phase === "before" ? "setup" : "teardown") : `iteration ${picked.iteration + 1}${picked.rowIndex !== null ? ` (row ${picked.rowIndex + 1})` : ""}`}`} />
          ) : (
            <p className="muted small">Select a result to see its details.</p>
          )}
        </div>
      </div>
    </section>
  );
}
