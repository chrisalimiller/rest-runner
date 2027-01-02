import { Badge } from "@/components/ui/badge";
import { TableCell, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { statusClass } from "../../lib/format";
import { iterationText } from "../../lib/testing/caseStatus";
import { requestMs } from "../../lib/testing/testRun";
import type { CaseResult } from "../../lib/testing/types";
import { Mark, DotIcon } from "../shell/Icons";

export function resultStatus(r: CaseResult): { label: string; cls: string } {
  if (!r.outcome) return { label: "Not sent", cls: "bad" };
  if (!r.outcome.ok) return { label: "Error", cls: "bad" };
  return { label: String(r.outcome.response.status), cls: statusClass(r.outcome.response.status) };
}

/** One line in a results table: iteration, case, status, checks passed, time. */
export function ResultRow({ result: r, selected, onSelect }: { result: CaseResult; selected: boolean; onSelect: () => void }) {
  const s = resultStatus(r);
  const passedChecks = r.checks.filter((c) => c.passed).length;
  const firstFail = r.checks.find((c) => !c.passed);
  const variant = s.cls === "ok" ? "success" : s.cls === "warn" ? "warning" : "destructive";
  return (
    <TableRow
      data-state={selected ? "selected" : undefined}
      className={cn("cursor-pointer", selected && "selected", !r.passed && "failed")}
      onClick={onSelect}
    >
      <TableCell className="tabular-nums text-muted-foreground" title={r.rowIndex !== null ? `CSV row ${r.rowIndex + 1}${r.repeatIndex ? `, repeat ${r.repeatIndex + 1}` : ""}` : undefined}>
        {iterationText(r)}
        {r.notes.length > 0 && (
          <span className="note-dot" title={r.notes.join("\n")}>
            {" "}
            <DotIcon label="●" />
          </span>
        )}
      </TableCell>
      <TableCell className="url-cell" title={firstFail ? `${firstFail.name}${firstFail.message ? `: ${firstFail.message}` : ""}` : r.caseName}>
        <span className={`pass-mark ${r.passed ? "ok" : "bad"}`}><Mark glyph={r.passed ? "✓" : "✕"} /></span> {r.caseName}
      </TableCell>
      <TableCell>
        <Badge variant={variant} className={cn("rounded-sm px-1.5 py-0 font-mono text-[11px] status", s.cls)}>
          {s.label}
        </Badge>
      </TableCell>
      <TableCell className={cn("tabular-nums", passedChecks !== r.checks.length && "status bad")}>
        {passedChecks}/{r.checks.length}
      </TableCell>
      <TableCell className="font-mono text-xs tabular-nums text-muted-foreground">{requestMs(r)} ms</TableCell>
    </TableRow>
  );
}
