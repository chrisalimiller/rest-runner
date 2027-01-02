import { useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { CsvPreview } from "../CsvPreview";
import { checkCsvFile, parseCsv } from "../../lib/csv";
import { updateList } from "../../lib/library/libraryStore";
import { requestPlaceholders } from "../../lib/request";
import { takePick } from "../../lib/rowSelection";
import { caseRunsLabel, clampRepeat, MAX_REPEAT, plannedCases, planEstimate, splitCases } from "../../lib/testing/plan";
import { planIterations } from "../../lib/testing/runner";
import { MAX_SAVED_CSV } from "../../lib/testing/suites";
import type { RunMode, SuiteRunOptions, TestSuite } from "../../lib/testing/types";

interface Props {
  suite: TestSuite;
  onChange: (suite: TestSuite) => void;
  envVarNames: string[];
}

const MODES: { value: RunMode; label: string; help: string }[] = [
  { value: "sequential", label: "Sequential", help: "One case at a time, in order. Variables set by a case carry to the next case in the same iteration." },
  {
    value: "parallel-iterations",
    label: "Iterations in parallel",
    help: "Several CSV rows (or repeats) run at once. Inside each, cases still run in order and share variables.",
  },
  { value: "parallel-cases", label: "Cases in parallel", help: "All cases of an iteration start together. Cases cannot pass variables to each other in this mode." },
];

export function SuiteSettings({ suite, onChange, envVarNames }: Props) {
  const o = suite.options;
  const set = (p: Partial<SuiteRunOptions>) => onChange({ ...suite, options: { ...o, ...p } });
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const csv = useMemo(() => (suite.data ? parseCsv(suite.data.text) : null), [suite.data]);
  const enabled = suite.cases.filter((c) => c.enabled);
  const split = splitCases(suite.cases, true);
  const iterations = planIterations(csv?.rows ?? null, o.repeat).length;

  const used = useMemo(() => [...new Set(enabled.flatMap((c) => requestPlaceholders(c.request)))].sort(), [enabled]);
  const known = new Set([...(csv?.headers ?? []), ...envVarNames]);
  const fromScripts = (name: string) => enabled.some((c) => c.preScript.includes(name) || c.postScript.includes(name));

  /** The dialog can close while a file is read, and the suite can change. Only its data is written, to the suite as it is by then. */
  const pick = () => takePick(`suite-data:${suite.id}`);
  const setData = (data: TestSuite["data"]) => updateList("suites", (list) => list.map((s) => (s.id === suite.id ? { ...s, data } : s)));
  const loadFile = async (file: File) => {
    setFileError(null);
    const isLatest = pick();
    const text = await file.text();
    if (!isLatest()) return;
    const problem = checkCsvFile(file.name, text);
    if (problem) {
      setFileError(problem);
      return;
    }
    const parsed = parseCsv(text);
    if (parsed.headers.length === 0) {
      setFileError(`${file.name} has no header row.`);
      return;
    }
    if (text.length > MAX_SAVED_CSV) setFileError(`${file.name} is large; it is kept for this session but may not be saved with the suite.`);
    setData({ name: file.name, text });
  };

  return (
    <div className="suite-settings space-y-4">
      <div className="space-y-2">
        <h3>Run order</h3>
        <RadioGroup value={o.mode} onValueChange={(v) => set({ mode: v as RunMode })} className="mode-list gap-2">
          {MODES.map((m) => {
            const id = `suite-run-mode-${m.value}`;
            const active = o.mode === m.value;
            return (
              <Label
                key={m.value}
                htmlFor={id}
                className={cn(
                  "mode-option flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 font-normal transition-colors",
                  active ? "active border-primary/60 bg-primary/10" : "border-border bg-card hover:border-border/90 hover:bg-accent/40",
                )}
              >
                <RadioGroupItem value={m.value} id={id} className="mt-0.5" />
                <span className="flex flex-col gap-0.5">
                  <b className="text-foreground">{m.label}</b>
                  <span className="muted small">{m.help}</span>
                </span>
              </Label>
            );
          })}
        </RadioGroup>
      </div>

      <div className="batch-options suite-options">
        {o.mode !== "sequential" && (
          <Label className="flex flex-col items-start gap-1 text-xs" title="Most requests in flight at once in the parallel modes">
            Concurrency
            <Input type="number" className="h-8 w-24 text-xs" min={1} max={50} value={o.concurrency} onChange={(e) => set({ concurrency: Math.max(1, Number(e.target.value) || 1) })} />
          </Label>
        )}
        <Label className="flex flex-col items-start gap-1 text-xs" title="Pause between cases">
          Delay (ms)
          <Input type="number" className="h-8 w-24 text-xs" min={0} step={100} value={o.delayMs} onChange={(e) => set({ delayMs: Math.max(0, Number(e.target.value) || 0) })} />
        </Label>
        <Label className="flex flex-col items-start gap-1 text-xs" title="Go through the data this many times">
          Repeat
          <Input type="number" className="h-8 w-24 text-xs" min={1} max={MAX_REPEAT} value={o.repeat} onChange={(e) => set({ repeat: clampRepeat(e.target.value) })} />
        </Label>
        <Label className="flex flex-col items-start gap-1 text-xs" title="Scripts running longer than this are stopped">
          Script time limit (ms)
          <Input type="number" className="h-8 w-28 text-xs" min={100} step={500} value={o.scriptTimeoutMs} onChange={(e) => set({ scriptTimeoutMs: Math.max(100, Number(e.target.value) || 5000) })} />
        </Label>
      </div>
      <div className="batch-options suite-options">
        <Label className="check flex cursor-pointer items-center gap-2 text-xs font-normal">
          <Checkbox checked={o.stopOnFailure} onCheckedChange={(v) => set({ stopOnFailure: v === true })} />
          Stop on first failed case
        </Label>
        <Label className="check flex cursor-pointer items-center gap-2 text-xs font-normal" title="Cases with their own status assertion are judged by that assertion instead">
          <Checkbox checked={o.httpErrorsFail} onCheckedChange={(v) => set({ httpErrorsFail: v === true })} />
          4xx/5xx fail a case that has no status assertion
        </Label>
      </div>

      <p className="plan-estimate" role="status">
        {planEstimate(csv ? csv.rows.length : null, split.each.length, o.repeat, split.before.length, split.after.length).text}
      </p>

      <Separator />

      <div className="space-y-2">
        <h3>Data (CSV)</h3>
        <p className="muted small">With a CSV, the whole suite runs once per row and {"{{column}}"} placeholders are filled from that row. Without one, it runs once.</p>
        <div className="batch-file">
          <Button variant="secondary" size="sm" onClick={() => inputRef.current?.click()}>
            {suite.data ? "Replace CSV…" : "Choose CSV…"}
          </Button>
          {suite.data && (
            <>
              <span>
                <b>{suite.data.name}</b> · {csv?.rows.length ?? 0} rows · {csv?.headers.length ?? 0} columns
              </span>
              <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => (pick(), setData(undefined))}>
                Remove
              </Button>
            </>
          )}
          <input
            ref={inputRef}
            type="file"
            accept=".csv,.tsv,.txt,text/csv"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void loadFile(f);
              e.target.value = "";
            }}
          />
        </div>
        {fileError && <p className="warning small">{fileError}</p>}
        {csv?.warnings.map((w) => (
          <p key={w} className="warning small">
            {w}
          </p>
        ))}
        {csv && <CsvPreview csv={csv} />}
      </div>

      <Separator />

      <div className="space-y-2">
        <h3>Placeholders</h3>
        {used.length === 0 ? (
          <p className="muted small">The enabled cases do not use any {"{{placeholders}}"}.</p>
        ) : (
          <div className="placeholder-check">
            {used.map((p) => {
              const ok = known.has(p);
              const script = !ok && fromScripts(p);
              return (
                <Badge
                  key={p}
                  variant={ok ? "success" : script ? "outline" : "destructive"}
                  className={cn("font-mono text-[11px]", ok && "ok", !ok && !script && "bad")}
                  title={ok ? (csv?.headers.includes(p) ? "From the CSV" : "From the environment") : script ? "Mentioned in a script; set with rr.vars.set" : "No CSV column or environment variable"}
                >
                  {`{{${p}}}`}
                </Badge>
              );
            })}
          </div>
        )}
      </div>

      <p className="small summary-line">
        Next run: {split.each.length} case{split.each.length === 1 ? "" : "s"} × {iterations} iteration{iterations === 1 ? "" : "s"}
        {split.before.length + split.after.length > 0 ? ` + ${split.before.length + split.after.length} once` : ""} ={" "}
        <b>{caseRunsLabel(plannedCases(suite.cases, iterations))}</b>.
      </p>
    </div>
  );
}
