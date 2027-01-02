import { ArrowLeft } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { formatDateTime, statusClass } from "../lib/format";
import type { Run, RunSummary } from "../lib/run";
import {
  compareAnyRuns,
  compareChoices,
  compareRuns,
  defaultBaseline,
  diffJson,
  filterChanges,
  filterItemChanges,
  isTruncated,
  type CompareFilter,
  type CompareSummary,
  type Comparison,
  type Delta,
  type ItemChange,
  type RowChange,
} from "../lib/runCompare";
import { verdictOf, type StoredRun } from "../lib/runs/record";
import { listRunsForItem, readRun, type SavedRun } from "../lib/runs/runStore";
import { getRun, listRuns } from "../lib/runStore";
import { currentMasker } from "../lib/secrets";
import { CallDetail } from "./CallDetail";
import "./runCompare.css";

const COMPARE_ROW_H = 32;
const COMPARE_OVERSCAN = 12;

function runLabel(r: RunSummary): string {
  return `${formatDateTime(r.startedAt)} · ${r.csvName} · ${r.passed} passed, ${r.failed} failed`;
}

function choiceLabel(r: StoredRun): string {
  const { summary } = r;
  const env = summary.environment.environmentName ? ` · ${summary.environment.environmentName}` : "";
  return `${formatDateTime(summary.startedAt)}${env} · ${summary.counts.passed} passed, ${summary.counts.failed} failed`;
}

function formatCompareBody(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return raw;
    }
  }
  return raw;
}

function statusCell(label: string) {
  if (!label) return <span className="muted">none</span>;
  const n = Number(label);
  const cls = Number.isFinite(n) && n > 0 ? statusClass(n) : /error|not sent|failed|stopped/i.test(label) ? "bad" : "";
  const badgeTone =
    cls === "ok"
      ? "border-emerald-500/25 bg-emerald-500/12 text-emerald-400"
      : cls === "warn"
        ? "border-amber-500/25 bg-amber-500/12 text-amber-400"
        : cls === "bad"
          ? "border-red-500/25 bg-red-500/12 text-red-400"
          : "border-[#30363d] bg-[#21262d] text-[#e6edf3]";
  return (
    <Badge variant="outline" className={cn("rounded-sm border px-1.5 py-0 font-mono text-[11px] tabular-nums status", cls, badgeTone)}>
      {label}
    </Badge>
  );
}

function DeltaValue({ d, unit = "", lowerIsBetter }: { d: Delta; unit?: string; lowerIsBetter?: boolean }) {
  const sign = d.delta > 0 ? "+" : d.delta < 0 ? "-" : "";
  const worse = lowerIsBetter === undefined || d.delta === 0 ? null : lowerIsBetter ? d.delta > 0 : d.delta < 0;
  return (
    <>
      <b>
        {d.current}
        {unit}
      </b>
      <span className={`delta ${worse === null ? "" : worse ? "bad" : "ok"}`}>
        {d.delta === 0 ? "no change" : `${sign}${Math.abs(d.delta)}${unit}`} <span className="muted">(was {d.base}{unit})</span>
      </span>
    </>
  );
}

