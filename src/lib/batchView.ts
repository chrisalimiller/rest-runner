import type { CsvFile, CsvView } from "./runs/jobs/csv";
import { csvItem } from "./runs/jobs/csv";
import { createItemState } from "./itemState";
import { latestOnly, loadSelection } from "./rowSelection";
import { runs, subscribe, watch, type LiveRun } from "./runs/registry";

/** What the Batch run pane of a tab shows: the chosen file, the rows and the run on screen. It is kept while another tab is open. */
export interface BatchView {
  file: CsvFile | null;
  selected: Set<number>;
  fileChanged: boolean;
  fileError: string | null;
  /** The run on screen. Closing the tab only stops watching: the run goes on, and a tab opened again finds it by its request. */
  shownRunId: string | null;
  run: CsvView | null;
  setupCollapsed: boolean;
  showPreview: boolean;
  showExport: boolean;
  filter: "all" | "failed";
  selectedCall: number | null;
  limit: number;
}

export const BATCH_PAGE = 500;

const EMPTY: BatchView = {
  file: null,
  selected: new Set(),
  fileChanged: false,
  fileError: null,
  shownRunId: null,
  run: null,
  setupCollapsed: false,
  showPreview: false,
  showExport: false,
  filter: "all",
  selectedCall: null,
  limit: BATCH_PAGE,
};

/** By tab id. */
export const batchViews = createItemState<BatchView>(EMPTY);
/** The tabs that have a view, each with its way to tell a slow file from one picked later. */
const known = new Map<string, ReturnType<typeof latestOnly>>();

const csvRun = (find: (r: LiveRun) => boolean) => runs().find((r): r is LiveRun<"csv"> => r.kind === "csv" && find(r));

/** Starts the tab's view with the run its request has going, or had last. */
export function openBatchView(tabId: string, requestId: string): void {
  if (known.has(tabId)) return;
  known.set(tabId, latestOnly());
  const latest = watch(csvItem(requestId)) as LiveRun<"csv"> | undefined;
  if (!latest || latest.removed) return;
  const { file, end } = latest.view;
  batchViews.set(tabId, { shownRunId: latest.id, run: latest.view, file, selected: loadSelection(file.id, file.name, file.data.rows.length).selected, setupCollapsed: !!end });
}

/** A file is being read for the tab. Returns whether it is still the last one picked. */
export const takeBatchPick = (tabId: string): (() => boolean) => known.get(tabId)?.() ?? (() => false);

export function dropBatchView(tabId: string): void {
  known.delete(tabId);
  batchViews.drop(tabId);
}

export function batchViewIds(): string[] {
  return [...known.keys()];
}

// The run on screen is followed here and not in the pane, which is not there while another tab is open.
subscribe(() => {
  for (const id of known.keys()) {
    const { shownRunId, run } = batchViews.get(id);
    const now = shownRunId ? csvRun((r) => r.id === shownRunId)?.view : undefined;
    if (!now || now === run) continue;
    // Deferring this to the page would let the open setup move it under the pointer.
    batchViews.set(id, { run: now, ...(run?.running && !now.running ? { setupCollapsed: true } : {}) });
  }
});
