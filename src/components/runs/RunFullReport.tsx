import { ArrowLeft } from "lucide-react";
import { useEffect, useRef } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { Environment } from "../../lib/environments";
import { formatDateTime, statusClass } from "../../lib/format";
import type { RunEntry } from "../../lib/run";
import { lookupFromSaved } from "../../lib/tools/lookupStore";
import type { SavedRun } from "../../lib/runs/runStore";
import { currentMasker } from "../../lib/secrets";
import type { HistoryEntry, SendOutcome } from "../../lib/types";
import { BodyView } from "../BodyView";
import { CallDetail } from "../CallDetail";
import { FlowRunReport } from "../flows/FlowRunReport";
import { RunExplorer } from "../RunExplorer";
import { TestRunExplorer } from "../testing/TestRunExplorer";

interface Props {
  saved: SavedRun;
  currentEnvironment: Environment | null;
  onBack: () => void;
  onDelete: (id: string) => void;
  onOpenFlowCanvas?: (flowRunId: string) => void;
  onOpenOtherRun?: (runId: string) => void;
}

function historyEntryToRunEntry(entry: HistoryEntry): RunEntry {
  const req = {
    method: entry.method,
    url: entry.url,
    headers: entry.def.headers.filter((h) => h.enabled && h.key).map((h): [string, string] => [h.key, h.value]),
    body: entry.def.body,
  };
  const outcome: SendOutcome = entry.response
    ? { ok: true, request: req, sentAt: entry.sentAt, response: entry.response }
    : { ok: false, request: req, sentAt: entry.sentAt, error: entry.error ?? "No response", durationMs: entry.durationMs ?? 0 };
  const failed = entry.status === null || entry.status >= 400 || !!entry.notSent;
  return {
    index: 0,
    vars: {},
    outcome,
    failed,
    notes: entry.error ? [entry.error] : [],
    sent: entry.notSent ? false : true,
    preScript: entry.preScript,
    postScript: entry.postScript,
  };
}

export function RunFullReport({ saved, currentEnvironment, onBack, onDelete, onOpenFlowCanvas, onOpenOtherRun }: Props) {
  const backRef = useRef<HTMLButtonElement>(null);
  const mask = currentMasker();

  useEffect(() => {
    backRef.current?.focus();
  }, [saved.run.id]);

  switch (saved.head.kind) {
    case "csv":
      return (
        <div className="runs-subview">
          <RunExplorer
            runId={saved.run.id}
            onBack={onBack}
            onDelete={(id) => {
              onDelete(id);
              onBack();
            }}
            onOpenRun={onOpenOtherRun}
          />
        </div>
      );

    case "suite":
      return (
        <div className="runs-subview">
          <TestRunExplorer
            runId={saved.run.id}
            currentEnvironment={currentEnvironment}
            onBack={onBack}
            backLabel="Back to runs"
            onDelete={(id) => {
              onDelete(id);
              onBack();
            }}
          />
        </div>
      );

    case "flow":
      return (
        <div className="runs-subview">
          <FlowRunReport
            runId={saved.run.id}
            currentEnvironment={currentEnvironment ?? undefined}
            backLabel="Back to runs"
            onBack={onBack}
            onDelete={(run) => {
              onDelete(run.id);
              onBack();
            }}
            onShowCanvas={(run) => {
              onOpenFlowCanvas?.(run.id);
            }}
          />
        </div>
      );

    case "send": {
      const { entry } = saved.head;
      return (
        <section className="runs-subview runs-send-detail" aria-label="Send details">
          <div>
            <Button ref={backRef} type="button" variant="ghost" size="sm" className="-ml-2 mb-1 h-7 text-muted-foreground hover:text-foreground" onClick={onBack}>
              <ArrowLeft className="size-3.5" /> Back to runs
            </Button>
            <h2>{mask(entry.def.name || "Untitled request")}</h2>
            <p className="muted small">
              {formatDateTime(entry.sentAt)} · {entry.method} <span className="mono">{mask(entry.url)}</span>
              {entry.environmentName ? ` · ${entry.environmentName}` : ""}
            </p>
          </div>
          <CallDetail entry={historyEntryToRunEntry(entry)} />
        </section>
      );
    }

    case "lookup": {
      const record = lookupFromSaved(saved, true)!;
      return (
        <section className="runs-subview runs-send-detail" aria-label="Lookup details">
          <div>
            <Button ref={backRef} type="button" variant="ghost" size="sm" className="-ml-2 mb-1 h-7 text-muted-foreground hover:text-foreground" onClick={onBack}>
              <ArrowLeft className="size-3.5" /> Back to runs
            </Button>
            <h2>{mask(record.toolName)}</h2>
            <p className="muted small">
              {formatDateTime(record.startedAt)}
              {record.environmentName ? ` · ${record.environmentName}` : ""}
              {Object.keys(record.inputs).length
                ? ` · ${Object.entries(record.inputs).map(([k, v]) => `${k}: ${mask(v)}`).join(", ")}`
                : ""}
            </p>
          </div>
          <div className="runs-lookup-calls">
            {record.results.map((call) => {
              const cls = call.status !== undefined ? statusClass(call.status) : "";
              return (
                <Card key={call.callId} className="runs-lookup-call-card gap-2 border-border bg-card p-3 shadow-none">
                  <div className="runs-lookup-call-head">
                    <strong>{call.name}</strong>
                    {call.status !== undefined && (
                      <Badge variant={cls === "ok" ? "success" : cls === "warn" ? "warning" : "destructive"} className={cn("rounded-sm px-1.5 py-0 font-mono text-[11px] status", cls)}>
                        {call.status}
                      </Badge>
                    )}
                    {call.state === "network-error" && <Badge variant="destructive" className="rounded-sm px-1.5 py-0 text-[11px]">No response</Badge>}
                    {call.state === "skipped" && <Badge variant="outline" className="rounded-sm px-1.5 py-0 text-[11px]">Skipped</Badge>}
                    {call.durationMs !== undefined && <span className="muted small mono">{call.durationMs} ms</span>}
                  </div>
                  {call.request && (
                    <p className="mono small" style={{ margin: 0 }}>
                      {call.request.method} {mask(call.request.url)}
                    </p>
                  )}
                  {call.error && (
                    <Alert variant="destructive" className="py-2">
                      <AlertDescription>
                        <pre className="m-0 font-mono text-xs whitespace-pre-wrap">{mask(call.error)}</pre>
                      </AlertDescription>
                    </Alert>
                  )}
                  {call.response && <BodyView body={mask(call.response.body)} />}
                </Card>
              );
            })}
          </div>
        </section>
      );
    }
  }
}
