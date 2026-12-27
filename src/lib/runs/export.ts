import { requestToCurl } from "../curl";
import { captureLoops, flowReportFileName, toFlowCaptureCsv, toFlowCsvReport, toFlowHtmlReport } from "../flows/flowReport";
import { joinSteps } from "../flows/flowRunStore";
import type { FlowPart, FlowRun } from "../flows/types";
import type { LibraryState } from "../library/libraryStore";
import { reportFileName, toCsvReport, toHtmlReport } from "../report";
import { cutRun, type Run, type RunEntry } from "../run";
import { maskSecrets, SECRET_MASK } from "../secrets";
import { requestFinder } from "../testing/caseRequest";
import { testReportFileName, toTestCsvReport, toTestHtmlReport } from "../testing/testReport";
import { buildTestRun, sortResults, type TestRun } from "../testing/testRun";
import type { CaseResult } from "../testing/types";
import { restoreBodies } from "../tools/lookupStore";
import { snapshotFileName, toToolSnapshot } from "../tools/snapshot";
import type { CallResult, LookupRecord } from "../tools/types";
import type { SavedRun } from "./runStore";

export interface RunExportResult {
  filename?: string;
  content: string;
  description?: string;
  ext?: string;
}

export interface RunExportOption {
  id: string;
  label: string;
  kind: "file" | "copy";
  disabled?: boolean;
  reason?: string;
  run: () => Promise<RunExportResult>;
}

function safeStem(name: string, fallback: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, " ").trim() || fallback;
}

/** Rebuilds the full `Run` object from a saved CSV run record. */
export function materializeCsvRun(saved: SavedRun): Run | null {
  if (saved.head.kind !== "csv") return null;
  const entries = [...(saved.items as RunEntry[])]
    .map((entry) =>
      entry.withheld
        ? { ...entry, vars: { ...entry.vars, ...Object.fromEntries(entry.withheld.map((n) => [n, SECRET_MASK])) } }
        : entry,
    )
    .sort((a, b) => a.index - b.index);
  const run: Run = { ...saved.head.run, entries };
  const { state } = saved.run.summary;
  return state.at === "broken" && !run.error ? cutRun(run, state.finishedAt, state.error) : run;
}

/** Rebuilds the full `TestRun` object from a saved suite run record. */
export function materializeSuiteRun(saved: SavedRun): TestRun | null {
  if (saved.head.kind !== "suite") return null;
  const run: TestRun = { ...saved.head.run, results: saved.items as CaseResult[] };
  const { state } = saved.run.summary;
  return state.at === "broken"
    ? buildTestRun({ ...run, finishedAt: state.finishedAt, broken: state.error })
    : { ...run, results: sortResults(run.results) };
}

/** Rebuilds the full `FlowRun` object from a saved flow run record. */
export function materializeFlowRun(saved: SavedRun): FlowRun | null {
  if (saved.head.kind !== "flow") return null;
  const { run } = saved.head;
  const { state } = saved.run.summary;
  const parts = saved.items as FlowPart[];
  if (state.at !== "broken") return { ...run, stepList: joinSteps(parts) };
  const stepList = joinSteps(parts, state);
  const runSteps = stepList.filter((s) => s.attempts);
  const passedSteps = runSteps.filter((s) => s.status === "passed").length;
  const failedSteps = runSteps.filter((s) => s.status === "failed").length;
  return {
    ...run,
    steps: stepList.length,
    passedSteps,
    failedSteps,
    stepList,
    finishedAt: state.finishedAt,
    broken: state.error,
    endReason: state.error,
    vars: stepList.filter((s) => s.status !== "cancelled").at(-1)?.varsAfter ?? {},
  };
}

/** Rebuilds the full `LookupRecord` object from a saved lookup run record. */
export function materializeLookupRun(saved: SavedRun): LookupRecord | null {
  if (saved.head.kind !== "lookup") return null;
  const { withheld = [], ...run } = saved.head.run;
  const { state } = saved.run.summary;
  const inputs = { ...run.inputs, ...Object.fromEntries(withheld.map((n) => [n, ""])) };
  return restoreBodies({
    ...run,
    inputs,
    results: saved.items as CallResult[],
    ...(state.at === "broken" ? { broken: state.error } : {}),
  });
}

