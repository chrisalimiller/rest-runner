import { ArrowLeft, Download, GitCompare, Play, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { alignCells, cellDisplay, displayLabels } from "../lib/capture";
import { statusClass, formatDateTime, formatTime } from "../lib/format";
import { toCsvReport, toHtmlReport, reportFileName } from "../lib/report";
import { durationOf, endText, runStats, statusLabel, type Run } from "../lib/run";
import { getRun } from "../lib/runStore";
import { saveTextFile } from "../lib/saveFile";
import { urlLabel, urlValueColumns, type UrlLabel } from "../lib/runUrl";
import { currentMasker, storedSecrets } from "../lib/secrets";
import { keepSelected } from "../lib/selection";
import { CallDetail } from "./CallDetail";
import { RunCompare } from "./RunCompare";
import "./runExplorer.css";

interface Props {
  runId: string;
  onBack: () => void;
  onDelete: (id: string) => void;
  /** Loads the request this run was made from into the editor. */
  onLoadRequest?: (run: Run) => void;
  /** Opens another saved run, for the link from a re-run to the run it re-ran. */
  onOpenRun?: (id: string) => void;
}

type ResultFilter = "all" | "passed" | "failed";
const PAGE_SIZE = 500;

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
}

/** A row's URL without the host, or the CSV values it substituted when rows would look alike. */
export function UrlCell({ label: { url, path, values } }: { label: UrlLabel }) {
  const named = values?.map(({ name, value }) => `${name}=${value}`) ?? [];
  return (
    <TableCell className="url-cell" title={[url, ...named].join("\n")}>
      <span aria-hidden="true">{values ? values.map((v) => v.shown).join(" · ") : path}</span>
      <span className="visually-hidden">{[url, ...named].join(", ")}</span>
    </TableCell>
  );
}

/** The line under a run's name: when and what it sent, and how it ended. */
export function RunSummary({ run, mask, onOpenRun }: { run: Run; mask: (text: string) => string; onOpenRun?: (id: string) => void }) {
  const endLabel = endText(run);
  return (
    <p className="muted small">
      {formatDateTime(run.startedAt)} · {run.method} <span className="mono">{mask(run.urlTemplate)}</span> · {run.csvName}
      {run.environmentName !== undefined ? ` · ${run.environmentName || "No environment"}` : ""} · {endLabel}
      {run.rerunOf && (
        <>
          {" · "}
          <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => onOpenRun?.(run.rerunOf!)}>
            Re-run of failed rows
          </Button>
        </>
      )}
    </p>
  );
}

