import type { FlowRunSummary } from "../flows/types";
import { verdictOf } from "../runs/record";
import { onRunSaved, type RunKind } from "../runs/registry";
import { getStoredRun, listListings, onRunsRemoved } from "../runs/runStore";
import type { TestRunSummary } from "../testing/testRun";
import { libraryStore } from "./libraryStore";
import type { ItemKind } from "./tabs";

/** The result of the last saved run of every suite, flow and tool, as the sidebar shows it beside the name. */
export interface LastResult {
  tone: "ok" | "bad" | "muted";
  /** "3 failed", "Failed", "Stopped". Empty when it passed: the mark says it. */
  text: string;
  at: string;
  /** The run this result came from, so callers such as Where used can read its cause. */
  runId?: string;
}

let results: ReadonlyMap<string, LastResult> = new Map();
const listeners = new Set<() => void>();
export const lastResults = () => results;
export function subscribeLastResults(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const PASSED = { tone: "ok", text: "" } as const;
const STOPPED = { tone: "muted", text: "Stopped" } as const;

export function suiteResult(r: Pick<TestRunSummary, "failed" | "end" | "startedAt" | "broken">): LastResult {
  if (r.failed > 0) return { tone: "bad", text: `${r.failed} failed`, at: r.startedAt };
  if (r.broken) return { tone: "bad", text: "Cut off", at: r.startedAt };
  return { ...(r.end === "completed" ? PASSED : r.end === "cancelled" ? STOPPED : { tone: "bad" as const, text: "Failed" }), at: r.startedAt };
}
export function flowResult(r: Pick<FlowRunSummary, "failedSteps" | "end" | "startedAt" | "broken">): LastResult {
  if (r.broken) return { tone: "bad", text: "Cut off", at: r.startedAt };
  if (r.end === "failed") return { tone: "bad", text: r.failedSteps > 0 ? `${r.failedSteps} failed` : "Failed", at: r.startedAt };
  return { ...(r.end === "cancelled" ? STOPPED : PASSED), at: r.startedAt };
}

/** The first ended run of the item's own list, which holds suites inside flow runs too. */
async function lastOf(kind: ItemKind, id: string): Promise<LastResult | undefined> {
  for (const l of await listListings(`${kind}:${id}`, 5)) {
    if (kind === "tool") {
      const run = await getStoredRun(l.runId);
      const verdict = run && verdictOf(run.summary);
      if (!run || verdict === "running") continue;
      const { failed } = run.summary.counts;
      return { ...(verdict === "passed" ? PASSED : verdict === "stopped" ? STOPPED : { tone: "bad" as const, text: failed > 0 ? `${failed} failed` : "Failed" }), at: run.startedAt, runId: l.runId };
    }
    const row = l.row as ((TestRunSummary | FlowRunSummary) & { running?: boolean }) | undefined;
    if (!row || row.running) continue;
    return { ...(kind === "suite" ? suiteResult(row as TestRunSummary) : flowResult(row as FlowRunSummary)), runId: l.runId };
  }
  return undefined;
}

const LISTS = { suite: "suites", flow: "flows", tool: "tools" } as const;
/** The items a saved run can be the last run of. A flow run holds the runs of its suites. */
const TOUCHES: Partial<Record<RunKind, readonly ItemKind[]>> = { suite: ["suite"], flow: ["flow", "suite"], lookup: ["tool"] };

const wanted = new Set<ItemKind>();
let reading = false;
async function read(): Promise<void> {
  if (reading) return;
  reading = true;
  try {
    while (wanted.size > 0) {
      const kinds = [...wanted];
      wanted.clear();
      const found = await Promise.all(
        kinds.flatMap((kind) => (libraryStore.get()[LISTS[kind]] as { id: string }[]).map(async ({ id }) => [`${kind}:${id}`, await lastOf(kind, id).catch(() => undefined)] as const)),
      );
      const next = new Map([...results].filter(([key]) => !kinds.some((kind) => key.startsWith(`${kind}:`))));
      for (const [key, result] of found) if (result) next.set(key, result);
      if (next.size === results.size && [...next].every(([key, r]) => results.get(key)?.at === r.at && results.get(key)?.text === r.text)) continue;
      results = next;
      for (const l of [...listeners]) l();
    }
  } finally {
    reading = false;
  }
}
const refresh = (kinds: readonly ItemKind[]) => {
  for (const kind of kinds) wanted.add(kind);
  void read();
};

/** Keeps the results current for as long as the app is open. */
export function watchLastResults(): () => void {
  let { suites, flows, tools } = libraryStore.get();
  refresh(["suite", "flow", "tool"]);
  const offs = [
    onRunSaved((kind) => refresh(TOUCHES[kind] ?? [])),
    onRunsRemoved(() => refresh(["suite", "flow", "tool"])),
    // An item that came back, such as by Undo or an import, can have runs. An edit of one changes nothing here.
    libraryStore.subscribe(() => {
      const now = libraryStore.get();
      const kinds = ([["suite", suites, now.suites], ["flow", flows, now.flows], ["tool", tools, now.tools]] as const).filter(([, was, is]) => is.length > was.length).map(([kind]) => kind);
      ({ suites, flows, tools } = now);
      if (kinds.length > 0) refresh(kinds);
    }),
  ];
  return () => offs.forEach((off) => off());
}
