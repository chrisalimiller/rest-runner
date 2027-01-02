import { SlidersHorizontal, X } from "lucide-react";
import { useMemo } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { environmentVars, type Environment } from "../../../lib/environments";
import { formatMs, statusTone } from "../../../lib/earlierSends";
import { findFlow, flowViews, type SingleStepResult } from "../../../lib/flows/flowView";
import type { FlowItems } from "../../../lib/flows/items";
import {
  describeRunInputs,
  describeStepInputs,
  withSentValues,
  formatResponseBody,
  formatSentLine,
  lastStepForNode,
  planSingleStepSend,
  stepDetailSubtitle,
  stepLastCall,
} from "../../../lib/flows/steps";
import type { Flow, FlowNode } from "../../../lib/flows/types";
import type { FlowProblem } from "../../../lib/flows/validate";
import { sendItem, sendJob } from "../../../lib/runs/jobs/send";
import { knownSecrets } from "../../../lib/redactStorage";
import { stop } from "../../../lib/runs/registry";
import { useRuns } from "../../useRuns";
import { startRun } from "../../../lib/runs/startRun";
import { maskSecrets, storedSecrets } from "../../../lib/secrets";
import type { AskFirst } from "../../../lib/runs/startRun";
import type { FlowRunView } from "../FlowRunPanel";

interface Props {
  flowId: string;
  flow: Flow;
  node: FlowNode;
  stepNumber: number | undefined;
  items: FlowItems;
  env: Environment | null;
  shownRun: FlowRunView | null;
  /** The steps of the shown run with their real values while the app still has them. A saved run holds masks. */
  liveSteps: FlowRunView["steps"] | undefined;
  numbers: ReadonlyMap<string, number>;
  problems: FlowProblem[];
  singleResult: SingleStepResult | undefined;
  sendError: string | undefined;
  flowRunning: boolean;
  readOnly: boolean;
  askConfirm: (env: Environment | null, what: string, subject: string) => AskFirst | false;
  onOpenSettings: () => void;
  onClose: () => void;
}

/**
 * Right-hand panel for the chosen step in Steps view:
 * shows what went in, what was sent, what came back from the shown run (or a single-step send),
 * and lets the user "Send just this step" with the last run's values (asking first on production).
 */