export function RunExplorer({ runId, onBack, onDelete, onLoadRequest, onOpenRun }: Props) {
  const mask = currentMasker();
  const [run, setRun] = useState<Run | null | undefined>(undefined);
  const [filter, setFilter] = useState<ResultFilter>("all");
  const [status, setStatus] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [showLog, setShowLog] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);

  useEffect(() => {
    setComparing(false);
    let live = true;
    setRun(undefined);
    setMessage(null);
    getRun(runId)
      .then((r) => {
        if (!live) return;
        setRun(r ?? null);
        setSelected(r?.entries[0]?.index ?? null);
      })
      .catch(() => live && setRun(null));
    return () => {
      live = false;
    };
  }, [runId]);

  const stats = useMemo(() => (run ? runStats(run) : null), [run]);

  // Over every row, not the filtered ones, so a cell does not change while you search.
  const valueColumns = useMemo(() => (run ? urlValueColumns(run) : null), [run]);

  const filtered = useMemo(() => {
    if (!run) return [];
    const q = query.trim().toLowerCase();
    return run.entries.filter((e) => {
      if (filter === "passed" && e.failed) return false;
      if (filter === "failed" && !e.failed) return false;
      if (status && statusLabel(e.outcome, e.sent) !== status) return false;
      if (!q) return true;
      const hay = `${e.index + 1} ${statusLabel(e.outcome, e.sent)} ${e.outcome.request.url} ${Object.values(e.vars).join(" ")} ${e.notes.join(" ")} ${[...(e.preScript?.logs ?? []), ...(e.postScript?.logs ?? [])].join(" ")}`;
      return hay.toLowerCase().includes(q);
    });
  }, [run, filter, status, query]);

  useEffect(() => setLimit(PAGE_SIZE), [filter, status, query]);
  // A filter or search that hides the selected call moves the selection, so the detail matches the list.
  useEffect(() => {
    if (!run) return;
    const next = keepSelected(selected, filtered.map((e) => e.index));
    if (next !== selected) setSelected(next);
  }, [filtered]);

  if (run === undefined) return <section className="explorer muted">Loading run…</section>;
  if (run === null || !stats)
    return (
      <section className="explorer">
        <Button variant="ghost" size="sm" className="-ml-2 mb-2 text-muted-foreground hover:text-foreground" onClick={onBack}>
          <ArrowLeft className="size-3.5" /> Back to request
        </Button>
        <p className="muted">This run could not be found. It may have been removed.</p>
      </section>
    );

  if (comparing) return <RunCompare run={run} onClose={() => setComparing(false)} />;

  const visible = filtered.slice(0, limit);
  const captured = run.capture?.columns ?? [];
  const capturedLabels = displayLabels(captured);
  const entry = run.entries.find((e) => e.index === selected) ?? null;

  const exportReport = async (kind: "html" | "csv") => {
    setMessage(null);
    try {
      const secrets = storedSecrets();
      const content = kind === "html" ? toHtmlReport(run, { secrets }) : toCsvReport(run, { secrets });
      const result = await saveTextFile(reportFileName(run, kind), content, kind === "html" ? "HTML report" : "CSV report", kind);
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

  return (
    <section className="explorer run-explorer">
      <div className={cn("explorer-head", run.urlTemplate.length > 80 && "long-url")}>
        <div>
          <Button variant="ghost" size="sm" className="-ml-2 mb-1 h-7 text-muted-foreground hover:text-foreground" onClick={onBack}>
            <ArrowLeft className="size-3.5" /> Back to request
          </Button>
          <h2 className="text-foreground">{run.requestName}</h2>
          <RunSummary run={run} mask={mask} onOpenRun={onOpenRun} />
          {run.broken && (
            <Alert variant="warning" className="mt-2 py-2" role="note">
              <AlertDescription className="text-xs">{run.broken}</AlertDescription>
            </Alert>
          )}
        </div>
        <div className="explorer-actions">
          {onLoadRequest && (
            <Button variant="secondary" size="sm" onClick={() => onLoadRequest(run)} title="Open the request as it was when this run started">
              <Play className="size-3.5" /> Load this request
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => setComparing(true)} title="Compare this run with another saved run of the same request">
            <GitCompare className="size-3.5" /> Compare with…
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void exportReport("html")}>
            <Download className="size-3.5" /> Export HTML report
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void exportReport("csv")}>
            <Download className="size-3.5" /> Export CSV report
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="border-destructive/40 text-destructive hover:bg-destructive/15 hover:text-destructive"
            onClick={() => {
              onDelete(run.id);
            }}
          >
            <Trash2 className="size-3.5" /> Delete
          </Button>
        </div>
      </div>
      {message && (
        <Alert className="py-2 text-xs">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}

      <div className="stat-cards">
        <div className="stat rounded-lg border border-border bg-card">
          <b>
            {stats.sent} / {run.totalRows}
          </b>
          <span>sent{stats.notSent > 0 ? ` · ${stats.notSent} not sent` : ""}</span>
        </div>
        <div className="stat rounded-lg border border-border bg-card">
          <b className="status ok">{stats.passed}</b>
          <span>passed</span>
        </div>
        <div className="stat rounded-lg border border-border bg-card">
          <b className={stats.failed ? "status bad" : ""}>{stats.failed}</b>
          <span>failed{stats.connectionErrors ? ` (${stats.connectionErrors} no response)` : ""}</span>
        </div>
        <div className="stat rounded-lg border border-border bg-card">
          <b>{formatDuration(stats.wallMs)}</b>
          <span>total time</span>
        </div>
        <div className="stat rounded-lg border border-border bg-card">
          <b>{stats.avgMs} ms</b>
          <span>average</span>
        </div>
        <div className="stat rounded-lg border border-border bg-card">
          <b>{stats.p95Ms} ms</b>
          <span>95th percentile</span>
        </div>
      </div>

      <div className="explorer-meta small">
        <span className="muted">Status codes:</span>
        {stats.statusCounts.map(([s, n]) => {
          const isBad = s === "Error" || s === "Not sent" || Number(s) >= 400;
          const isOk = Number(s) < 300;
          const active = status === s;
          return (
            <Button
              key={s}
              variant="ghost"
              size="xs"
              onClick={() => setStatus(active ? null : s)}
              title="Filter by this status"
              className="h-auto cursor-pointer border-0 bg-transparent p-0 hover:bg-transparent"
            >
              <Badge
                variant={active ? (isBad ? "destructive" : isOk ? "success" : "default") : isBad ? "destructive" : isOk ? "success" : "outline"}
                className={cn(
                  "rounded-md px-2 py-0.5 text-[11px] transition-colors",
                  active && "ring-1 ring-ring",
                )}
              >
                {s} × {n}
              </Badge>
            </Button>
          );
        })}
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
        <div className="results-list">
          <div className="results-toolbar">
            <RadioGroup
              value={filter}
              onValueChange={(v) => setFilter(v as ResultFilter)}
              className="flex flex-row items-center gap-3"
              aria-label="Filter calls"
            >
              {(["all", "passed", "failed"] as const).map((f) => {
                const id = `run-explorer-filter-${f}`;
                return (
                  <div key={f} className="flex items-center gap-1.5">
                    <RadioGroupItem value={f} id={id} />
                    <Label htmlFor={id} className="cursor-pointer text-xs font-normal text-foreground">
                      {f === "all" ? `All (${stats.completed})` : f === "passed" ? `Passed (${stats.passed})` : `Failed (${stats.failed})`}
                    </Label>
                  </div>
                );
              })}
            </RadioGroup>
            <Input
              className="search ml-auto h-7 max-w-[260px] text-xs"
              type="search"
              placeholder="Search row, URL, value, note"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="results-scroll rounded-md border border-border" tabIndex={0} onKeyDown={onKeyDown}>
            <Table className="results" style={{ "--captures": captured.length } as React.CSSProperties}>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Row</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Time</TableHead>
                  <TableHead>{valueColumns ? "CSV values" : "URL"}</TableHead>
                  {captured.map((c, i) => (
                    <TableHead key={c.ruleId} className="capture-col" title={c.path}>
                      {capturedLabels[i]}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((e) => {
                  const cls = e.sent !== false && e.outcome.ok ? statusClass(e.outcome.response.status) : "bad";
                  return (
                    <TableRow
                      key={e.index}
                      data-state={selected === e.index ? "selected" : undefined}
                      className={cn("cursor-pointer", selected === e.index && "selected", e.failed && "failed")}
                      onClick={() => setSelected(e.index)}
                    >
                      <TableCell className="tabular-nums text-muted-foreground">{e.index + 1}</TableCell>
                      <TableCell>
                        <Badge
                          variant={cls === "ok" ? "success" : cls === "warn" ? "warning" : "destructive"}
                          className={cn("rounded-sm px-1.5 py-0 font-mono text-[11px] status", cls)}
                        >
                          {statusLabel(e.outcome, e.sent)}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums text-muted-foreground">{durationOf(e.outcome)} ms</TableCell>
                      <UrlCell label={urlLabel(e, valueColumns, mask)} />
                      {alignCells(captured, e.captures).map((c, i) => {
                        const d = cellDisplay(c);
                        return (
                          <TableCell key={captured[i].ruleId} className={`capture-cell cap-${d.tone}`} title={mask(d.text)}>
                            {mask(d.text)}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {filtered.length === 0 && <p className="muted small pad">No calls match.</p>}
            {filtered.length > visible.length && (
              <Button variant="link" size="xs" className="link-btn show-more text-xs" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
                Showing {visible.length} of {filtered.length}. Show {Math.min(PAGE_SIZE, filtered.length - visible.length)} more
              </Button>
            )}
          </div>
        </div>
        <div className="result-detail">{entry ? <CallDetail entry={entry} /> : <p className="muted small">Select a call to see its details.</p>}</div>
      </div>
    </section>
  );
}
