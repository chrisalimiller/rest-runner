import { useSyncExternalStore } from "react";
import { ACTIVE_ENV_KEY, isString, load, save } from "./storage";

/**
 * The one environment selected for the whole app. Requests, Testing, Flows and every tool that follows the app read it here, so
 * switching it in one section switches it in all of them. Null means "No environment".
 */
let selected: string | null | undefined;
const listeners = new Set<() => void>();

export function getActiveEnvironmentId(): string | null {
  if (selected === undefined) selected = load<string | null>(ACTIVE_ENV_KEY, null, isString);
  return selected;
}

/** Applies to this session even when storage refuses it. */
export function setActiveEnvironmentId(id: string | null): void {
  if (id === getActiveEnvironmentId()) return;
  selected = id;
  save(ACTIVE_ENV_KEY, id);
  for (const listener of [...listeners]) listener();
}

export function subscribeActiveEnvironment(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useActiveEnvironmentId(): string | null {
  return useSyncExternalStore(subscribeActiveEnvironment, getActiveEnvironmentId, getActiveEnvironmentId);
}
