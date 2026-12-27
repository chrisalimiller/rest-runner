import { applySendChanges, changeByHand, initScriptVars, startSend, undoByHand, type ManualChange, type ScriptVarsState } from "./scriptVars";
import { isStringRecord, load } from "./storage";
import type { Vars } from "./template";
import type { VarChange } from "./testing/types";

/** The script variables of this session, for every place that sends: a tab in the Library, and a re-run in Runs. */

export const SCRIPT_VARS_KEY = "rest-runner.script-vars";

let state: ScriptVarsState | null = null;
const listeners = new Set<() => void>();
const now = () => (state ??= initScriptVars(load<Vars>(SCRIPT_VARS_KEY, {}, isStringRecord)));
/** Every write starts from the latest state, so overlapping sends and hand edits keep each other. */
function commit(next: ScriptVarsState) {
  if (next === state) return;
  state = next;
  for (const listener of [...listeners]) listener();
}

export const scriptValues = {
  get: (): Vars => now().vars,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  /** A change made by hand. Returns its undo. */
  change: (change: ManualChange) => {
    const made = changeByHand(now(), change);
    commit(made.state);
    return () => commit(undoByHand(now(), made.undo));
  },
  /** One send: the values it starts with, and then what its scripts changed. */
  forSend: () => {
    let start = startSend(now());
    return {
      vars: (): Vars => {
        start = startSend(now());
        return now().vars;
      },
      keep: (changes: readonly VarChange[] | undefined) => {
        if (changes) commit(applySendChanges(now(), start, changes));
      },
    };
  },
};
