import type { ItemKind } from "./tabs";

/** A place in the app. Every link between pages, Quick open and the status bar go through `navigate`. */
export type Target =
  | { kind: "request"; id: string }
  | { kind: "example"; id: string }
  /** A past send, in a tab of its request. */
  | { kind: "send"; id: string }
  | { kind: "suite"; id: string; caseId?: string }
  | { kind: "flow"; id: string; nodeId?: string }
  /** A flow showing the report of one of its runs. */
  | { kind: "flow-run"; id: string }
  | { kind: "tool"; id: string; editing?: boolean }
  /** The CSV run of a request that is going on, also when its tab was closed. */
  | { kind: "csv"; requestId: string }
  /** A saved or running run of any kind, in Runs. */
  | { run: string };

export const itemTarget = (kind: ItemKind, id: string): Target => ({ kind, id });

type Navigator = (target: Target, permanent: boolean) => void;

let go: Navigator | null = null;
const waiting: [Target, boolean][] = [];

/** `permanent`: in a tab that stays, not the one the next single click reuses. */
export function navigate(target: Target, permanent = true): void {
  if (go) go(target, permanent);
  else waiting.push([target, permanent]);
}

/** The window says how to get to places. What was asked for before it was there is done now. */
export function setNavigator(next: Navigator): () => void {
  go = next;
  for (const [target, permanent] of waiting.splice(0)) next(target, permanent);
  return () => {
    if (go === next) go = null;
  };
}
