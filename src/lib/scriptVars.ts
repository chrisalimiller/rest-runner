import type { VarChange } from "./testing/types";
import type { Vars } from "./template";

/**
 * The script variables shared by every send. A send takes a start point, and when it finishes only
 * the names it changed are applied, so overlapping sends keep each other's writes and the last to
 * finish wins per name. A change made by hand after a send started wins over that send.
 * Only `vars` is saved.
 */
export interface ScriptVarsState {
  readonly vars: Vars;
  /** Counts the changes made by hand. */
  readonly revision: number;
  /** The revision of the last Clear all. */
  readonly clearedAt: number;
  /** The revision at which each name was last changed by hand. */
  readonly changedAt: ReadonlyMap<string, number>;
}

/** When a send started, in hand-made changes. */
export type SendStart = number & { readonly __brand: "SendStart" };

export type ManualChange = VarChange | { op: "clear" };

/** What the names one hand-made change touched held before it; undefined means the name was not set. */
export type ManualUndo = readonly (readonly [name: string, before: string | undefined])[];

export function initScriptVars(vars: Vars): ScriptVarsState {
  return { vars, revision: 0, clearedAt: 0, changedAt: new Map() };
}

export function startSend(state: ScriptVarsState): SendStart {
  return state.revision as SendStart;
}

function withChange(vars: Vars, change: VarChange): Vars {
  if (change.op === "set") return { ...vars, [change.name]: change.value };
  const { [change.name]: _gone, ...rest } = vars;
  return rest;
}

export function applySendChanges(state: ScriptVarsState, start: SendStart, changes: readonly VarChange[]): ScriptVarsState {
  if (state.clearedAt > start) return state;
  const allowed = changes.filter((c) => (state.changedAt.get(c.name) ?? 0) <= start);
  return allowed.length ? { ...state, vars: allowed.reduce(withChange, state.vars) } : state;
}

export function changeByHand(state: ScriptVarsState, change: ManualChange): { state: ScriptVarsState; undo: ManualUndo } {
  const names = change.op === "clear" ? Object.keys(state.vars) : [change.name];
  const undo: ManualUndo = names.map((name) => [name, Object.hasOwn(state.vars, name) ? state.vars[name] : undefined]);
  const revision = state.revision + 1;
  if (change.op === "clear") return { state: { ...state, vars: {}, revision, clearedAt: revision }, undo };
  return { state: { ...state, vars: withChange(state.vars, change), revision, changedAt: new Map(state.changedAt).set(change.name, revision) }, undo };
}

/** Undo is itself a change by hand, to the touched names only. */
export function undoByHand(state: ScriptVarsState, undo: ManualUndo): ScriptVarsState {
  return undo.reduce((s, [name, before]) => changeByHand(s, before === undefined ? { op: "unset", name } : { op: "set", name, value: before }).state, state);
}
