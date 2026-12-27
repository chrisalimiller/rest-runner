import { useEffect, useMemo, useRef, useState } from "react";
import { formatDateTime, statusClass } from "../../lib/format";
import { compareAnyRuns, diffJson, filterItemChanges, type CompareFilter, type Delta, type ItemChange } from "../../lib/runCompare";
import { verdictOf, type StoredRun } from "../../lib/runs/record";
import { listRunsForItem, readRun, type SavedRun } from "../../lib/runs/runStore";
import { currentMasker } from "../../lib/secrets";
import { ArrowLeftIcon } from "../shell/Icons";
import "../runCompare.css";

interface Props {
  current: SavedRun;
  onClose: () => void;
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
        {d.delta === 0 ? "no change" : `${sign}${Math.abs(d.delta)}${unit}`}{" "}
        <span className="muted">(was {d.base}{unit})</span>
      </span>
    </>
  );
}

function statusPill(label: string) {
  if (!label) return <span className="muted">none</span>;
  const n = Number(label);
  const cls = Number.isFinite(n) && n > 0 ? statusClass(n) : /fail|error|not sent/i.test(label) ? "bad" : /pass/i.test(label) ? "ok" : "";
  return <span className={`status ${cls}`}>{label}</span>;
}

function BodyDiffView({ change }: { change: ItemChange }) {
  const mask = currentMasker();
  const baseBody = change.base?.body ?? null;
  const curBody = change.current?.body ?? null;
  if (baseBody === null || curBody === null) return null;
  if (change.base?.truncated || change.current?.truncated) {
    return <p className="small muted">A saved response was cut short, so the body difference is not shown.</p>;
  }
  const d = diffJson(mask(baseBody), mask(curBody));
  if (!d.ok) {
    return <p className="small muted">{d.reason}</p>;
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

function choiceLabel(r: StoredRun): string {
  const { summary } = r;
  const env = summary.environment.environmentName ? ` · ${summary.environment.environmentName}` : "";
  return `${formatDateTime(summary.startedAt)}${env} · ${summary.counts.passed} passed, ${summary.counts.failed} failed`;
}

/** Multi-kind compare view for Send, CSV, Suite, Flow, and Lookup runs. */
export function RunCompareView({ current, onClose }: Props) {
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
        // Prefer the newest earlier passed run, else newest earlier run, else first available.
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

  const change = shown.find((c) => c.key === selectedKey) ?? null;

  const onTableKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const idx = shown.findIndex((c) => c.key === selectedKey);
    const next = shown[Math.max(0, Math.min(shown.length - 1, idx + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) setSelectedKey(next.key);
  };

  return (
    <section className="explorer run-compare runs-subview" aria-label="Compare runs">
      <div className="explorer-head">
        <div>
          <button ref={backRef} type="button" className="link-btn" onClick={onClose}>
            <ArrowLeftIcon label="←" /> Back to runs
          </button>
          <h2>Compare runs</h2>
          <p className="muted small">
            {current.run.summary.subject.name || "(unnamed)"} · this run: {formatDateTime(current.run.summary.startedAt)}
          </p>
        </div>
      </div>

      {choices === null ? (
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
      )}

      {baseId && base === undefined && <p className="muted">Loading baseline run…</p>}
      {base === null && <p className="muted">That run could not be loaded. It may have been removed.</p>}

      {comparison && base && (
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
              <strong>No differences.</strong> All {comparison.compared} matched {comparison.compared === 1 ? "item has" : "items have"} the same status and similar timing.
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
                      <input type="radio" name="runs-compare-filter" checked={filter === f} onChange={() => setFilter(f)} />
                      {label}
                    </label>
                  ))}
                </div>
                <div className="results-scroll" tabIndex={0} onKeyDown={onTableKeyDown} aria-label="Changed items. Use up and down arrows to move.">
                  <table className="results compare-table">
                    <caption className="sr-only">Items that changed between the two runs</caption>
                    <thead>
                      <tr>
                        <th scope="col">Item</th>
                        <th scope="col">Before</th>
                        <th scope="col">After</th>
                        <th scope="col">Time</th>
                        <th scope="col">Change</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((c) => (
                        <tr
                          key={c.key}
                          className={selectedKey === c.key ? "selected" : ""}
                          aria-selected={selectedKey === c.key}
                          onClick={() => setSelectedKey(c.key)}
                        >
                          <td>{c.label}</td>
                          <td>{statusPill(c.baseStatus)}</td>
                          <td>{statusPill(c.currentStatus)}</td>
                          <td className="mono">{c.baseMs === null || c.currentMs === null ? "" : `${c.baseMs} → ${c.currentMs} ms`}</td>
                          <td>
                            <span className={`pill ${c.regression ? "bad" : c.fix ? "ok" : ""}`}>
                              {c.onlyIn === "base"
                                ? "Not in this run"
                                : c.onlyIn === "current"
                                  ? "New"
                                  : c.regression
                                    ? "Regression"
                                    : c.fix
                                      ? "Fix"
                                      : c.slower
                                        ? "Slower"
                                        : c.faster
                                          ? "Faster"
                                          : "Changed"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {shown.length === 0 && <p className="muted small pad">No items match this filter.</p>}
                </div>
                <p className="small muted">
                  {comparison.unchanged} of {comparison.compared} matched {comparison.compared === 1 ? "item" : "items"} unchanged.
                </p>
              </div>
              <div className="result-detail compare-detail">
                {change ? (
                  <>
                    <h3 className="compare-detail-title">{change.label}</h3>
                    <BodyDiffView change={change} />
                    <div className="runs-compare-bodies">
                      <div className="runs-compare-body-box">
                        <h4>Baseline ({change.baseStatus || "none"})</h4>
                        <pre>{change.base?.body ? mask(change.base.body.slice(0, 4000)) : "(no response body)"}</pre>
                      </div>
                      <div className="runs-compare-body-box">
                        <h4>This run ({change.currentStatus || "none"})</h4>
                        <pre>{change.current?.body ? mask(change.current.body.slice(0, 4000)) : "(no response body)"}</pre>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="muted small">Select an item to inspect both sides.</p>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
