import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { caseRunsLabel } from "../../lib/testing/plan";
import { iterationText } from "../../lib/testing/caseStatus";
import type { SuiteView } from "../../lib/runs/jobs/suite";
import { CaseResultView } from "./CaseResultView";
import { ResultRow } from "./ResultRow";
import { Mark, ArrowRightIcon } from "../shell/Icons";

export type LiveRunState = SuiteView;

const SHOWN = 300;

function elapsed(ms: number): string {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
}

/** Progress and results of the run in progress (or the one that just finished). */
export function LiveRun({ live, onOpenReport, compact = false }: { live: LiveRunState; onOpenReport: (runId: string) => void; compact?: boolean }) {
  const [now, setNow] = useState(Date.now());
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => {
    if (!live.running) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [live.running]);

  const done = live.results.length;
  const failed = live.results.filter((r) => !r.passed).length;
  const pct = live.planned ? Math.min(100, Math.round((done / live.planned) * 100)) : 0;
  const recent = live.results.slice(-SHOWN).reverse();
  const picked = selected !== null ? live.results[selected] : null;

  if (compact) {
    const latest = live.results.slice(-6).reverse();
    return (
      <div className="live-run compact">
        <div className="last-run-big">
          <span className={`mono big-num ${failed ? "tone-bad" : "tone-ok"}`}>{done - failed}</span>
          <span className="muted">
            passed of {caseRunsLabel(done)} done · {live.planned} planned
          </span>
        </div>
        <div className="progress-bar">
          <div className={`progress-fill ${failed ? "has-failures" : ""}`} style={{ transform: `scaleX(${Math.min(1, Math.max(0, pct / 100))})` }} />
        </div>
        <div className="progress-stats small">
          <Badge variant={failed ? "destructive" : "outline"} className={cn("rounded-sm px-1.5 py-0 text-[11px]", failed && "status bad")}>
            {failed} failed
          </Badge>
          <span className="muted">{elapsed((live.finishedAt ?? now) - live.startedAt)}</span>
          {!live.running && live.end && <span>{live.end === "cancelled" ? "Stopped" : live.end === "stopped-on-failure" ? "Stopped after a failure" : "Finished"}</span>}
        </div>
        {latest.length > 0 && (
          <ul className="live-recent small">
            {latest.map((r, i) => (
              <li key={i} className={r.passed ? "ok" : "bad"}>
                <span className="check-mark"><Mark glyph={r.passed ? "✓" : "✕"} /></span>
                <span className="live-recent-name">{r.caseName}</span>
                <span className="muted mono">{iterationText(r)}</span>
              </li>
            ))}
          </ul>
        )}
        {live.runId && (
          <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => onOpenReport(live.runId!)}>
            Open report <ArrowRightIcon size={12} label="→" />
          </Button>
        )}
        {live.saveError && (
          <Alert variant="warning" className="py-1.5">
            <AlertDescription className="text-xs">Could not save the run: {live.saveError}</AlertDescription>
          </Alert>
        )}
      </div>
    );
  }

  return (
    <div className="live-run">
      <div className="progress-bar">
        <div className={`progress-fill ${failed ? "has-failures" : ""}`} style={{ transform: `scaleX(${Math.min(1, Math.max(0, pct / 100))})` }} />
      </div>
      <div className="progress-stats small">
        <span>
          {done} / {caseRunsLabel(live.planned)}
        </span>
        <Badge variant="success" className="rounded-sm px-1.5 py-0 text-[11px] status ok">{done - failed} passed</Badge>
        <Badge variant={failed ? "destructive" : "outline"} className={cn("rounded-sm px-1.5 py-0 text-[11px]", failed && "status bad")}>
          {failed} failed
        </Badge>
        <span className="muted">{elapsed((live.finishedAt ?? now) - live.startedAt)}</span>
        {!live.running && live.end && (
          <span>{live.end === "cancelled" ? "Stopped" : live.end === "stopped-on-failure" ? "Stopped after a failure" : "Finished"}</span>
        )}
        {live.runId && (
          <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => onOpenReport(live.runId!)}>
            Open report <ArrowRightIcon size={12} label="→" />
          </Button>
        )}
        {live.saveError && (
          <Alert variant="warning" className="py-1.5">
            <AlertDescription className="text-xs">Could not save the run: {live.saveError}</AlertDescription>
          </Alert>
        )}
      </div>
      <div className="live-body">
        <div className="results-scroll rounded-md border border-border">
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
              {recent.map((r) => {
                const index = live.results.indexOf(r);
                return <ResultRow key={index} result={r} selected={selected === index} onSelect={() => setSelected(index)} />;
              })}
            </TableBody>
          </Table>
          {done === 0 && <p className="muted small pad">{live.running ? "Waiting for the first case…" : "No cases ran."}</p>}
          {done > SHOWN && <p className="muted small pad">Showing the latest {SHOWN}. The report has every case.</p>}
        </div>
        <div className="result-detail">{picked ? <CaseResultView key={selected} result={picked} /> : <p className="muted small pad">Select a case to see its details.</p>}</div>
      </div>
    </div>
  );
}