/** Export actions for any saved run, matching what each kind offers today. */
export function buildRunExports(saved: SavedRun, library: LibraryState, secrets: readonly string[]): RunExportOption[] {
  switch (saved.head.kind) {
    case "send": {
      const { entry } = saved.head;
      const envValues = saved.run.summary.environment.values ?? {};
      const stem = safeStem(entry.def.name, "request");
      const hasBody = !!entry.response?.body;
      const isJson = entry.response?.headers.some(([k, v]) => k.toLowerCase() === "content-type" && /json/i.test(v)) ?? false;
      return [
        {
          id: "send-curl-bash",
          label: "Export as cURL (Bash / zsh)",
          kind: "file",
          run: async () => {
            const { command } = requestToCurl(entry.def, envValues, "bash");
            return {
              filename: `${stem}.curl.sh`,
              content: maskSecrets(command, secrets),
              description: "Shell script",
              ext: "sh",
            };
          },
        },
        {
          id: "send-curl-cmd",
          label: "Export as cURL (Windows cmd)",
          kind: "file",
          run: async () => {
            const { command, notes } = requestToCurl(entry.def, envValues, "cmd");
            return {
              filename: `${stem}.curl.cmd`,
              content: maskSecrets(command || notes.join("\n"), secrets),
              description: "Command script",
              ext: "cmd",
            };
          },
        },
        {
          id: "send-body",
          label: "Save response body",
          kind: "file",
          disabled: !hasBody,
          reason: hasBody ? undefined : "This send has no saved response body.",
          run: async () => ({
            filename: `${stem}-response.${isJson ? "json" : "txt"}`,
            content: maskSecrets(entry.response?.body ?? "", secrets),
            description: isJson ? "JSON response" : "Text response",
            ext: isJson ? "json" : "txt",
          }),
        },
        {
          id: "send-copy-curl",
          label: "Copy as cURL",
          kind: "copy",
          run: async () => {
            const { command } = requestToCurl(entry.def, envValues, "bash");
            return { content: maskSecrets(command, secrets) };
          },
        },
      ];
    }
    case "csv": {
      const run = materializeCsvRun(saved)!;
      return [
        {
          id: "csv-html",
          label: "Export HTML report",
          kind: "file",
          run: async () => ({
            filename: reportFileName(run, "html"),
            content: toHtmlReport(run, { secrets }),
            description: "HTML report",
            ext: "html",
          }),
        },
        {
          id: "csv-csv",
          label: "Export CSV report",
          kind: "file",
          run: async () => ({
            filename: reportFileName(run, "csv"),
            content: toCsvReport(run, { secrets }),
            description: "CSV report",
            ext: "csv",
          }),
        },
      ];
    }
    case "suite": {
      const run = materializeSuiteRun(saved)!;
      return [
        {
          id: "suite-html",
          label: "Export HTML report",
          kind: "file",
          run: async () => ({
            filename: testReportFileName(run, "html"),
            content: toTestHtmlReport(run, { secrets }),
            description: "HTML report",
            ext: "html",
          }),
        },
        {
          id: "suite-csv",
          label: "Export CSV report",
          kind: "file",
          run: async () => ({
            filename: testReportFileName(run, "csv"),
            content: toTestCsvReport(run, { secrets }),
            description: "CSV report",
            ext: "csv",
          }),
        },
      ];
    }
    case "flow": {
      const run = materializeFlowRun(saved)!;
      const options: RunExportOption[] = [
        {
          id: "flow-html",
          label: "Export HTML report",
          kind: "file",
          run: async () => ({
            filename: flowReportFileName(run, "html"),
            content: toFlowHtmlReport(run, { secrets }),
            description: "HTML report",
            ext: "html",
          }),
        },
        {
          id: "flow-csv",
          label: "Export CSV report",
          kind: "file",
          run: async () => ({
            filename: flowReportFileName(run, "csv"),
            content: toFlowCsvReport(run, { secrets }),
            description: "CSV report",
            ext: "csv",
          }),
        },
      ];
      if (captureLoops(run).length > 0) {
        options.push({
          id: "flow-captures",
          label: "Export captured values (CSV)",
          kind: "file",
          run: async () => ({
            filename: flowReportFileName(run, "csv").replace(/\.csv$/, "-captures.csv"),
            content: toFlowCaptureCsv(run, { secrets }),
            description: "Captured values CSV",
            ext: "csv",
          }),
        });
      }
      return options;
    }
    case "lookup": {
      const record = materializeLookupRun(saved)!;
      const tool = library.tools.find((t) => t.id === record.toolId) ?? saved.head.tool;
      const findRequest = requestFinder(library.collections);
      return [
        {
          id: "lookup-html",
          label: "Save as HTML",
          kind: "file",
          disabled: !tool,
          reason: tool ? undefined : "This tool was deleted, so an HTML page cannot be built.",
          run: async () => {
            if (!tool) throw new Error("This tool was deleted.");
            const results = Object.fromEntries(record.results.map((r) => [r.callId, r]));
            const html = await toToolSnapshot({
              tool,
              results,
              inputs: record.inputs,
              findRequest,
              environmentName: record.environmentName,
              at: record.startedAt,
              secrets,
              metricEnvironmentId: record.environmentId ?? null,
              metricEnvironmentName: record.environmentName,
            });
            return {
              filename: snapshotFileName(tool, record.inputs),
              content: html,
              description: "HTML page",
              ext: "html",
            };
          },
        },
      ];
    }
  }
}
