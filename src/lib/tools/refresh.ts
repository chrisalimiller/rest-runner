import { resolveInputs } from "./engine";
import { inputOfRef } from "./inputs";
import { rememberedIndex } from "./lists";
import type { SessionState } from "./session";
import type { CallResult, ListPick, RefreshSeconds, Tool, ToolList, ToolRefresh } from "./types";
import { callView } from "./view";

/**
 * Auto-refresh of a tool in Use mode, as plain decisions: when the next run is due, why refreshing is paused, what to keep
 * when a run fails. Nothing here reads the clock or the page; the caller passes `now` and the state it sees, so every rule
 * can be tested without waiting. The only thing that waits is RefreshTimer, which takes its timer from the caller.
 */

export function refreshLabel(seconds: RefreshSeconds | undefined): string {
  if (seconds === undefined) return "Off";
  return seconds < 60 ? `${seconds} s` : `${seconds / 60} min`;
}

/** What the choice in a select (`""` for Off, else the seconds) means. The caller only offers REFRESH_SECONDS. */
export function refreshFromValue(value: string): ToolRefresh | undefined {
  return value === "" ? undefined : { everySeconds: Number(value) as RefreshSeconds };
}

/** The tool with its refresh setting changed; `undefined` turns it off and leaves no key behind. */
export function withRefresh(tool: Tool, refresh: ToolRefresh | undefined): Tool {
  const { refresh: _old, ...rest } = tool;
  return refresh ? { ...rest, refresh } : rest;
}

// ---- when the next run is due ----

export type RefreshPlan =
  /** The tool does not refresh. */
  | { kind: "off" }
  /** It refreshes, but something is missing. `reason` is ready to show. */
  | { kind: "paused"; reason: string }
  /** Nothing is due now and nothing is scheduled: a run is in flight, or the tool is not on screen. Ask again when that changes. */
  | { kind: "hold" }
  /** The next run is due in `inMs` (0: it is overdue, run now). */
  | { kind: "at"; inMs: number };

export interface RefreshInput {
  refresh: ToolRefresh | undefined;
  /** From refreshBlocker. */
  pausedReason: string | null;
  /** When the last run ended, in ms. Null before the first one. */
  lastEnd: number | null;
  now: number;
  /** A lookup, a refresh or a block's own run is still going (see runInFlight). */
  inFlight: boolean;
  /** The tool's tab is shown and the page is visible. A hidden tool does not refresh; once shown again it catches up at once if overdue. */
  visible: boolean;
}

/**
 * When to run next. The window being focused or not is not an input: a dashboard on a second screen is visible and must keep
 * refreshing while another window has the focus.
 */
export function refreshPlan(i: RefreshInput): RefreshPlan {
  if (!i.refresh) return { kind: "off" };
  if (i.pausedReason !== null) return { kind: "paused", reason: i.pausedReason };
  if (i.inFlight || !i.visible || i.lastEnd === null) return { kind: "hold" };
  const every = i.refresh.everySeconds * 1000;
  // A clock that went back must not push the next run past one interval.
  return { kind: "at", inMs: Math.min(every, Math.max(0, i.lastEnd + every - i.now)) };
}

/** A run that has not ended: no new one may start (so runs never overlap). */
export function runInFlight(s: Pick<SessionState, "running" | "refreshing" | "recording" | "sending">): boolean {
  return s.running || s.refreshing || s.recording || s.sending.length > 0;
}

// ---- when refreshing cannot go on ----

/** The labels of inputs a lookup call cannot do without and that are empty (no value typed, no default, nothing else to fall back on). */
export function missingInputs(tool: Tool, inputs: Record<string, string>): string[] {
  const values = resolveInputs(tool, inputs);
  const needed = new Set<string>();
  for (const call of tool.calls) {
    if (call.write) continue;
    for (const m of Object.values(call.mappings)) {
      const input = m.input !== undefined && !m.call && !m.fixed ? inputOfRef(tool, m.input) : null;
      if (input) needed.add(input.name);
    }
  }
  // An input filled from a request has its value only once that request has answered, so it is never missing before the lookup.
  return tool.inputs.filter((i) => needed.has(i.name) && i.kind !== "select-from-call" && (values[i.name] ?? "").trim() === "").map((i) => i.label || i.name);
}

export interface RefreshView {
  inputs: Record<string, string>;
  /** A saved lookup is on screen. */
  viewing: boolean;
  running: boolean;
  /** The user pressed Stop on the run on screen. */
  stopped: boolean;
  /** When the last run ended; null before a lookup has been made now. */
  ranAt: number | null;
}