function BodyDiff({
  baseBody,
  currentBody,
  truncated,
  fallbackNote,
}: {
  baseBody: string | null;
  currentBody: string | null;
  truncated?: boolean;
  fallbackNote: string;
}) {
  const mask = currentMasker();
  if (baseBody === null || currentBody === null) return null;
  if (truncated) {
    return <p className="small muted">A saved response was cut short, so the body difference is not shown.</p>;
  }
  const d = diffJson(mask(baseBody), mask(currentBody));
  if (!d.ok) {
    return <p className="small muted">{d.reason} {fallbackNote}</p>;
  }
  if (d.changes.length === 0) return <p className="small muted">The JSON bodies have the same fields and values.</p>;
  return (
    <div className="body-diff rounded-md border border-border bg-card">
      <Table className="kv readonly" aria-label="Changed JSON fields">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col">Field</TableHead>
            <TableHead scope="col">Before</TableHead>
            <TableHead scope="col">After</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {d.changes.map((x) => (
            <TableRow key={x.path}>
              <TableCell className="mono">{x.path}</TableCell>
              <TableCell className={cn("mono", x.kind === "added" && "italic text-muted-foreground")}>{x.kind === "added" ? "absent" : x.before}</TableCell>
              <TableCell className={cn("mono", x.kind === "removed" && "italic text-muted-foreground")}>{x.kind === "removed" ? "absent" : x.after}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {d.capped && <p className="small muted px-3 py-1.5">Showing the first {d.changes.length} changed fields.</p>}
    </div>
  );
}

interface CompareRow {
  key: string;
  label: string;
  baseStatus: string;
  currentStatus: string;
  baseMs: number | null;
  currentMs: number | null;
  regression: boolean;
  fix: boolean;
  slower: boolean;
  faster: boolean;
  onlyIn: "base" | "current" | null;
}

interface CompareShellProps<T extends CompareRow> {
  sectionClass: string;
  backLabel: string;
  backRef?: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  titleSub: string;
  picker: ReactNode;
  loadingBase: ReactNode;
  comparison: {
    summary: CompareSummary;
    changes: T[];
    compared: number;
    unchanged: number;
    counts: Comparison["counts"];
    warnings: string[];
  } | null;
  shown: T[];
  filter: CompareFilter;
  filterName: string;
  onFilterChange: (f: CompareFilter) => void;
  selectedKey: string | null;
  onSelectKey: (key: string) => void;
  itemNoun: { singular: string; plural: string; column: string; newLabel: string; changedLabel: string; extraNote?: string };
  renderDetail: (selected: T | null) => ReactNode;
}

function CompareShell<T extends CompareRow>({
  sectionClass,
  backLabel,
  backRef,
  onClose,
  titleSub,
  picker,
  loadingBase,
  comparison,
  shown,
  filter,
  filterName,
  onFilterChange,
  selectedKey,
  onSelectKey,
  itemNoun,
  renderDetail,
}: CompareShellProps<T>) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(400);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewHeight(el.clientHeight || 400);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setViewHeight(el.clientHeight || 400));
    ro.observe(el);
    return () => ro.disconnect();
  }, [comparison]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [comparison, filter]);

  const handleScroll = useCallback(() => {
    if (scrollRef.current) setScrollTop(scrollRef.current.scrollTop);
  }, []);

  const total = shown.length;
  const start = Math.max(0, Math.floor(scrollTop / COMPARE_ROW_H) - COMPARE_OVERSCAN);
  const visibleCount = Math.ceil(viewHeight / COMPARE_ROW_H) + COMPARE_OVERSCAN * 2;
  const end = Math.min(total, start + visibleCount);
  const topPad = start * COMPARE_ROW_H;
  const bottomPad = Math.max(0, (total - end) * COMPARE_ROW_H);

  const onTableKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    if (shown.length === 0) return;
    e.preventDefault();
    const cur = shown.findIndex((c) => c.key === selectedKey);
    const nextIdx =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? shown.length - 1
          : Math.max(0, Math.min(shown.length - 1, (cur < 0 ? 0 : cur) + (e.key === "ArrowDown" ? 1 : -1)));
    const next = shown[nextIdx];
    if (!next) return;
    onSelectKey(next.key);
    const el = scrollRef.current;
    if (el) {
      const top = nextIdx * COMPARE_ROW_H;
      const bottom = top + COMPARE_ROW_H;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (bottom > el.scrollTop + el.clientHeight - 36) el.scrollTop = bottom - (el.clientHeight - 36);
      setScrollTop(el.scrollTop);
    }
  };

  const selected = shown.find((c) => c.key === selectedKey) ?? null;

  return (
    <section className={sectionClass} aria-label="Compare runs">
      <div className="explorer-head">
        <div>
          <Button ref={backRef} variant="ghost" size="sm" className="-ml-2 mb-1 h-7 text-muted-foreground hover:text-foreground" onClick={onClose}>
            <ArrowLeft className="size-3.5" /> {backLabel}
          </Button>
          <h2>Compare runs</h2>
          <p className="muted small">{titleSub}</p>
        </div>
      </div>

      {picker}
      {loadingBase}

      {comparison && (
        <>
          {comparison.warnings.length > 0 && (
            <Alert variant="warning" className="py-2">
              <AlertDescription>
                <ul className="compare-warnings small m-0 border-0 bg-transparent p-0" aria-label="Things to know about this comparison">
                  {comparison.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          <div className="compare-metric-strip" role="group" aria-label="Summary of differences">
            <div className="compare-metric">
              <span className="compare-metric-label">Passed</span>
              <div className="compare-metric-value">
                <DeltaValue d={comparison.summary.passed} lowerIsBetter={false} />
              </div>
            </div>
            <div className="compare-metric">
              <span className="compare-metric-label">Failed</span>
              <div className="compare-metric-value">
                <DeltaValue d={comparison.summary.failed} lowerIsBetter />
              </div>
            </div>
            <div className="compare-metric">
              <span className="compare-metric-label">Average</span>
              <div className="compare-metric-value">
                <DeltaValue d={comparison.summary.avgMs} unit=" ms" lowerIsBetter />
              </div>
            </div>
            <div className="compare-metric">
              <span className="compare-metric-label">Median</span>
              <div className="compare-metric-value">
                <DeltaValue d={comparison.summary.p50Ms} unit=" ms" lowerIsBetter />
              </div>
            </div>
            <div className="compare-metric">
              <span className="compare-metric-label">95th percentile</span>
              <div className="compare-metric-value">
                <DeltaValue d={comparison.summary.p95Ms} unit=" ms" lowerIsBetter />
              </div>
            </div>
          </div>

          {comparison.changes.length === 0 ? (
            <p className="compare-empty rounded-lg border border-border bg-card" role="status">
              <strong>No differences.</strong> All {comparison.compared} matched{" "}
              {comparison.compared === 1 ? `${itemNoun.singular} has` : `${itemNoun.plural} have`} the same status class and similar timing.
            </p>
          ) : (
            <div className="explorer-body compare-body">
              <div className="results-list">
                <div className="results-toolbar">
                  <Tabs
                    variant="segmented"
                    size="md"
                    value={filter}
                    onValueChange={(v) => onFilterChange(v as CompareFilter)}
                    className="gap-0"
                  >
                    <TabsList
                      className="compare-filter-group flex-wrap"
                      aria-label="Filter changes"
                      data-filter-name={filterName}
                    >
                      {(
                        [
                          ["all", `All changes (${comparison.changes.length})`],
                          ["regressions", `Regressions (${comparison.counts.regressions})`],
                          ["fixes", `Fixes (${comparison.counts.fixes})`],
                          ["slower", `Slower (${comparison.counts.slower})`],
                        ] as const
                      ).map(([f, label]) => (
                        <TabsTrigger key={f} value={f}>
                          {label}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                </div>
                <div
                  ref={scrollRef}
                  className="results-scroll overflow-x-auto rounded-md border border-border"
                  tabIndex={0}
                  onScroll={handleScroll}
                  onKeyDown={onTableKeyDown}
                  aria-label={`Changed ${itemNoun.plural}. Use the up and down arrow keys to move between ${itemNoun.plural}.`}
                >
                  <Table className="results compare-table" aria-rowcount={shown.length + 1}>
                    <caption className="sr-only">
                      {itemNoun.plural[0].toUpperCase() + itemNoun.plural.slice(1)} that changed between the two runs
                    </caption>
                    <TableHeader>
                      <TableRow aria-rowindex={1} className="hover:bg-transparent">
                        <TableHead scope="col">{itemNoun.column}</TableHead>
                        <TableHead scope="col">Before</TableHead>
                        <TableHead scope="col">After</TableHead>
                        <TableHead scope="col">Time</TableHead>
                        <TableHead scope="col">Change</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {topPad > 0 && (
                        <TableRow className="compare-spacer hover:bg-transparent" aria-hidden="true">
                          <TableCell colSpan={5} style={{ height: `${topPad}px`, padding: 0, border: 0 }} />
                        </TableRow>
                      )}
                      {shown.slice(start, end).map((c, i) => (
                        <TableRow
                          key={c.key}
                          aria-rowindex={start + i + 2}
                          data-state={selectedKey === c.key ? "selected" : undefined}
                          className={cn("cursor-pointer", selectedKey === c.key && "selected")}
                          aria-selected={selectedKey === c.key}
                          style={{ height: `${COMPARE_ROW_H}px` }}
                          onClick={() => onSelectKey(c.key)}
                        >
                          <TableCell className="tabular-nums">{currentMasker()(c.label)}</TableCell>
                          <TableCell>{statusCell(c.baseStatus)}</TableCell>
                          <TableCell>{statusCell(c.currentStatus)}</TableCell>
                          <TableCell className="mono text-xs tabular-nums text-muted-foreground">{c.baseMs === null || c.currentMs === null ? "" : `${c.baseMs} → ${c.currentMs} ms`}</TableCell>
                          <TableCell>
                            <Badge
                              variant="outline"
                              className={cn(
                                "pill rounded-sm border px-1.5 py-0 text-[11px] font-medium",
                                c.regression
                                  ? "bad border-red-500/25 bg-red-500/12 text-red-400"
                                  : c.fix
                                    ? "ok border-emerald-500/25 bg-emerald-500/12 text-emerald-400"
                                    : "border-[#30363d] bg-[#21262d] text-[#e6edf3]",
                              )}
                            >
                              {c.onlyIn === "base"
                                ? "Not in this run"
                                : c.onlyIn === "current"
                                  ? itemNoun.newLabel
                                  : c.regression
                                    ? "Regression"
                                    : c.fix
                                      ? "Fix"
                                      : c.slower
                                        ? "Slower"
                                        : c.faster
                                          ? "Faster"
                                          : itemNoun.changedLabel}
                            </Badge>
                            {c.slower && (c.regression || c.fix) && (
                              <Badge variant="outline" className="pill ml-1">
                                Slower
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                      {bottomPad > 0 && (
                        <TableRow className="compare-spacer hover:bg-transparent" aria-hidden="true">
                          <TableCell colSpan={5} style={{ height: `${bottomPad}px`, padding: 0, border: 0 }} />
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                  {shown.length === 0 && <p className="muted small pad">No {itemNoun.plural} match this filter.</p>}
                </div>
                <p className="small muted">
                  {comparison.unchanged} of {comparison.compared} matched {comparison.compared === 1 ? itemNoun.singular : itemNoun.plural} unchanged.
                  {itemNoun.extraNote ? ` ${itemNoun.extraNote}` : ""}
                </p>
              </div>
              <div className="result-detail compare-detail pb-6">{renderDetail(selected)}</div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Compare the open saved CSV run in RunExplorer with another saved run of the same request. */
export function RunCompare({ run, onClose }: { run: Run; onClose: () => void }) {
  const [summaries, setSummaries] = useState<RunSummary[] | null>(null);
  const [baseId, setBaseId] = useState("");
  const [base, setBase] = useState<Run | null | undefined>(undefined);
  const [filter, setFilter] = useState<CompareFilter>("all");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    listRuns()
      .then((all) => live && setSummaries(all))
      .catch(() => live && setSummaries([]));
    return () => {
      live = false;
    };
  }, []);

  const choices = useMemo(() => (summaries ? compareChoices(run, summaries) : []), [summaries, run]);

  useEffect(() => {
    if (!baseId) setBaseId(defaultBaseline(choices, run.startedAt) ?? "");
  }, [choices, baseId, run.startedAt]);

  useEffect(() => {
    if (!baseId) {
      setBase(undefined);
      return;
    }
    let live = true;
    setBase(undefined);
    getRun(baseId)
      .then((r) => live && setBase(r ?? null))
      .catch(() => live && setBase(null));
    return () => {
      live = false;
    };
  }, [baseId]);

  const comparison = useMemo(() => (base ? compareRuns(base, run) : null), [base, run]);
  const rows = useMemo(
    () =>
      comparison
        ? filterChanges(comparison.changes, filter).map((c): RowChange & CompareRow => ({
            ...c,
            label: String(c.index + 1),
          }))
        : [],
    [comparison, filter],
  );

  useEffect(() => {
    setSelectedKey(rows[0]?.key ?? null);
  }, [comparison, filter]);

  // Kept while the runs are the same ones: the table goes back to the top when this changes.
  const shownComparison = useMemo(
    () => comparison && { ...comparison, changes: comparison.changes.map((c) => ({ ...c, label: String(c.index + 1) })) },
    [comparison],
  );

  const sameChoices = choices.filter((c) => c.sameRequest);
  const csvChoices = choices.filter((c) => !c.sameRequest);

  return (
    <CompareShell
      sectionClass="explorer run-compare"
      backLabel="Back to run"
      onClose={onClose}
      titleSub={`${run.requestName} · this run: ${formatDateTime(run.startedAt)}`}
      picker={
        summaries === null ? (
          <p className="muted">Loading saved runs…</p>
        ) : choices.length === 0 ? (
          <p className="muted" role="status">
            There is no other saved run of this request to compare with. Send its rows again, then come back here. Saved runs with the same CSV file name also qualify.
          </p>
        ) : (
          <div className="compare-pick">
            <Label htmlFor="compare-base" className="text-xs font-medium text-foreground">Compare this run with</Label>
            <Select value={baseId} onValueChange={setBaseId}>
              <SelectTrigger id="compare-base" size="sm" className="w-auto min-w-[260px] max-w-[460px]">
                <SelectValue placeholder="Choose a baseline run" />
              </SelectTrigger>
              <SelectContent>
                {sameChoices.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Same request</SelectLabel>
                    {sameChoices.map((c) => (
                      <SelectItem key={c.run.id} value={c.run.id}>
                        {runLabel(c.run)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {sameChoices.length > 0 && csvChoices.length > 0 && <SelectSeparator />}
                {csvChoices.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Different request, same CSV file</SelectLabel>
                    {csvChoices.map((c) => (
                      <SelectItem key={c.run.id} value={c.run.id}>
                        {c.run.requestName} · {runLabel(c.run)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
            <span className="compare-pick-note muted small">Baseline is the chosen run. Regressions are rows that got worse in this run.</span>
          </div>
        )
      }
      loadingBase={
        <>
          {baseId && base === undefined && <p className="muted">Loading run…</p>}
          {base === null && <p className="muted">That run could not be loaded. It may have been removed.</p>}
        </>
      }
      comparison={shownComparison}
      shown={rows}
      filter={filter}
      filterName="compare-filter"
      onFilterChange={setFilter}
      selectedKey={selectedKey}
      onSelectKey={setSelectedKey}
      itemNoun={{
        singular: "row",
        plural: "rows",
        column: "Row",
        newLabel: "New row",
        changedLabel: "Status changed",
        extraNote: "Slower means at least 50% and 100 ms longer.",
      }}
      renderDetail={(change) =>
        change ? (
          <>
            <h3 className="compare-detail-title">Row {change.index + 1}</h3>
            <BodyDiff
              baseBody={change.base?.outcome.ok ? change.base.outcome.response.body : null}
              currentBody={change.current?.outcome.ok ? change.current.outcome.response.body : null}
              truncated={Boolean(change.base && isTruncated(change.base)) || Boolean(change.current && isTruncated(change.current))}
              fallbackNote="Compare the bodies in the Response tabs below."
            />
            <div className="compare-sides">
              <div aria-label="Baseline run">
                <h4>Baseline</h4>
                {change.base ? <CallDetail key={`b${change.index}`} entry={change.base} /> : <p className="muted small">No result was recorded for this row in the baseline run.</p>}
              </div>
              <div aria-label="This run">
                <h4>This run</h4>
                {change.current ? <CallDetail key={`c${change.index}`} entry={change.current} /> : <p className="muted small">No result was recorded for this row in this run.</p>}
              </div>
            </div>
          </>
        ) : (
          <p className="muted small">Select a row to see both calls side by side.</p>
        )
      }
    />
  );
}

/** Multi-kind compare view used by the Runs page for Send, CSV, Suite, Flow, and Lookup runs. */
export function RunCompareView({ current, onClose }: { current: SavedRun; onClose: () => void }) {
  const mask = currentMasker();
  const backRef = useRef<HTMLButtonElement>(null);
  const [choices, setChoices] = useState<StoredRun[] | null>(null);
  const [baseId, setBaseId] = useState("");
  const [base, setBase] = useState<SavedRun | null | undefined>(undefined);
  const [filter, setFilter] = useState<CompareFilter>("all");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    backRef.current?.focus();
  }, []);

  useEffect(() => {
    let live = true;
    listRunsForItem(current.run.summary, 100)
      .then((all) => {
        if (!live) return;
        const others = all.filter((r) => r.id !== current.run.id);
        setChoices(others);
        const earlier = others.filter((r) => r.startedAt < current.run.startedAt);
        const pick = earlier.find((r) => verdictOf(r.summary) === "passed") ?? earlier[0] ?? others[0];
        setBaseId(pick?.id ?? "");
      })
      .catch(() => live && setChoices([]));
    return () => {
      live = false;
    };
  }, [current]);

  useEffect(() => {
    if (!baseId) {
      setBase(undefined);
      return;
    }
    let live = true;
    setBase(undefined);
    readRun(baseId)
      .then((r) => live && setBase(r ?? null))
      .catch(() => live && setBase(null));
    return () => {
      live = false;
    };
  }, [baseId]);

  const comparison = useMemo(() => (base ? compareAnyRuns(base, current) : null), [base, current]);
  const shown = useMemo(() => (comparison ? filterItemChanges(comparison.changes, filter) : []), [comparison, filter]);

  useEffect(() => {
    setSelectedKey(shown[0]?.key ?? null);
  }, [comparison, filter]);

  return (
    <CompareShell<ItemChange>
      sectionClass="explorer run-compare runs-subview"
      backLabel="Back to runs"
      backRef={backRef}
      onClose={onClose}
      titleSub={`${mask(current.run.summary.subject.name || "(unnamed)")} · this run: ${formatDateTime(current.run.summary.startedAt)}`}
      picker={
        choices === null ? (
          <p className="muted">Loading saved runs…</p>
        ) : choices.length === 0 ? (
          <p className="muted" role="status">
            There is no other saved run of this item to compare with. Run it again, then come back here.
          </p>
        ) : (
          <div className="compare-pick">
            <Label htmlFor="runs-compare-base" className="text-xs font-medium text-foreground">Compare this run with</Label>
            <Select value={baseId} onValueChange={setBaseId}>
              <SelectTrigger id="runs-compare-base" size="sm" className="w-auto min-w-[260px] max-w-[460px]">
                <SelectValue placeholder="Choose a baseline run" />
              </SelectTrigger>
              <SelectContent>
                {choices.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {choiceLabel(r)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="compare-pick-note muted small">Baseline is the chosen run. Regressions got worse in this run.</span>
          </div>
        )
      }
      loadingBase={
        <>
          {baseId && base === undefined && <p className="muted">Loading baseline run…</p>}
          {base === null && <p className="muted">That run could not be loaded. It may have been removed.</p>}
        </>
      }
      comparison={comparison}
      shown={shown}
      filter={filter}
      filterName="runs-compare-filter"
      onFilterChange={setFilter}
      selectedKey={selectedKey}
      onSelectKey={setSelectedKey}
      itemNoun={{ singular: "item", plural: "items", column: "Item", newLabel: "New", changedLabel: "Changed" }}
      renderDetail={(change) =>
        change ? (
          <>
            <h3 className="compare-detail-title">{mask(change.label)}</h3>
            <BodyDiff
              baseBody={change.base?.body ?? null}
              currentBody={change.current?.body ?? null}
              truncated={Boolean(change.base?.truncated || change.current?.truncated)}
              fallbackNote="Compare the bodies below."
            />
            <div className="runs-compare-bodies pb-6">
              <div className="runs-compare-body-box">
                <h4>Baseline ({change.baseStatus || "none"})</h4>
                <pre>{change.base?.body ? formatCompareBody(mask(change.base.body)).slice(0, 6000) : "(no response body)"}</pre>
              </div>
              <div className="runs-compare-body-box">
                <h4>This run ({change.currentStatus || "none"})</h4>
                <pre>{change.current?.body ? formatCompareBody(mask(change.current.body)).slice(0, 6000) : "(no response body)"}</pre>
              </div>
            </div>
          </>
        ) : (
          <p className="muted small">Select an item to inspect both sides.</p>
        )
      }
    />
  );
}
