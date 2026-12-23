import type { Environment } from "./environments";
import { isBoolean, load, save } from "./storage";

export const CONFIRM_PRODUCTION_KEY = "rest-runner.confirm-production";

/** "Confirm before sending requests to a production environment". On unless the user turned it off. */
export function loadConfirmProduction(): boolean {
  return load<boolean>(CONFIRM_PRODUCTION_KEY, true, isBoolean);
}

export function saveConfirmProduction(on: boolean): boolean {
  return save(CONFIRM_PRODUCTION_KEY, on);
}

/** Only the explicit flag counts; the environment's name and colour are never looked at. */
export function isProductionEnv(env: Environment | null | undefined): boolean {
  return env?.isProduction === true;
}

/**
 * The display name of the environment to confirm a send to, or null when no confirmation is needed
 * (setting off, no environment, or an environment not flagged as production).
 */
export function productionToConfirm(env: Environment | null | undefined, enabled: boolean): string | null {
  if (!enabled || !env || !isProductionEnv(env)) return null;
  return env.name.trim() || "(unnamed)";
}

/** A run waiting for the person to confirm it. `confirm` starts it, the first time only. */
export interface ProductionAsk {
  envName: string;
  what: string;
  confirm: () => void;
}

/**
 * Starts a run the person asked for, or returns the question to put to them first. `env` is the environment the run
 * uses: `start` must already hold it, so changing the selection while the question is open cannot move the run.
 * Runs nobody started by hand (schedules) do not come through here.
 */
export function askBeforeProduction(env: Environment | null | undefined, what: string, enabled: boolean, start: () => void): ProductionAsk | null {
  const envName = productionToConfirm(env, enabled);
  if (envName === null) {
    start();
    return null;
  }
  let started = false;
  return {
    envName,
    what,
    confirm: () => {
      if (started) return;
      started = true;
      start();
    },
  };
}
