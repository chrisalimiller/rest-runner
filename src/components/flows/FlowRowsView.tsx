import { useMemo, useState } from "react";
import { alignCells, cellDisplay, displayLabels } from "../../lib/capture";
import { currentMasker } from "../../lib/secrets";
import { formatMs } from "../../lib/earlierSends";
import { singleCall, stepResultLabel } from "../../lib/flows/flowReport";
import { filterRows, loopForStep, loopSteps, rowTiles, stepsForRow, type RowFilter } from "../../lib/flows/rowsView";
import type { FlowStep, RowOutcome } from "../../lib/flows/types";
import { Collapse } from "../Collapse";
import { CaseResultView } from "../testing/CaseResultView";
import { Mark } from "../shell/Icons";

interface Props {
  steps: FlowStep[];
  /** The step selected elsewhere; its innermost loop is shown first. */
  selectedStep?: number | null;
  /** Opens a step's full test report, for steps with several calls. */
  onOpenChild?: (stepIndex: number) => void;
  /** Runs the flow again with this Loop limited to these rows. Missing hides the button. */
  onRerunFailed?: (loopNodeId: string, rows: number[]) => void;
  /** Why the button is off (for example, the flow is running). */
  rerunOff?: string;
}

const MARK = { passed: "✓", failed: "✕", skipped: "↷" } as const;
const TONE = { passed: "ok", failed: "bad", skipped: "warn" } as const;

function loopName(l: FlowStep): string {
  return [l.label, l.branch ? `branch ${l.branch}` : "", l.row !== undefined ? `row ${l.row + 1}` : ""].filter(Boolean).join(" · ");
}

function RowStep({ step, onOpenChild }: { step: FlowStep; onOpenChild?: (i: number) => void }) {
  const [open, setOpen] = useState(false);
  const call = singleCall(step);
  const expandable = !!step.child;
  const mark = step.status === "failed" ? "✕" : step.status === "cancelled" ? "■" : "✓";
  return (
    <li className={`rows-step st-${step.status}`}>
      <button className="rows-step-head" onClick={() => expandable && setOpen((o) => !o)} aria-expanded={expandable ? open : undefined} disabled={!expandable}>
        <span className={`flow-step-mark st-${step.status}`}><Mark glyph={mark} /></span>
        <span className="flow-step-name">{step.label}</span>
        <span className="muted small">{stepResultLabel(step)}</span>
        <span className="muted mono small">{formatMs(step.durationMs)}</span>
      </button>
      {step.child && (
        <Collapse open={open}>
        <div className="rows-step-body">
          {call ? (
            <CaseResultView key={step.index} result={call} title={call.caseName} initialTab={call.passed ? "response" : "checks"} />
          ) : step.child.results.length === 0 ? (
            <p className="muted small">The request was not sent.</p>
          ) : (
            <p className="small">
              {step.child.passed} of {step.child.completed} case run{step.child.completed === 1 ? "" : "s"} passed.{" "}
              {onOpenChild && (
                <button className="link-btn" onClick={() => onOpenChild(step.index)}>
                  Open full report
                </button>
              )}
            </p>
          )}
        </div>
        </Collapse>
      )}
    </li>
  );
}

