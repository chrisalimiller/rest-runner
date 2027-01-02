import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { currentMasker } from "../../lib/secrets";
import { formatBytes, statusClass, formatDateTime } from "../../lib/format";
import type { CaseResult, ScriptOutput } from "../../lib/testing/types";
import { BodyView } from "../BodyView";
import { Mark } from "../shell/Icons";

export type Tab = "checks" | "request" | "response" | "headers" | "scripts" | "vars";

function PairTable({ rows }: { rows: [string, string][] }) {
  if (!rows.length) return <p className="muted small">None</p>;
  return (
    <div className="rounded-md border border-border bg-card">
      <Table className="kv readonly">
        <TableBody>
          {rows.map(([k, v], i) => (
            <TableRow key={`${k}-${i}`}>
              <TableCell className="font-mono text-xs text-muted-foreground">{k}</TableCell>
              <TableCell className="font-mono text-xs text-foreground">{v}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function ScriptBlock({ title, output }: { title: string; output?: ScriptOutput }) {
  if (!output) return null;
  return (
    <>
      <h4>
        {title} <span className="muted small">({output.durationMs} ms)</span>
      </h4>
      {output.error && (
        <Alert variant="destructive" className="py-2">
          <AlertTitle className="text-xs">Script error.</AlertTitle>
          <AlertDescription>
            <pre className="m-0 font-mono text-xs whitespace-pre-wrap">{output.error}</pre>
          </AlertDescription>
        </Alert>
      )}
      {output.logs.length ? <pre className="code-view script-log">{output.logs.join("\n")}</pre> : <p className="muted small">No console output.</p>}
    </>
  );
}

/** Everything about one test case result: checks, notes, request, response, script output and variables. */
export function CaseResultView({ result, title, initialTab = "checks" }: { result: CaseResult; title?: string; initialTab?: Tab }) {
  const mask = currentMasker();
  const [tab, setTab] = useState<Tab>(initialTab);
  const o = result.outcome;
  const res = o?.ok ? o.response : null;
  const failedChecks = result.checks.filter((c) => !c.passed).length;
  const hasScripts = !!(result.preScript || result.postScript);
  const logCount = (result.preScript?.logs.length ?? 0) + (result.postScript?.logs.length ?? 0);
  const resCls = res ? statusClass(res.status) : "bad";

  return (
    <div className="call-detail">
      <div className="call-detail-head">
        <strong>{title ?? result.caseName}</strong>
        {res ? (
          <Badge variant={resCls === "ok" ? "success" : resCls === "warn" ? "warning" : "destructive"} className={cn("rounded-sm px-1.5 py-0 font-mono text-[11px] status", resCls)}>
            {res.status} {res.statusText}
          </Badge>
        ) : (
          <Badge variant="destructive" className="rounded-sm px-1.5 py-0 text-[11px] status bad">
            {o ? "No response" : "Not sent"}
          </Badge>
        )}
        {o && <span className="muted">{o.ok ? o.response.durationMs : o.durationMs} ms</span>}
        {res && <span className="muted">{formatBytes(res.sizeBytes)}</span>}
        <Badge variant={result.passed ? "success" : "destructive"} className={cn("pill", result.passed ? "ok" : "bad")}>
          {result.passed ? "Pass" : "Fail"}
        </Badge>
      </div>
      <Tabs variant="underline" value={tab} onValueChange={(v) => setTab(v as Tab)} className="gap-0">
        <TabsList className="tabs px-3">
          <TabsTrigger value="checks">
            Checks ({result.checks.length - failedChecks}/{result.checks.length})
          </TabsTrigger>
          <TabsTrigger value="request" disabled={!o}>
            Request
          </TabsTrigger>
          <TabsTrigger value="response" disabled={!o}>
            Response
          </TabsTrigger>
          <TabsTrigger value="headers" disabled={!res}>
            Headers{res ? ` (${res.headers.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="scripts" disabled={!hasScripts}>
            Scripts{logCount ? ` (${logCount})` : ""}
          </TabsTrigger>
          <TabsTrigger value="vars">
            Variables
          </TabsTrigger>
        </TabsList>
        <div className="call-detail-body">
          <TabsContent value="checks">
            {result.checks.length ? (
              <ul className="checks">
                {result.checks.map((c, i) => (
                  <li key={i} className={c.passed ? "ok" : "bad"}>
                    <span className="check-mark"><Mark glyph={c.passed ? "✓" : "✕"} /></span>
                    <span className="check-name">{c.name}</span>
                    <span className="check-source muted small">{c.source === "assertion" ? "assertion" : c.source === "status" ? "status" : c.source}</span>
                    {c.message && <span className="check-message small">{c.message}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">No checks ran.</p>
            )}
            <h4>Notes</h4>
            {result.notes.length ? (
              <ul className="notes">
                {result.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : (
              <p className="muted small">Nothing unusual.</p>
            )}
            <h4>Timing</h4>
            <p className="small">
              Started {formatDateTime(result.startedAt)} · case took {result.durationMs} ms including scripts
            </p>
          </TabsContent>
          <TabsContent value="request">
            {o && (
              <>
                <p className="mono">
                  <strong>{o.request.method}</strong> {mask(o.request.url)}
                </p>
                <h4>Headers</h4>
                <PairTable rows={o.request.headers.map(([k, v]) => [k, mask(v)])} />
                <h4>Body</h4>
                {o.request.body ? <BodyView body={mask(o.request.body)} /> : <p className="muted small">No body</p>}
              </>
            )}
          </TabsContent>
          <TabsContent value="response">
            {o &&
              (res ? (
                <BodyView body={mask(res.body)} />
              ) : (
                <Alert variant="destructive" className="py-2">
                  <AlertTitle className="text-xs">No response.</AlertTitle>
                  <AlertDescription>
                    <pre className="m-0 font-mono text-xs whitespace-pre-wrap">{o.ok ? "" : o.error}</pre>
                  </AlertDescription>
                </Alert>
              ))}
          </TabsContent>
          <TabsContent value="headers">{res && <PairTable rows={res.headers} />}</TabsContent>
          <TabsContent value="scripts">
            <ScriptBlock title="Pre-request script" output={result.preScript} />
            <ScriptBlock title="Post-response script" output={result.postScript} />
          </TabsContent>
          <TabsContent value="vars">
            <p className="muted small">Values the request was filled from: environment, then CSV row, then variables set by scripts.</p>
            <PairTable rows={Object.entries(result.vars)} />
            {result.postScript && (
              <>
                <h4>After the post-response script</h4>
                <PairTable rows={Object.entries(result.postScript.vars)} />
              </>
            )}
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
