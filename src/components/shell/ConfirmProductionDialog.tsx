import { useEffect, useState, type KeyboardEvent } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Environment } from "../../lib/environments";
import { askBeforeProduction, loadConfirmProduction, type ProductionAsk } from "../../lib/productionGuard";
import type { RequestTarget } from "../../lib/requestSummary";
import type { AskFirst } from "../../lib/runs/startRun";
import { AlertIcon } from "./Icons";
import { Modal } from "./Modal";
import "./confirmProduction.css";

export function preventRepeatedButtonActivation(event: KeyboardEvent) {
  if (event.repeat && (event.key === "Enter" || event.key === " ") && event.target instanceof HTMLButtonElement) {
    event.preventDefault();
  }
}

/** Asks before something is sent to an environment flagged as production. `what` is e.g. "Send" or "Run 12 requests". */
export function ConfirmProductionDialog({
  envName,
  what,
  targetName,
  note,
  requestTarget,
  onConfirm,
  onCancel,
}: {
  envName: string;
  what: string;
  targetName?: string;
  note?: string;
  requestTarget?: RequestTarget;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const single = what === "Send";
  const rows = /^Send .*rows?\b/.test(what);
  const relation = single || rows ? "to" : "on";
  const of = rows ? " of" : "";
  const target = targetName ? `${of} “${targetName}”` : "";
  const label = `${what}${target} ${relation} ${envName}?`;
  return (
    <Modal label={label} onClose={onCancel} className="production-confirm">
      <div className="production-confirm-content">
        <p className="production-confirm-label">
          <span aria-hidden="true" />
          Production environment
        </p>
        <h3>
          {what}
          {targetName && (
            <>
              {of} “<bdi>{targetName}</bdi>”
            </>
          )}{" "}
          {relation} <bdi>{envName}</bdi>?
        </h3>
        <p className="production-confirm-description">
          {single ? "This sends a real request to your production environment." : "This sends real requests to your production environment."}
        </p>
        {requestTarget && (
          "error" in requestTarget ? (
            <Alert variant="destructive" className="mt-3">
              <AlertIcon size={15} />
              <AlertDescription>{requestTarget.error}</AlertDescription>
            </Alert>
          ) : (
            <p className="production-confirm-description mt-2">
              <code className="rounded border border-border/80 bg-muted/60 px-2 py-1.5 font-mono text-xs text-foreground">
                {requestTarget.method} {requestTarget.url}
              </code>
              {requestTarget.beforeScript && (
                <>
                  <br />
                  The pre-request script can change the target.
                </>
              )}
            </p>
          )
        )}
        {note && <p className="production-confirm-description mt-2">{note}</p>}
        {rows && (
          <p className="production-confirm-description mt-2">
            Each row fills in its own values. Open a row to see what it sends.
          </p>
        )}
        <p className="muted small mt-3 text-xs text-muted-foreground">
          You can turn this prompt off in Settings, under General.
        </p>
        <div className="production-confirm-actions">
          <Button variant="secondary" className={cn("secondary")} onClick={onCancel} autoFocus>
            Cancel
          </Button>
          {/* The second click of a double click on the button that asked can land here. It is not an answer. */}
          <Button
            variant="secondary"
            className="secondary production-confirm-send"
            onClick={(e) => e.detail < 2 && onConfirm()}
          >
            {what} {relation} <bdi>{envName}</bdi>
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * The confirmation for a section's run buttons. `startOrAsk` starts the run, or shows `dialog` first; `start` must
 * use the `env` passed here. Leaving the page or the tab (`active` false) drops an unanswered question, so nothing runs.
 */
export function useProductionConfirm(active: boolean) {
  const [ask, setAsk] = useState<(ProductionAsk & { targetName: string; requestTarget?: RequestTarget }) | null>(null);
  useEffect(() => {
    if (!active) setAsk(null);
  }, [active]);
  const show = (targetName: string, requestTarget?: RequestTarget) => (question: ProductionAsk | null) =>
    setAsk(question && { ...question, targetName: targetName.trim() || "(unnamed)", requestTarget });
  const startOrAsk = (env: Environment | null, what: string, targetName: string, start: () => void) =>
    show(targetName)(askBeforeProduction(env, what, loadConfirmProduction(), start));
  const askFor = (env: Environment | null, what: string, targetName: string, requestTarget?: RequestTarget): AskFirst => ({
    env,
    what,
    show: show(targetName, requestTarget),
  });
  const dialog = ask && (
    <ConfirmProductionDialog
      envName={ask.envName}
      what={ask.what}
      targetName={ask.targetName}
      requestTarget={ask.requestTarget}
      onCancel={() => setAsk(null)}
      onConfirm={() => {
        setAsk(null);
        ask.confirm();
      }}
    />
  );
  return { startOrAsk, askFor, dialog };
}
