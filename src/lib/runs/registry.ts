import { newId } from "../ids";
import { createWorkerScriptRunner, type ScriptRunner } from "../testing/scriptRunner";
import type { CsvView } from "./jobs/csv";
import type { FlowView } from "./jobs/flow";
import type { LookupView } from "./jobs/lookup";
import type { SendView } from "./jobs/send";
import type { SuiteView } from "./jobs/suite";
import { onRunsRemoved } from "./runStore";

/**
 * Every run that is going on, whoever started it. A run belongs to the app: a page only watches it, so closing the page
 * does not end it. Only startRun.ts may call `start`: it holds the question asked before a run on production.
 */

interface RunViews {
  csv: CsvView;
  suite: SuiteView;
  flow: FlowView;
  lookup: LookupView;
  send: SendView;
}

export type RunKind = keyof RunViews;

export interface LiveRun<K extends RunKind = RunKind> {
  id: string;
  kind: K;
  /** What it runs, such as "suite:<id>". One item runs once at a time. */
  item: string;
  name: string;
  running: boolean;
  view: RunViews[K];
  /** A CSV run that was deleted for good while a tab may still show its results. A tab opened now starts without it. */
  removed?: true;
}

export interface RunHandle<K extends RunKind> {
  id: string;
  startedAt: Date;
  signal: AbortSignal;
  abort: () => void;
  /** This run's own script runner. It is closed when the run ends. */
  scripts: ScriptRunner;
  /** Something changed: `view` is asked for what to show now, at most every VIEW_MS, or `atOnce` for an answer to a click. */
  show(view: () => RunViews[K], atOnce?: true): void;
  /** The work is done and the item is free again. Saving may go on; `show` still works. */
  end(view: RunViews[K]): void;
}

export interface RunJob<K extends RunKind> {
  kind: K;
  item: string;
  name: string;
  view: RunViews[K];
  /** Its page keeps the result itself, so nothing stays here once it is over. */
  brief?: true;
  /** Settles when the run is saved, or when that failed. */
  run(handle: RunHandle<K>): Promise<void>;
}

interface Entry {
  run: LiveRun;
  controller: AbortController;
  pending: (() => LiveRun["view"]) | null;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const VIEW_MS = 150;
/** Ended runs that stay here, so that a page opened again shows them at once. */
const KEEP_ENDED = 10;

const entries = new Map<string, Entry>();
const pending = new Set<Entry>();
const listeners = new Set<() => void>();
let snapshot: readonly LiveRun[] = [];

function changed(): void {
  snapshot = [...entries.values()].map((e) => e.run);
  for (const l of [...listeners]) l();
}

function update(entry: Entry, patch: Partial<LiveRun>): void {
  entry.run = { ...entry.run, ...patch } as LiveRun;
  // A newer run of the item may have taken its place while this one was being saved.
  if (entries.get(entry.run.item) === entry) changed();
}

function flush(entry: Entry): void {
  clearTimeout(entry.timer);
  entry.timer = undefined;
  const view = entry.pending;
  entry.pending = null;
  if (view) update(entry, { view: view() });
}

/** Starts the job and returns the run's id. Null when its item is already running. */
export function start<K extends RunKind>(job: RunJob<K>): string | null {
  if (entries.get(job.item)?.run.running) return null;
  const id = newId();
  const controller = new AbortController();
  const entry: Entry = { run: { id, kind: job.kind, item: job.item, name: job.name, running: true, view: job.view } as LiveRun, controller, pending: null, timer: undefined };
  pending.add(entry);
  entries.delete(job.item);
  entries.set(job.item, entry);
  const scripts = createWorkerScriptRunner();
  const handle: RunHandle<K> = {
    id,
    startedAt: new Date(),
    signal: controller.signal,
    abort: () => controller.abort(),
    scripts: scripts.run,
    show: (view, atOnce) => {
      entry.pending = view;
      if (atOnce) flush(entry);
      else entry.timer ??= setTimeout(() => flush(entry), VIEW_MS);
    },
    end: (view) => {
      entry.pending = null;
      clearTimeout(entry.timer);
      entry.timer = undefined;
      scripts.dispose();
      update(entry, { running: false, view });
    },
  };
  changed();
  const settle = () => {
    flush(entry);
    scripts.dispose();
    pending.delete(entry);
    if (job.brief && entries.get(job.item) === entry) entries.delete(job.item);
    // One that could not be saved exists only here.
    const ended = [...entries].filter(([, e]) => !pending.has(e) && !e.run.view.saveError);
    for (const [item] of ended.slice(0, Math.max(0, ended.length - KEEP_ENDED))) entries.delete(item);
    entry.run = { ...entry.run, running: false } as LiveRun;
    changed();
  };
  // A job reports its own failures. One that throws all the same must not block its item for good.
  void job.run(handle).catch((e) => console.error("A run ended with an error", e)).finally(settle);
  return id;
}

export function stop(runId: string): void {
  entryOf(runId)?.controller.abort();
}

const entryOf = (runId: string) => [...entries.values()].find((e) => e.run.id === runId);

export function watch(item: string): LiveRun | undefined {
  return entries.get(item)?.run;
}

/** The latest run of every item. The same list until something changes. */
export function runs(): readonly LiveRun[] {
  return snapshot;
}

export function running(): LiveRun[] {
  return snapshot.filter((r) => r.running);
}

/** Runs that a restart would cut off: also those that are only being saved. */
export function unsettled(): LiveRun[] {
  return [...pending].map((e) => e.run);
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const savedListeners = new Set<(kind: RunKind) => void>();

/** A run was saved, so the lists of saved runs are out of date. */
export function onRunSaved(listener: (kind: RunKind) => void): () => void {
  savedListeners.add(listener);
  return () => void savedListeners.delete(listener);
}
export function runSaved(kind: RunKind): void {
  for (const l of [...savedListeners]) l(kind);
}

export function resetRunsForTests(): void {
  for (const e of pending) e.controller.abort();
  pending.clear();
  entries.clear();
  changed();
}

// Only ended runs that were permanently removed leave; unsaved runs stay.
onRunsRemoved((removed) => {
  if (!removed?.length) return;
  const gone = new Set(removed);
  let dropped = false;
  for (const [item, entry] of entries) {
    if (!entry.run.running && !pending.has(entry) && !entry.run.view.saveError && gone.has(entry.run.id)) {
      // The Batch tab keeps the results on screen and can still pick columns from them.
      if (entry.run.kind === "csv") entry.run = { ...entry.run, removed: true };
      else entries.delete(item);
      dropped = true;
    }
  }
  if (dropped) changed();
});
