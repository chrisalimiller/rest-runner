import { failureCheckNames } from "./testReport";
import type { CaseResult } from "./types";

export type ReportSelection = { caseId: string; check?: string } | null;

export function reportSelection(caseId?: string, check?: string): ReportSelection {
  return caseId ? { caseId, check } : null;
}

export function toggleReportCase(selection: ReportSelection, caseId: string): ReportSelection {
  return selection?.caseId === caseId ? null : reportSelection(caseId);
}

export function clearReportCheck(selection: ReportSelection): ReportSelection {
  return reportSelection(selection?.caseId);
}

export function matchesReportSelection(result: CaseResult, selection: ReportSelection): boolean {
  return !selection || (
    result.caseId === selection.caseId &&
    (!selection.check || failureCheckNames(result).includes(selection.check))
  );
}
