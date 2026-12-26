import type { Environment } from "../environments";
import { askBeforeProduction, loadConfirmProduction, type ProductionAsk } from "../productionGuard";
import { start, type RunJob, type RunKind } from "./registry";

/** Who asks before a run on production, and what the question names. */
export interface AskFirst {
  /** The environment the run uses. The job must already hold it. */
  env: Environment | null;
  what: string;
  /** Shows the question. Null: there is none, and one still open is out of date. */
  show: (question: ProductionAsk | null) => void;
}

export interface StartOptions {
  /** False only for a run that nobody started by hand, or of a kind that never asks. */
  ask: AskFirst | false;
  /** The run was accepted. */
  onStarted?: (runId: string) => void;
  /** The item was already running, perhaps only since the question was shown. */
  onBusy?: () => void;
}

/** The one way to start a run: now, or after the question about production was confirmed. */
export function startRun<K extends RunKind>(job: RunJob<K>, { ask, onStarted, onBusy }: StartOptions): void {
  const go = () => {
    const id = start(job);
    if (id === null) onBusy?.();
    else onStarted?.(id);
  };
  if (ask) ask.show(askBeforeProduction(ask.env, ask.what, loadConfirmProduction(), go));
  else go();
}