/** The rows of a Loop over CSV: tiles, a filtered row table, and the steps (with their calls) of the picked row. */
export function FlowRowsView({ steps, selectedStep, onOpenChild, onRerunFailed, rerunOff }: Props) {
  const loops = useMemo(() => loopSteps(steps), [steps]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [filter, setFilter] = useState<RowFilter>("all");
  const [row, setRow] = useState<number | null>(null);

  const fromSelection = selectedStep != null ? loopForStep(steps, selectedStep) : undefined;
  const loop = loops.find((l) => l.index === chosen) ?? fromSelection ?? loops[0];
  if (!loop) return <p className="muted small">No Loop over CSV ran rows yet.</p>;

  const outcomes = loop.rowOutcomes ?? [];
  const t = rowTiles(loop);
  const shown = filterRows(outcomes, filter);
  const picked: RowOutcome | undefined = outcomes.find((o) => o.row === row) ?? outcomes.find((o) => o.result === "failed") ?? outcomes[0];
  const rowSteps = picked ? stepsForRow(steps, loop, picked) : [];
  const dur = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
  const notPassed = t.failed + t.skipped;
  const captured = loop.capture?.columns ?? [];
  const capturedLabels = displayLabels(captured);
  const mask = currentMasker();

  return (
    <div className="flow-rows">
      {loops.length > 1 && (
        <label className="small flow-rows-pick">
          Loop{" "}
          <select
            value={loop.index}
            onChange={(e) => {
              setChosen(Number(e.target.value));
              setRow(null);
            }}
          >
            {loops.map((l) => (
              <option key={l.index} value={l.index}>
                {loopName(l)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flow-rows-tiles">
        <div className="stat">
          <b>{t.rows}</b>
          <span>rows</span>
        </div>
        <div className="stat">
          <b className="status ok">{t.passed}</b>
          <span>passed</span>
        </div>
        <div className="stat">
          <b className={t.skipped ? "status warn" : ""}>{t.skipped}</b>
          <span>skipped</span>
        </div>
        <div className="stat">
          <b className={t.failed ? "status bad" : ""}>{t.failed}</b>
          <span>failed</span>
        </div>
        <div className="stat">
          <b>{dur(t.elapsedMs)}</b>
          <span>elapsed</span>
        </div>
        <div className="stat">
          <b>{dur(t.averageMs)}</b>
          <span>average</span>
        </div>
      </div>
      {onRerunFailed && t.failed > 0 && loop.row === undefined && (
        <div className="flow-rows-rerun">
          <button
            className="secondary"
            disabled={!!rerunOff}
            title={rerunOff ?? "Runs the flow again with fresh variables. This loop runs only the failed rows."}
            onClick={() => onRerunFailed(loop.nodeId, outcomes.filter((o) => o.result === "failed").map((o) => o.row))}
          >
            Re-run {t.failed} failed row{t.failed === 1 ? "" : "s"}
          </button>
          <span className="muted small">{rerunOff ?? "Runs the whole flow again, fresh variables."}</span>
        </div>
      )}
      <div className="results-toolbar flow-rows-filter">
        <label className="radio">
          <input type="radio" checked={filter === "all"} onChange={() => setFilter("all")} />
          All ({t.rows})
        </label>
        <label className="radio">
          <input type="radio" checked={filter === "not-passed"} onChange={() => setFilter("not-passed")} />
          Failed + skipped ({notPassed})
        </label>
        <label className="radio">
          <input type="radio" checked={filter === "failed"} onChange={() => setFilter("failed")} />
          Failed ({t.failed})
        </label>
      </div>
      <div className="flow-rows-table">
        <table className="results">
          <thead>
            <tr>
              <th>Row</th>
              <th>Result</th>
              <th>Time</th>
              <th>Reason</th>
              {captured.map((c, i) => (
                <th key={c.ruleId} title={c.path}>
                  {capturedLabels[i]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((o) => (
              <tr key={o.row} className={picked?.row === o.row ? "selected" : ""} onClick={() => setRow(o.row)}>
                <td className="muted">{o.row + 1}</td>
                <td className={`status ${TONE[o.result]}`}>
                  <Mark glyph={MARK[o.result]} /> {o.result}
                </td>
                <td className="muted">{formatMs(o.durationMs)}</td>
                <td className="small">{o.reason ?? ""}</td>
                {alignCells(captured, o.captures).map((c, i) => {
                  const d = cellDisplay(c);
                  return (
                    <td key={captured[i].ruleId} className={`capture-cell cap-${d.tone}`} title={mask(d.text)}>
                      {mask(d.text)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="muted small pad">No rows match.</p>}
      </div>
      {picked && (
        <div className="flow-rows-detail">
          <h4 className="section-title">
            Row {picked.row + 1} <span className="muted">· {picked.result}{picked.reason ? ` · ${picked.reason}` : ""}</span>
          </h4>
          {rowSteps.length === 0 ? (
            <p className="muted small">No steps ran for this row.</p>
          ) : (
            <ol className="rows-steps">
              {rowSteps.map((s) => (
                <RowStep key={s.index} step={s} onOpenChild={onOpenChild} />
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
