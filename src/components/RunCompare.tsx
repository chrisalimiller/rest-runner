import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { ArrowLeftIcon } from "./shell/Icons";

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

function statusCell(label: string) {
  if (!label) return <span className="muted">none</span>;
  const n = Number(label);
  const cls = Number.isFinite(n) && n > 0 ? statusClass(n) : /error|not sent|failed|stopped/i.test(label) ? "bad" : "";
  return <span className={`status ${cls}`}>{label}</span>;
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
    <div className="body-diff">
      <table className="kv readonly" aria-label="Changed JSON fields">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Before</th>
            <th scope="col">After</th>
          </tr>
        </thead>
        <tbody>
          {d.changes.map((x) => (
            <tr key={x.path}>
              <td className="mono">{x.path}</td>
              <td className={`mono ${x.kind === "added" ? "muted" : ""}`}>{x.kind === "added" ? "absent" : x.before}</td>
              <td className={`mono ${x.kind === "removed" ? "muted" : ""}`}>{x.kind === "removed" ? "absent" : x.after}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {d.capped && <p className="small muted">Showing the first {d.changes.length} changed fields.</p>}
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
          <button ref={backRef} type="button" className="link-btn" onClick={onClose}>
            <ArrowLeftIcon label="←" /> {backLabel}
          </button>
          <h2>Compare runs</h2>
          <p className="muted small">{titleSub}</p>
        </div>
      </div>

      {picker}
      {loadingBase}

      {comparison && (
        <>
          {comparison.warnings.length > 0 && (
            <ul className="compare-warnings small" aria-label="Things to know about this comparison">
              {comparison.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}

          <div className="stat-cards compare-stats" role="group" aria-label="Summary of differences">
            <div className="stat">
              <DeltaValue d={comparison.summary.passed} lowerIsBetter={false} />
              <span>passed</span>
            </div>
            <div className="stat">
              <DeltaValue d={comparison.summary.failed} lowerIsBetter />
              <span>failed</span>
            </div>
            <div className="stat">
              <DeltaValue d={comparison.summary.avgMs} unit=" ms" lowerIsBetter />
              <span>average</span>
            </div>
            <div className="stat">
              <DeltaValue d={comparison.summary.p50Ms} unit=" ms" lowerIsBetter />
              <span>median</span>
            </div>
            <div className="stat">
              <DeltaValue d={comparison.summary.p95Ms} unit=" ms" lowerIsBetter />
              <span>95th percentile</span>
            </div>
          </div>

          {comparison.changes.length === 0 ? (
            <p className="compare-empty" role="status">
              <strong>No differences.</strong> All {comparison.compared} matched{" "}
              {comparison.compared === 1 ? `${itemNoun.singular} has` : `${itemNoun.plural} have`} the same status class and similar timing.
            </p>
          ) : (
            <div className="explorer-body compare-body">
              <div className="results-list">
                <div className="results-toolbar" role="radiogroup" aria-label="Filter changes">
                  {(
                    [
                      ["all", `All changes (${comparison.changes.length})`],
                      ["regressions", `Regressions (${comparison.counts.regressions})`],
                      ["fixes", `Fixes (${comparison.counts.fixes})`],
                      ["slower", `Slower (${comparison.counts.slower})`],
                    ] as const
                  ).map(([f, label]) => (
                    <label key={f} className="radio">
                      <input type="radio" name={filterName} checked={filter === f} onChange={() => onFilterChange(f)} />
                      {label}
                    </label>
                  ))}
                </div>
                <div
                  ref={scrollRef}
                  className="results-scroll"
                  tabIndex={0}
                  onScroll={handleScroll}
                  onKeyDown={onTableKeyDown}
                  aria-label={`Changed ${itemNoun.plural}. Use the up and down arrow keys to move between ${itemNoun.plural}.`}
                >
                  <table className="results compare-table" aria-rowcount={shown.length + 1}>
                    <caption className="sr-only">
                      {itemNoun.plural[0].toUpperCase() + itemNoun.plural.slice(1)} that changed between the two runs
                    </caption>
                    <thead>
                      <tr aria-rowindex={1}>
                        <th scope="col">{itemNoun.column}</th>
                        <th scope="col">Before</th>
                        <th scope="col">After</th>
                        <th scope="col">Time</th>
                        <th scope="col">Change</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topPad > 0 && (
                        <tr className="compare-spacer" aria-hidden="true">
                          <td colSpan={5} style={{ height: `${topPad}px`, padding: 0, border: 0 }} />
                        </tr>
                      )}
                      {shown.slice(start, end).map((c, i) => (
                        <tr
                          key={c.key}
                          aria-rowindex={start + i + 2}
                          className={selectedKey === c.key ? "selected" : ""}
                          aria-selected={selectedKey === c.key}
                          style={{ height: `${COMPARE_ROW_H}px` }}
                          onClick={() => onSelectKey(c.key)}
                        >
                          <td>{currentMasker()(c.label)}</td>
                          <td>{statusCell(c.baseStatus)}</td>
                          <td>{statusCell(c.currentStatus)}</td>
                          <td className="mono">{c.baseMs === null || c.currentMs === null ? "" : `${c.baseMs} → ${c.currentMs} ms`}</td>
                          <td>
                            <span className={`pill ${c.regression ? "bad" : c.fix ? "ok" : ""}`}>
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
                            </span>
                            {c.slower && (c.regression || c.fix) && <span className="pill">Slower</span>}
                          </td>
                        </tr>
                      ))}
                      {bottomPad > 0 && (
                        <tr className="compare-spacer" aria-hidden="true">
                          <td colSpan={5} style={{ height: `${bottomPad}px`, padding: 0, border: 0 }} />
                        </tr>
                      )}
                    </tbody>
                  </table>
                  {shown.length === 0 && <p className="muted small pad">No {itemNoun.plural} match this filter.</p>}
                </div>
                <p className="small muted">
                  {comparison.unchanged} of {comparison.compared} matched {comparison.compared === 1 ? itemNoun.singular : itemNoun.plural} unchanged.
                  {itemNoun.extraNote ? ` ${itemNoun.extraNote}` : ""}
                </p>
              </div>
              <div className="result-detail compare-detail">{renderDetail(selected)}</div>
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
            key: String(c.index),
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
    () => comparison && { ...comparison, changes: comparison.changes.map((c) => ({ ...c, key: String(c.index), label: String(c.index + 1) })) },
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
            There is no other saved run of this request to compare with. Run the batch again, then come back here. Saved runs with the same CSV file name also qualify.
          </p>
        ) : (
          <div className="compare-pick">
            <label htmlFor="compare-base">Compare this run with</label>
            <select id="compare-base" value={baseId} onChange={(e) => setBaseId(e.target.value)}>
              {sameChoices.length > 0 && (
                <optgroup label="Same request">
                  {sameChoices.map((c) => (
                    <option key={c.run.id} value={c.run.id}>
                      {runLabel(c.run)}
                    </option>
                  ))}
                </optgroup>
              )}
              {csvChoices.length > 0 && (
                <optgroup label="Different request, same CSV file">
                  {csvChoices.map((c) => (
                    <option key={c.run.id} value={c.run.id}>
                      {c.run.requestName} · {runLabel(c.run)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <span className="muted small">Baseline is the chosen run. Regressions are rows that got worse in this run.</span>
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
            <label htmlFor="runs-compare-base">Compare this run with</label>
            <select id="runs-compare-base" value={baseId} onChange={(e) => setBaseId(e.target.value)}>
              {choices.map((r) => (
                <option key={r.id} value={r.id}>
                  {choiceLabel(r)}
                </option>
              ))}
            </select>
            <span className="muted small">Baseline is the chosen run. Regressions got worse in this run.</span>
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
            <div className="runs-compare-bodies">
              <div className="runs-compare-body-box">
                <h4>Baseline ({change.baseStatus || "none"})</h4>
                <pre>{change.base?.body ? mask(change.base.body).slice(0, 4000) : "(no response body)"}</pre>
              </div>
              <div className="runs-compare-body-box">
                <h4>This run ({change.currentStatus || "none"})</h4>
                <pre>{change.current?.body ? mask(change.current.body).slice(0, 4000) : "(no response body)"}</pre>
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
