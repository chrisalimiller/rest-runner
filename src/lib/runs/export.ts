import { requestToCurl } from "../curl";
import { captureLoops, flowReportFileName, toFlowCaptureCsv, toFlowCsvReport, toFlowHtmlReport } from "../flows/flowReport";
import { flowRunFromSaved } from "../flows/flowRunStore";
import type { LibraryState } from "../library/libraryStore";
import { reportFileName, toCsvReport, toHtmlReport } from "../report";
import { csvRunFromSaved } from "../runStore";
import { maskSecrets, SECRET_MASK } from "../secrets";
import { requestFinder } from "../testing/caseRequest";
import { testReportFileName, toTestCsvReport, toTestHtmlReport } from "../testing/testReport";
import { testRunFromSaved } from "../testing/testRunStore";
import { lookupFromSaved } from "../tools/lookupStore";
import { snapshotFileName, toToolSnapshot } from "../tools/snapshot";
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

/** Masks a command, also a secret that sits inside a Basic header, where it cannot be read as it is. */
function maskCommand(command: string, secrets: readonly string[]): string {
  const opened = command.replace(/Basic ([A-Za-z0-9+/]+={0,2})/g, (header, encoded: string) => {
    let pair = "";
    try {
      pair = new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)));
    } catch {
      return header;
    }
    return maskSecrets(pair, secrets) === pair ? header : `Basic ${SECRET_MASK}`;
  });
  return maskSecrets(opened, secrets);
}

export function buildRunExports(saved: SavedRun, library: LibraryState, secrets: readonly string[]): RunExportOption[] {
  switch (saved.head.kind) {
    case "send": {
      const { entry } = saved.head;
      // What was typed in your own row won over the environment. A value that was not kept stays a placeholder.
      const envValues = { ...saved.run.summary.environment.values, ...entry.inputs };
      for (const name of entry.withheld ?? []) delete envValues[name];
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
              content: maskCommand(command, secrets),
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
              content: maskCommand(command || notes.join("\n"), secrets),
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
            return { content: maskCommand(command, secrets) };
          },
        },
      ];
    }
    case "csv": {
      const run = csvRunFromSaved(saved)!;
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
      const run = testRunFromSaved(saved)!;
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
      const run = flowRunFromSaved(saved)!;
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
      const record = lookupFromSaved(saved, true)!;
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
