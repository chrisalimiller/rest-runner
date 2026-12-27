import { useMemo, useState } from "react";
import { environmentVars, type Environment } from "../../../lib/environments";
import { formatMs, statusTone } from "../../../lib/earlierSends";
import { flowViews, type SingleStepResult } from "../../../lib/flows/flowView";
import type { FlowItems } from "../../../lib/flows/items";
import {
  describeStepInputs,
  formatResponseBody,
  formatSentLine,
  lastStepForNode,
  planSingleStepSend,
  stepDetailSubtitle,
  stepLastCall,
} from "../../../lib/flows/steps";
import type { Flow, FlowNode } from "../../../lib/flows/types";
import type { FlowProblem } from "../../../lib/flows/validate";
import { sendJob } from "../../../lib/runs/jobs/send";
import { startRun } from "../../../lib/runs/startRun";
import { currentMasker } from "../../../lib/secrets";
import { CloseIcon, SlidersIcon } from "../../shell/Icons";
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
  flowRunning,
  readOnly,
  askConfirm,
  onOpenSettings,
  onClose,
}: Props) {
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const mask = currentMasker();
  const envVars = useMemo(() => environmentVars(env ?? undefined), [env]);
  const lastStep = useMemo(() => lastStepForNode(shownRun?.steps, node.id), [shownRun?.steps, node.id]);
  const lastCall = useMemo(() => stepLastCall(lastStep), [lastStep]);

  const envName = shownRun?.environmentName || env?.name || "";
  const subtitle = stepDetailSubtitle(node, items, envName);
  const mine = problems.filter((p) => p.nodeId === node.id);

  // Prefer a fresh "Send just this step" result if newer than the shown run.
  const useSingle =
    singleResult &&
    (!shownRun?.startedAt || Date.parse(singleResult.sentAt) >= shownRun.startedAt);
  const shownOutcome = useSingle ? singleResult.outcome : lastCall?.outcome ?? null;

  const inputs = useMemo(
    () => (node.type === "run-request" ? describeStepInputs(node, flow, items, envVars, shownRun?.steps, numbers) : []),
    [node, flow, items, envVars, shownRun?.steps, numbers],
  );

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
    const job = sendJob(`flow-step:${flowId}:${node.id}`, plan.def, env, {
      vars: () => plan.vars,
      onAnswer: ({ outcome }) => {
        setSending(false);
        const cur = flowViews.get(flowId).singleResults;
        flowViews.set(flowId, {
          singleResults: {
            ...cur,
            [node.id]: { sentAt: new Date().toISOString(), outcome, envName: env?.name ?? "" },
          },
        });
      },
      onSaved: () => {},
    });
    startRun(job, {
      ask: askConfirm(env, "Send just this step", plan.def.name || "Step"),
      onStarted: () => setSending(true),
      onBusy: () => setSendError("This step is already sending."),
    });
  };

  const title = stepNumber !== undefined
    ? `${useSingle ? `Step ${stepNumber}, just sent` : shownRun ? `Step ${stepNumber}, last run` : `Step ${stepNumber}`}`
    : "Step details";

  return (
    <aside className="flow-panel step-detail-panel" aria-label="Step details">
      <div className="step-detail-head">
        <div style={{ minWidth: 0 }}>
          <h3 className="step-detail-title">{title}</h3>
          {subtitle && <p className="step-detail-subtitle">{subtitle}</p>}
        </div>
        <div className="step-detail-head-actions">
          {!readOnly && (
            <button
              type="button"
              className="icon-btn"
              onClick={onOpenSettings}
              aria-label="Open all step settings"
              title="All step settings"
            >
              <SlidersIcon size={14} />
            </button>
          )}
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close step details" title="Close">
            <CloseIcon />
          </button>
        </div>
      </div>

      {mine.map((p, i) => (
        <p key={i} className={`small flow-problem ${p.level}`}>
          {p.message}
        </p>
      ))}

      {node.type === "run-request" && (
        <>
          <section className="step-detail-section" aria-label="What went in">
            <h4>What went in</h4>
            {inputs.length === 0 ? (
              <p className="muted small">No placeholder values.</p>
            ) : (
              <ul className="step-detail-inputs">
                {inputs.map((entry) => (
                  <li key={entry.name} className={`step-detail-input-row ${entry.missing ? "missing" : ""}`}>
                    <span className="step-detail-var">{`{{${entry.name}}}`}</span>
                    {entry.missing ? (
                      <span className="step-detail-src tone-bad">missing</span>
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
                <div className="step-meta">
                  {shownOutcome.ok ? (
                    <span className={`step-status-code tone-${statusTone(shownOutcome.response.status)}`}>
                      {shownOutcome.response.status} {shownOutcome.response.statusText}
                    </span>
                  ) : (
                    <span className="step-status-code tone-bad">Error</span>
                  )}
                  <span className="step-duration">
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
            <div className="step-detail-send-wrap">
              <button
                type="button"
                className="link-btn"
                disabled={flowRunning || sending}
                onClick={handleSendJustThis}
              >
                {sending ? "Sending..." : "Send just this step"}
              </button>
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
        <div className="flow-panel-foot">
          <button type="button" className="secondary" onClick={onOpenSettings}>
            All step settings
          </button>
        </div>
      )}
    </aside>
  );
}
