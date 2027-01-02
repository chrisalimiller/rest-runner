import { ChevronUp, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { requestSummaryLine } from "../../lib/requestSummary";
import type { Vars } from "../../lib/template";
import type { Environment } from "../../lib/environments";
import type { RunEnvironment } from "../../lib/runEnvironment";
import { assertionResults, failureLine, type TryResult } from "../../lib/testing/caseStatus";
import { RunEnvironmentLabel } from "../RunEnvironmentLabel";
import { detectVarSets } from "../../lib/testing/varsDetect";
import { overriddenParts } from "../../lib/testing/caseRequest";
import { caseRuns } from "../../lib/testing/plan";
import type { RequestPart } from "../../lib/testing/requestSame";
import type { PickableRequest } from "../../lib/testing/requestSources";
import { NO_RETRY, type CaseResult, type CaseRuns, type SavedCase, type TestCase } from "../../lib/testing/types";
import type { RequestDef } from "../../lib/types";
import type { FlowUse } from "../../lib/flows/usedBy";
import { RequestEditor, WithPlaceholders } from "../request/RequestEditor";
import { ArrowDownIcon, CopyIcon, PlayFilledIcon, TrashIcon, ArrowUpIcon, ArrowRightIcon, ChevronDownIcon, CrossIcon, DotIcon } from "../shell/Icons";
import { Modal } from "../shell/Modal";
import { OverflowMenu } from "../shell/OverflowMenu";
import { AssertionEditor } from "./AssertionEditor";
import { CaseResultView } from "./CaseResultView";
import { CaseSource } from "./CaseSource";
import { RequestPicker } from "./RequestPicker";
import { RetryEditor } from "./RetryEditor";
import { ScriptEditor } from "./ScriptEditor";

type Tab = "assertions" | "pre" | "post";

interface Props {
  testCase: TestCase;
  /** Position among the cases that run at the same time (setup, the normal list or teardown), and how many there are. */
  index: number;
  count: number;
  /** The first case shown in the runbook: nothing runs before it, so "Try up to here" is off. */
  first: boolean;
  onChange: (tc: TestCase) => void;
  onMove: (by: number) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onCollapse: () => void;
  /** Sends this one case (with its scripts and assertions) using the first CSV row, if any. */
  onTry: () => void;
  /** Runs the cases from the first through this one, once. */
  onTryUpTo: () => void;
  trying: boolean;
  tryingEnvironment?: RunEnvironment;
  tryResult: TryResult | null;
  /** The latest result: the Try case result, or from the latest run. */
  latest: CaseResult | null;
  saved: SavedCase;
  source?: PickableRequest;
  onOpenRequest: (id: string) => void;
  onReset: (parts: RequestPart[]) => void;
  /** For a case whose request is missing. */
  onChooseRequest: (id: string) => void;
  /** Flows with a Run case step for this case. */
  usedBy?: FlowUse[];
  onOpenFlow?: (flowId: string, nodeId: string) => void;
  envVars: Vars;
  envName?: string;
  currentEnvironment?: Environment | null;
  /** A run is in progress: the case can be read but not changed until it ends. */
  locked?: boolean;
}

/** The open case in the runbook: header actions, request summary, checks and scripts, and what the post-script passes on. */
export function CaseEditor(props: Props) {
  const { testCase: tc, onChange, latest } = props;
  const [tab, setTab] = useState<Tab>("assertions");
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const tryRef = useRef<HTMLSpanElement>(null);
  const [lastTryOpen, setLastTryOpen] = useState(false);
  const def = tc.request;
  const patchReq = (p: Partial<RequestDef>) => onChange({ ...tc, request: { ...def, ...p } });
  const activeAssertions = tc.assertions.filter((a) => a.enabled).length;
  const [results, setResults] = useState<Map<string, import("../../lib/testing/caseStatus").AssertionResult>>(new Map());
  useEffect(() => {
    const controller = new AbortController();
    setResults(new Map());
    void assertionResults(tc.assertions, latest, controller.signal).then((next) => {
      if (!controller.signal.aborted) setResults(next);
    });
    return () => controller.abort();
  }, [tc.assertions, latest]);
  const changed = useMemo(() => new Set(overriddenParts(props.saved)), [props.saved]);
  const sourceLine = (
    <CaseSource
      saved={props.saved}
      source={props.source}
      onOpen={() => {
        setEditing(false);
        if (props.source) props.onOpenRequest(props.source.id);
      }}
      onReset={props.onReset}
      onChoose={() => {
        setEditing(false);
        setChoosing(true);
      }}
    />
  );
  const varSets = useMemo(() => detectVarSets(tc.postScript), [tc.postScript]);
  const lastVars = latest?.postScript?.vars;
  const tryEnvironment = props.trying ? props.tryingEnvironment : props.tryResult;

  return (
    <div className={`case-card open ${latest && !latest.passed ? "failed" : ""} ${props.locked ? "locked" : ""}`} inert={props.locked}>
      <div className="case-card-head">
        <Checkbox checked={tc.enabled} onCheckedChange={(v) => onChange({ ...tc, enabled: v === true })} aria-label={`Include ${tc.name}`} title="Include in runs" />
        <Input className="case-name-input h-7 border-transparent bg-transparent px-1.5 font-medium shadow-none hover:border-border focus-visible:border-ring" title={tc.name} value={tc.name} onChange={(e) => onChange({ ...tc, name: e.target.value })} aria-label="Test case name" />
        <span className="flex-gap" />
        {tryEnvironment?.environmentName !== undefined && <RunEnvironmentLabel run={tryEnvironment} current={props.currentEnvironment} />}
        <div className="case-actions-group">
          <OverflowMenu
            label="Case actions"
            items={[
              { label: "Move up", icon: <ArrowUpIcon />, onSelect: () => props.onMove(-1), disabled: props.index === 0 },
              { label: "Move down", icon: <ArrowDownIcon />, onSelect: () => props.onMove(1), disabled: props.index === props.count - 1 },
              { label: "Duplicate", icon: <CopyIcon />, onSelect: props.onDuplicate },
              ...(props.usedBy ?? []).map((u, i) => ({
                label: `Open flow “${u.flowName}”`,
                icon: <ArrowRightIcon />,
                title: "This case is a Run case step in that flow",
                separated: i === 0,
                onSelect: () => props.onOpenFlow?.(u.flowId, u.nodeId),
              })),
              { label: "Delete case", icon: <TrashIcon />, onSelect: props.onDelete, danger: true, separated: true },
            ]}
          />
          <span className="split-btn" ref={tryRef}>
            <Button variant="secondary" size="xs" className="try-btn" onClick={() => { if (!props.trying) props.onTry(); }} aria-disabled={props.trying || undefined} disabled={!!tc.blocked || def.url.trim() === ""} title={tc.blocked ?? "Send this case once, with its scripts and assertions"}>
              <PlayFilledIcon size={10} />
              {props.trying ? "Running…" : "Try case"}
            </Button>
            <OverflowMenu
              label="More ways to try"
              triggerTitle="More ways to try"
              triggerClass="secondary split-caret"
              trigger={<ChevronDownIcon />}
              disabled={props.first}
              ariaDisabled={props.trying}
              items={[
                {
                  label: "Try up to here",
                  title: "Run the enabled cases before this one, then this one, so variables they set are available",
                  onSelect: () => {
                    // The menu item is gone by the time a confirmation closes; leave focus on the menu's button.
                    tryRef.current?.querySelector<HTMLElement>(".split-caret")?.focus({ preventScroll: true });
                    props.onTryUpTo();
                  },
                },
              ]}
            />
          </span>
          <Button variant="outline" size="icon-xs" className="square-btn" onClick={props.onCollapse} aria-label="Collapse case" title="Collapse">
            <ChevronUp className="size-3.5" />
          </Button>
        </div>
      </div>

      {latest && !latest.passed && (
        <div className="case-failure mono flex items-center gap-1.5">
          <CrossIcon size={10} className="shrink-0" label="✕" />
          <span className="min-w-0">{failureLine(latest)}</span>
        </div>
      )}

      <div className="case-card-body">
        <div className="case-request">
          <div className="case-request-top flex w-full min-w-0 items-center gap-2">
            {(!tc.blocked || changed.has("method")) && <span className={`method shrink-0 m-${def.method.toLowerCase()}`}>{def.method}</span>}
            <span className="case-request-url mono min-w-0 flex-1 truncate" title={def.url}>
              {def.url ? <WithPlaceholders text={def.url} /> : <span className="muted">{tc.blocked ? "Request missing" : "No URL yet"}</span>}
            </span>
            <Button variant="link" size="xs" className="link-btn shrink-0 whitespace-nowrap text-xs" onClick={() => setEditing(true)}>
              Edit request
            </Button>
          </div>
          {!tc.blocked && requestSummaryLine(def) && (
            <span className="muted small case-request-summary w-full">{requestSummaryLine(def)}</span>
          )}
          {sourceLine}
        </div>

        <div className="case-runs small flex flex-wrap items-center gap-2">
          <Label className="text-xs font-normal text-muted-foreground">Runs</Label>
          <Select
            value={caseRuns(tc)}
            onValueChange={(v) => {
              const runs = v as CaseRuns;
              const { runs: _old, ...rest } = tc;
              onChange(runs === "each" ? rest : { ...rest, runs });
            }}
          >
            <SelectTrigger size="sm" aria-label="When this case runs" className="w-auto min-w-[190px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="each">For every row</SelectItem>
              <SelectItem value="before">Once, before the rows (setup)</SelectItem>
              <SelectItem value="after">Once, after the rows (teardown)</SelectItem>
            </SelectContent>
          </Select>
          {caseRuns(tc) === "before" && <span className="muted">Runs one time. Variables it sets (like a token) are passed to every row. If it fails, the rows are not run.</span>}
          {caseRuns(tc) === "after" && <span className="muted">Runs one time, after the last row, even if rows failed. It starts from the variables setup set.</span>}
        </div>

        <Tabs variant="underline" value={tab} onValueChange={(v) => setTab(v as Tab)} className="gap-2">
          <TabsList aria-label="Case parts">
            <TabsTrigger value="assertions">
              Assertions {activeAssertions || ""}
            </TabsTrigger>
            <TabsTrigger value="pre">
              Pre-request{tc.preScript.trim() && <> <DotIcon size={7} label="•" /></>}
            </TabsTrigger>
            <TabsTrigger value="post">
              Post-response{tc.postScript.trim() && <> <DotIcon size={7} label="•" /></>}
            </TabsTrigger>
          </TabsList>

          <div className="case-tab-panel">
            <TabsContent value="assertions">
              <AssertionEditor assertions={tc.assertions} onChange={(assertions) => onChange({ ...tc, assertions })} results={results} />
            </TabsContent>
            <TabsContent value="pre">
              <ScriptEditor phase="pre" value={tc.preScript} onChange={(preScript) => onChange({ ...tc, preScript })} />
            </TabsContent>
            <TabsContent value="post">
              <ScriptEditor phase="post" value={tc.postScript} onChange={(postScript) => onChange({ ...tc, postScript })} />
            </TabsContent>
          </div>
        </Tabs>

        <RetryEditor
          what="case"
          retry={tc.retry ?? NO_RETRY}
          onChange={(retry) => {
            const { retry: _old, ...rest } = tc;
            onChange(retry.times > 0 ? { ...rest, retry } : rest);
          }}
        />

        {varSets.length > 0 && (
          <div className="passes-on">
            {varSets.map((v) => (
              <div key={v.name} className="passes-on-row">
                <ArrowDownIcon />
                <span>Passes on</span>
                <Badge variant="secondary" className="var-chip rounded-sm px-1.5 py-0 font-mono text-[10px]">
                  {v.name}
                </Badge>
                <span className="mono passes-on-expr" title={v.expression}>
                  rr.vars.set("{v.name}", {v.expression})
                </span>
                <span className="flex-gap" />
                {lastVars && lastVars[v.name] !== undefined && (
                  <span className="passes-on-last" title={lastVars[v.name]}>
                    last: <span className="mono">{lastVars[v.name]}</span>
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        {props.tryResult ? (
          <details className="case-try" open={lastTryOpen} onToggle={(e) => setLastTryOpen(e.currentTarget.open)}>
            <summary>
              Last try: {props.tryResult.passed ? "passed" : "failed"} · {props.tryResult.checks.filter((c) => c.passed).length}/{props.tryResult.checks.length} checks
              {props.tryResult.environmentName !== undefined && (
                <>
                  {" · "}
                  <RunEnvironmentLabel run={props.tryResult} current={props.currentEnvironment} />
                </>
              )}
            </summary>
            <CaseResultView key={props.tryResult.startedAt} result={props.tryResult} title="Last try" />
          </details>
        ) : (
          <p className="muted small">
            <b>Try case</b> sends this case once and fills in Last result. Variables set by earlier cases are not available when trying one case on its own.
          </p>
        )}
      </div>

      {editing && (
        <Modal label={`Edit request of ${tc.name}`} onClose={() => setEditing(false)} className="request-modal">
          <div className="modal-head">
            <h3>Edit request · {tc.name}</h3>
            <Button variant="ghost" size="icon-sm" onClick={() => setEditing(false)} aria-label="Close">
              <X className="size-4" />
            </Button>
          </div>
          <div className="request-col in-modal">
            <RequestEditor
              def={def}
              onChange={patchReq}
              banner={sourceLine}
              changed={changed}
              envVars={props.envVars}
              envName={props.envName}
              detailsKey="rest-runner.case-request-details"
              urlPlaceholder="Enter URL, e.g. {{baseUrl}}/users/{{id}}"
              scriptsNote="In a test run, the request's scripts run first, then this case's own Pre-request and Post-response scripts."
            />
            <div className="action-footer">
              <Button variant="secondary" size="sm" onClick={() => setEditing(false)}>
                Done
              </Button>
              <span className="muted small">Changes apply to this case only.</span>
            </div>
          </div>
        </Modal>
      )}
      {choosing && (
        <RequestPicker
          single
          onClose={() => setChoosing(false)}
          onPick={([r]) => {
            setChoosing(false);
            props.onChooseRequest(r.id);
          }}
        />
      )}
    </div>
  );
}