export function StepDetailPanel({
  flowId,
  flow,
  node,
  stepNumber,
  items,
  env,
  shownRun,
  liveSteps,
  numbers,
  problems,
  singleResult,
  sendError,
  flowRunning,
  readOnly,
  askConfirm,
  onOpenSettings,
  onClose,
}: Props) {
  // By step, not by this panel: it shows whichever step is chosen, and a send goes on without it.
  const job = `flow-step:${flowId}:${node.id}`;
  const sends = useRuns("send");
  const sending = sends.find((r) => r.item === sendItem(job) && r.running);
  const setSendError = (why: string | null) => {
    const { [node.id]: _, ...rest } = flowViews.get(flowId).singleErrors;
    flowViews.set(flowId, { singleErrors: why ? { ...rest, [node.id]: why } : rest });
  };
  // Also the secrets changed or removed since: an older run can hold them.
  const secrets = [...new Set([...storedSecrets(), ...knownSecrets()])];
  const mask = (text: string) => maskSecrets(text, secrets);
  const envVars = useMemo(() => environmentVars(env ?? undefined), [env]);
  const lastStep = useMemo(() => lastStepForNode(shownRun?.steps, node.id), [shownRun?.steps, node.id]);
  const lastCall = useMemo(() => stepLastCall(lastStep), [lastStep]);

  const mine = problems.filter((p) => p.nodeId === node.id);

  // Prefer a fresh "Send just this step" result if newer than the shown run.
  const useSingle =
    !readOnly &&
    singleResult &&
    (!shownRun?.startedAt || Date.parse(singleResult.sentAt) >= shownRun.startedAt);
  const shownOutcome = useSingle ? singleResult.outcome : lastCall?.outcome ?? null;
  // The environment of what is shown; before that, the one a send would use.
  const envName = useSingle ? singleResult.envName : (lastStep && shownRun?.environmentName) || env?.name || "";
  const subtitle = stepDetailSubtitle(node, items, envName);

  const went = Boolean(useSingle || lastStep);
  const inputs = useMemo(() => {
    if (node.type !== "run-request") return [];
    if (useSingle) return singleResult.inputs;
    if (lastStep) return describeRunInputs(lastStep, node, items, shownRun?.steps ?? [], numbers);
    return describeStepInputs(node, flow, items, envVars, shownRun?.steps, numbers);
  }, [useSingle, singleResult, lastStep, node, flow, items, envVars, shownRun?.steps, numbers]);

  const sentLine = useMemo(() => formatSentLine(shownOutcome, mask), [shownOutcome, mask]);
  const bodyText = useMemo(() => formatResponseBody(shownOutcome, mask), [shownOutcome, mask]);

  const handleSendJustThis = () => {
    if (node.type !== "run-request" || flowRunning || sending) return;
    setSendError(null);
    const plan = planSingleStepSend(node, flow, items, envVars, liveSteps ?? shownRun?.steps, numbers);
    if (!plan.ok) {
      setSendError(plan.why);
      return;
    }
    const run = sendJob(job, plan.def, env, {
      vars: () => plan.vars,
      onAnswer: ({ outcome, used }) => {
        if (!findFlow(flowId)) return;
        const cur = flowViews.get(flowId).singleResults;
        flowViews.set(flowId, {
          singleResults: {
            ...cur,
            [node.id]: { sentAt: new Date().toISOString(), outcome, envName: env?.name ?? "", inputs: withSentValues(plan.inputs, used) },
          },
        });
      },
      onSaved: () => {},
    });
    startRun(run, {
      ask: askConfirm(env, "Send just this step", plan.def.name || "Step"),
      onBusy: () => setSendError("This step is already sending."),
    });
  };

  const title = stepNumber !== undefined
    ? `${useSingle ? `Step ${stepNumber}, just sent` : lastStep ? `Step ${stepNumber}, last run` : `Step ${stepNumber}`}`
    : "Step details";

  return (
    <aside className="flow-panel step-detail-panel" aria-label="Step details">
      <div className="step-detail-head">
        <div style={{ minWidth: 0 }}>
          <h3 className="step-detail-title">{title}</h3>
          {subtitle && <p className="step-detail-subtitle">{subtitle}</p>}
        </div>
        <div className="step-detail-head-actions flex items-center gap-0.5">
          {!readOnly && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={onOpenSettings}
              aria-label="Open all step settings"
              title="All step settings"
            >
              <SlidersHorizontal className="size-3.5" />
            </Button>
          )}
          <Button type="button" variant="ghost" size="icon-xs" onClick={onClose} aria-label="Close step details" title="Close">
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      {mine.map((p, i) => (
        <Alert key={i} variant={p.level === "error" ? "destructive" : "warning"} className={`small flow-problem ${p.level} py-1.5 text-xs`}>
          <AlertDescription>{p.message}</AlertDescription>
        </Alert>
      ))}

      {node.type === "run-request" && (
        <>
          <section className="step-detail-section" aria-label={went ? "What went in" : "What will go in"}>
            <h4>{went ? "What went in" : "What will go in"}</h4>
            {inputs.length === 0 ? (
              <p className="muted small">No placeholder values.</p>
            ) : (
              <ul className="step-detail-inputs">
                {inputs.map((entry) => (
                  <li key={entry.name} className={`step-detail-input-row ${entry.missing ? "missing" : ""}`}>
                    <span className="step-detail-var">{`{{${entry.name}}}`}</span>
                    {entry.missing ? (
                      <span className="step-detail-src tone-bad">{entry.source}</span>
                    ) : (
                      <>
                        <span className="step-detail-val">{mask(entry.value ?? "")}</span>
                        <span className="step-detail-src">{entry.source}</span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="step-detail-section" aria-label="Sent">
            <h4>Sent</h4>
            {sentLine ? (
              <div className="step-detail-sent">{sentLine}</div>
            ) : (
              <p className="muted small">Not sent yet.</p>
            )}
          </section>

          <section className="step-detail-section" aria-label="Came back">
            <h4>Came back</h4>
            {shownOutcome ? (
              <>
                <div className="step-meta flex items-center gap-2">
                  {shownOutcome.ok ? (
                    <Badge variant={statusTone(shownOutcome.response.status) === "ok" ? "success" : statusTone(shownOutcome.response.status) === "bad" ? "destructive" : "warning"} className="step-status-code font-mono text-[10px]">
                      {shownOutcome.response.status} {shownOutcome.response.statusText}
                    </Badge>
                  ) : (
                    <Badge variant="destructive" className="step-status-code text-[10px]">Error</Badge>
                  )}
                  <span className="step-duration font-mono text-[11px] tabular-nums text-muted-foreground">
                    {formatMs(shownOutcome.ok ? shownOutcome.response.durationMs : shownOutcome.durationMs)}
                  </span>
                </div>
                <pre className="step-detail-code">{bodyText}</pre>
              </>
            ) : (
              <p className="muted small">Run the flow or send this step to see its answer.</p>
            )}
          </section>

          {!readOnly && (
            <div className="step-detail-send-wrap flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="link"
                size="xs"
                className="link-btn h-auto p-0"
                disabled={flowRunning || Boolean(sending)}
                onClick={handleSendJustThis}
              >
                {sending ? "Sending..." : "Send just this step"}
              </Button>
              {sending && (
                <Button type="button" variant="link" size="xs" className="link-btn h-auto p-0" onClick={() => stop(sending.id)}>
                  Stop
                </Button>
              )}
              {sendError && (
                <p className="step-inline-error" role="status">
                  {sendError}
                </p>
              )}
            </div>
          )}
        </>
      )}

      {node.type !== "run-request" && (
        <section className="step-detail-section" aria-label="Last run">
          <h4>Last run</h4>
          {lastStep ? (
            <>
              <div className="step-meta">
                <span className={`step-status-code ${lastStep.status === "failed" ? "tone-bad" : lastStep.status === "passed" ? "tone-ok" : ""}`}>
                  {lastStep.status}
                </span>
                <span className="step-duration">{formatMs(lastStep.durationMs)}</span>
              </div>
              {lastStep.notes.length > 0 && (
                <ul className="flow-report-notes small">
                  {lastStep.notes.map((n, i) => (
                    <li key={i}>{mask(n)}</li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="muted small">Not run yet.</p>
          )}
        </section>
      )}

      {!readOnly && (
        <>
          <Separator className="my-2" />
          <div className="flow-panel-foot">
            <Button type="button" variant="secondary" size="sm" onClick={onOpenSettings}>
              All step settings
            </Button>
          </div>
        </>
      )}
    </aside>
  );
}
