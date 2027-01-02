import { useMemo, useState } from "react";
import { RotateCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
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
      <Button
        variant="ghost"
        size="sm"
        className="rows-step-head h-auto w-full justify-start font-normal text-foreground"
        onClick={() => expandable && setOpen((o) => !o)}
        aria-expanded={expandable ? open : undefined}
        disabled={!expandable}
      >
        <span className={`flow-step-mark st-${step.status}`}><Mark glyph={mark} /></span>
        <span className="flow-step-name">{step.label}</span>
        <span className="muted small">{stepResultLabel(step)}</span>
        <span className="muted mono small">{formatMs(step.durationMs)}</span>
      </Button>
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
                <Button variant="link" size="xs" className="link-btn h-auto p-0" onClick={() => onOpenChild(step.index)}>
                  Open full report
                </Button>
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
        <div className="small flow-rows-pick flex items-center gap-2">
          <Label className="text-xs text-muted-foreground">Loop</Label>
          <Select
            value={String(loop.index)}
            onValueChange={(v) => {
              setChosen(Number(v));
              setRow(null);
            }}
          >
            <SelectTrigger size="sm" className="h-7 w-auto min-w-[160px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {loops.map((l) => (
                <SelectItem key={l.index} value={String(l.index)}>
                  {loopName(l)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="flow-rows-tiles">
        <Card className="stat gap-0.5 rounded-md border-border bg-card px-3 py-2 shadow-none">
          <b>{t.rows}</b>
          <span>rows</span>
        </Card>
        <Card className="stat gap-0.5 rounded-md border-border bg-card px-3 py-2 shadow-none">
          <b className="status ok">{t.passed}</b>
          <span>passed</span>
        </Card>
        <Card className="stat gap-0.5 rounded-md border-border bg-card px-3 py-2 shadow-none">
          <b className={t.skipped ? "status warn" : ""}>{t.skipped}</b>
          <span>skipped</span>
        </Card>
        <Card className="stat gap-0.5 rounded-md border-border bg-card px-3 py-2 shadow-none">
          <b className={t.failed ? "status bad" : ""}>{t.failed}</b>
          <span>failed</span>
        </Card>
        <Card className="stat gap-0.5 rounded-md border-border bg-card px-3 py-2 shadow-none">
          <b className="tabular-nums">{dur(t.elapsedMs)}</b>
          <span>elapsed</span>
        </Card>
        <Card className="stat gap-0.5 rounded-md border-border bg-card px-3 py-2 shadow-none">
          <b className="tabular-nums">{dur(t.averageMs)}</b>
          <span>average</span>
        </Card>
      </div>
      {onRerunFailed && t.failed > 0 && loop.row === undefined && (
        <div className="flow-rows-rerun flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            className="gap-1.5"
            disabled={!!rerunOff}
            title={rerunOff ?? "Runs the flow again with fresh variables. This loop runs only the failed rows."}
            onClick={() => onRerunFailed(loop.nodeId, outcomes.filter((o) => o.result === "failed").map((o) => o.row))}
          >
            <RotateCw className="size-3.5" />
            Re-run {t.failed} failed row{t.failed === 1 ? "" : "s"}
          </Button>
          <span className="muted small">{rerunOff ?? "Runs the whole flow again, fresh variables."}</span>
        </div>
      )}
      <RadioGroup
        value={filter}
        onValueChange={(v) => setFilter(v as RowFilter)}
        className="results-toolbar flow-rows-filter flex flex-wrap items-center gap-4"
      >
        <Label className="radio flex cursor-pointer items-center gap-1.5 text-xs font-normal text-foreground">
          <RadioGroupItem value="all" id="flow-rows-all" />
          All ({t.rows})
        </Label>
        <Label className="radio flex cursor-pointer items-center gap-1.5 text-xs font-normal text-foreground">
          <RadioGroupItem value="not-passed" id="flow-rows-not-passed" />
          Failed + skipped ({notPassed})
        </Label>
        <Label className="radio flex cursor-pointer items-center gap-1.5 text-xs font-normal text-foreground">
          <RadioGroupItem value="failed" id="flow-rows-failed" />
          Failed ({t.failed})
        </Label>
      </RadioGroup>
      <div className="flow-rows-table overflow-hidden rounded-md border border-border">
        <Table className="results text-xs">
          <TableHeader>
            <TableRow>
              <TableHead className="h-7 px-2.5">Row</TableHead>
              <TableHead className="h-7 px-2.5">Result</TableHead>
              <TableHead className="h-7 px-2.5">Time</TableHead>
              <TableHead className="h-7 px-2.5">Reason</TableHead>
              {captured.map((c, i) => (
                <TableHead key={c.ruleId} className="h-7 px-2.5" title={c.path}>
                  {capturedLabels[i]}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((o) => (
              <TableRow
                key={o.row}
                data-state={picked?.row === o.row ? "selected" : undefined}
                className={cn("cursor-pointer", picked?.row === o.row && "selected")}
                onClick={() => setRow(o.row)}
              >
                <TableCell className="muted px-2.5 py-1.5 tabular-nums">{o.row + 1}</TableCell>
                <TableCell className={cn("px-2.5 py-1.5", `status ${TONE[o.result]}`)}>
                  <Badge variant={o.result === "passed" ? "success" : o.result === "failed" ? "destructive" : "warning"} className="gap-1 px-1.5 py-0 text-[10px]">
                    <Mark glyph={MARK[o.result]} size={10} /> {o.result}
                  </Badge>
                </TableCell>
                <TableCell className="muted px-2.5 py-1.5 tabular-nums">{formatMs(o.durationMs)}</TableCell>
                <TableCell className="small px-2.5 py-1.5">{o.reason ?? ""}</TableCell>
                {alignCells(captured, o.captures).map((c, i) => {
                  const d = cellDisplay(c);
                  return (
                    <TableCell key={captured[i].ruleId} className={`capture-cell cap-${d.tone} px-2.5 py-1.5`} title={mask(d.text)}>
                      {mask(d.text)}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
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