/**
 * Why a tool that is set to refresh cannot, as a sentence to show, or null when it can. Only lookup calls ever run by themselves:
 * write calls (Action buttons) wait for a click.
 * `problem`: the first error of validateTool, since Look up refuses to start with one.
 */
export function refreshBlocker(tool: Tool, s: RefreshView, problem: string | null): string | null {
  if (s.running) return null;
  if (problem) return problem;
  if (s.viewing) return "Showing a saved lookup. Look up to refresh live answers.";
  if (s.ranAt === null) return "Look up once to start refreshing.";
  if (s.stopped) return "Stopped. Look up to start refreshing again.";
  const missing = missingInputs(tool, s.inputs);
  return missing.length > 0 ? `Fill in ${missing.join(", ")} to keep refreshing.` : null;
}

// ---- what a run leaves on screen ----

/** A call whose answer is a good one: it came back without an error status, and a per-item call has no failed item. */
export function isGoodResult(r: CallResult): boolean {
  const v = callView({ result: r, sending: false, lookingUp: false });
  return v.kind === "ok" || (v.kind === "each" && v.failed === 0);
}

/**
 * The answers to show after a refresh: each new answer replaces the old one, except a failed one when the old one was good.
 * That old answer stays, and its call id is in `failed`. A call that was already failing shows its new answer.
 */
export function mergeRefresh(prior: Record<string, CallResult>, fresh: readonly CallResult[]): { results: Record<string, CallResult>; failed: string[] } {
  const results = { ...prior };
  const failed: string[] = [];
  for (const r of fresh) {
    const before = prior[r.callId];
    if (!isGoodResult(r) && before && isGoodResult(before)) failed.push(r.callId);
    else results[r.callId] = r;
  }
  return { results, failed };
}

/** The quiet line for calls that could not refresh, or "" when all did. */
export function refreshNote(tool: Tool, failedIds: readonly string[]): string {
  const names = tool.calls.filter((c) => failedIds.includes(c.id)).map((c) => c.name || "A call");
  if (names.length === 0) return "";
  return `Could not refresh ${names.length > 3 ? `${names.length} calls` : names.join(", ")}. Showing the earlier values.`;
}

// ---- picks, made without asking ----

/** The row of a pick-a-row call to use again: the one picked before. First row when nothing was offered before; none when the user chose none. */
export function refreshPickRow(prev: CallResult | undefined, rows: readonly unknown[]): number | null {
  if (prev?.picked && prev.picked.index < rows.length) return prev.picked.index;
  return prev?.rowCount !== undefined ? null : 0;
}

/** The item of a list to use again: the one with the label picked before, else (for a list without labels) the same position. None when nothing was picked. */
export function refreshPickItem(list: ToolList, items: readonly unknown[], prev: ListPick | undefined): number | null {
  const again = rememberedIndex(list, items, prev);
  if (again !== null || !prev || prev.key) return again;
  return prev.index < items.length ? prev.index : null;
}

// ---- "Updated 40 s ago" ----

export function agoLabel(elapsedMs: number): string {
  const ms = Math.max(0, elapsedMs);
  if (ms < 1000) return "just now";
  if (ms < 60_000) return `${Math.floor(ms / 1000)} s ago`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min ago`;
  return `${Math.floor(ms / 3_600_000)} h ago`;
}

/** How long until agoLabel says something different. */
export function agoTickMs(elapsedMs: number): number {
  const ms = Math.max(0, elapsedMs);
  const unit = ms < 60_000 ? 1000 : ms < 3_600_000 ? 60_000 : 3_600_000;
  return unit - (ms % unit);
}

// ---- the timer ----

export interface RefreshClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * Holds the one timer that starts the next run. `follow` makes it match a plan, whatever it did before, so calling it
 * again with the same plan (or after a crash of the caller's own bookkeeping) is harmless. It never runs twice for one plan.
 */
export class RefreshTimer {
  private handle: unknown = null;

  constructor(
    private readonly clock: RefreshClock,
    private readonly run: () => void,
  ) {}

  follow(plan: RefreshPlan) {
    this.cancel();
    if (plan.kind !== "at") return;
    this.handle = this.clock.setTimeout(() => {
      this.handle = null;
      this.run();
    }, plan.inMs);
  }

  cancel() {
    if (this.handle === null) return;
    this.clock.clearTimeout(this.handle);
    this.handle = null;
  }
}
