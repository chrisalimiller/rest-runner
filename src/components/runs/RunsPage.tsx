import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { setActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { libraryStore } from "../../lib/library/libraryStore";
import { runSubjectSubtitle } from "../../lib/runs/cause";
import { verdictOf, type RunKind, type StoredRun } from "../../lib/runs/record";
import { readLastPassed } from "../../lib/runs/lastPassed";
import { onRunSaved, runs as getLiveRuns, stop as stopLiveRun, subscribe as subscribeLiveRuns, unsettled as unsettledLiveRuns, type LiveRun } from "../../lib/runs/registry";
import type { RerunAction, RerunPlan } from "../../lib/runs/rerun";
import {
  countPinnedRuns,
  deferDeleteRuns,
  getStoredRun,
  hasSuiteListings,
  isRunClearing,
  listPinnedRuns,
  listRunPage,
  listRunPageByKind,
  onRunsRemoved,
  readRun,
  setPinned,
  type SavedRun,
} from "../../lib/runs/runStore";
import { startRun } from "../../lib/runs/startRun";
import { currentMasker } from "../../lib/secrets";
import { RUN_LIMITS } from "../../lib/runs/trim";
import { openUpdateDialog } from "../../lib/updateDialog";
import { preventRepeatedButtonActivation, useProductionConfirm } from "../shell/ConfirmProductionDialog";
import { AlertIcon, CloseIcon, PinIcon, SearchIcon } from "../shell/Icons";
import { useToast } from "../shell/Toast";
import { useEnvironments } from "../useEnvironments";
import { SectionVariablesPanel } from "../variables/SectionVariablesPanel";
import { RunCompareView } from "./RunCompareView";
import { RunDetailPanel } from "./RunDetailPanel";
import { RunFullReport } from "./RunFullReport";
import { RunsList } from "./RunsList";
import "./runs.css";

export type RunsFilter = "all" | "failed" | "send" | "csv" | "suite" | "flow" | "lookup" | "pinned";

const FILTERS: readonly { id: RunsFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "failed", label: "Failed" },
  { id: "send", label: "Sends" },
  { id: "csv", label: "CSV runs" },
  { id: "suite", label: "Suites" },
  { id: "flow", label: "Flows" },
  { id: "lookup", label: "Lookups" },
  { id: "pinned", label: "Pinned" },
];

const PAGE_SIZE = 500;
const KIND_FILTERS = new Set<RunsFilter>(["send", "csv", "suite", "flow", "lookup"]);
const SCAN_TARGET = 50;
const SCAN_BATCH = 200;

/** What a run can be opened from: the item it ran, a flow run on its canvas, or a send as it was sent. */
export type OpenTarget = { kind: "request" | "suite" | "flow" | "tool" | "flow-run" | "send"; id: string };

export interface RunsPageProps {
  active: boolean;
  /** A run another page or quick open asked for. The nonce makes the same run asked twice count twice. */
  openRun?: { id: string; nonce: number } | null;
  onEditEnvironments?: (varId?: string) => void;
  onOpenItem?: (target: OpenTarget) => void;
}

function matchesFilter(run: StoredRun, filter: RunsFilter): boolean {
  if (filter === "all") return true;
  if (filter === "pinned") return Boolean(run.pinnedAt);
  if (filter === "failed") return verdictOf(run.summary) === "failed";
  return run.summary.subject.kind === filter;
}

function matchesQuery(run: StoredRun, q: string): boolean {
  if (!q) return true;
  const { summary } = run;
  const hay = `${summary.subject.name} ${runSubjectSubtitle(summary)} ${summary.environment.environmentName} ${summary.cause ?? ""}`.toLowerCase();
  return hay.includes(q);
}

function matchesLive(run: LiveRun, filter: RunsFilter, q: string): boolean {
  if (filter === "pinned" || filter === "failed") return false;
  if (KIND_FILTERS.has(filter) && run.kind !== filter) return false;
  if (!q) return true;
  return `${run.name} ${run.kind}`.toLowerCase().includes(q);
}

function isQuotaMessage(e: unknown): boolean {
  const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /QuotaExceeded|no room left|storage is full/i.test(msg);
}

/**
 * The Runs page: one list for sends, CSV runs, suites, flows and lookups from the last 30 days.
 */
export function RunsPage({ active, openRun, onEditEnvironments, onOpenItem }: RunsPageProps) {
  const { environments, readEnvironments, storeEnvironments } = useEnvironments();
  const envId = useActiveEnvironmentId();
  const toast = useToast();
  const confirmRun = useProductionConfirm(active);

  const subscribeLibraryWhenActive = useCallback(
    (listener: () => void) => (active ? libraryStore.subscribe(listener) : () => {}),
    [active],
  );
  const subscribeLiveWhenActive = useCallback(
    (listener: () => void) => (active ? subscribeLiveRuns(listener) : () => {}),
    [active],
  );
  const library = useSyncExternalStore(subscribeLibraryWhenActive, libraryStore.get, libraryStore.get);
  const allLive = useSyncExternalStore(subscribeLiveWhenActive, getLiveRuns, getLiveRuns);
  const runningRuns = useMemo(() => allLive.filter((r) => r.running), [allLive]);

  const [filter, setFilter] = useState<RunsFilter>("all");
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState<StoredRun[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [pinnedCount, setPinnedCount] = useState(0);
  const [storageError, setStorageError] = useState<string | null>(null);
  const loadedSource = useRef<"all" | RunKind | "pinned" | null>(null);
  const dirtyWhileHidden = useRef(false);
  const removedWhileHidden = useRef(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingSelectId, setPendingSelectId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SavedRun | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [lastPassed, setLastPassed] = useState<SavedRun | null | undefined>(null);
  const [subview, setSubview] = useState<{ kind: "report" | "compare"; saved: SavedRun } | null>(null);

  const listFocusRef = useRef<(() => void) | null>(null);
  const runsRef = useRef<HTMLDivElement>(null);
  const panelFocusRef = useRef<(() => void) | null>(null);
  const filterBarRef = useRef<HTMLDivElement>(null);
  const loadGen = useRef(0);
  const loadMoreGen = useRef(0);
  const scanGen = useRef(0);
  const detailGen = useRef(0);
  const selectionSource = useRef<"click" | "keyboard" | "auto">("auto");
  const prevLiveIds = useRef<Set<string>>(new Set());
  const pagesRef = useRef<StoredRun[]>([]);
  pagesRef.current = pages;

  const selectRun = useCallback((id: string | null, source: "click" | "keyboard" | "auto" = "click") => {
    selectionSource.current = source;
    if (id !== pendingSelectId) setPendingSelectId(null);
    setSelectedId(id);
  }, [pendingSelectId]);

  useEffect(() => {
    if (active) readEnvironments();
  }, [active, readEnvironments]);

  const liveSaveError = useMemo(() => {
    const failedSave = allLive.find((r) => r.view.saveError);
    return failedSave?.view.saveError ?? null;
  }, [allLive]);

  const refreshPinnedCount = useCallback(() => {
    countPinnedRuns()
      .then(setPinnedCount)
      .catch(() => {});
  }, []);

  const sourceFor = (f: RunsFilter): "all" | RunKind | "pinned" =>
    f === "pinned" ? "pinned" : KIND_FILTERS.has(f) ? (f as RunKind) : "all";

  const readSourcePage = useCallback(async (src: "all" | RunKind | "pinned", limit: number): Promise<StoredRun[]> => {
    // All of them: pinned runs are few, and this list has no further pages.
    if (src === "pinned") return listPinnedRuns(Number.MAX_SAFE_INTEGER);
    if (src !== "all") return listRunPageByKind(src, undefined, limit);
    return listRunPage(undefined, limit);
  }, []);

  const fetchFirstPage = useCallback(async (activeFilter: RunsFilter, force = false, limit = PAGE_SIZE) => {
    const src = sourceFor(activeFilter);
    if (!force && loadedSource.current === src) return;
    const gen = ++loadGen.current;
    loadMoreGen.current++;
    scanGen.current++;
    setLoadingMore(false);
    setScanning(false);
    if (loadedSource.current === null) setLoading(true);
    try {
      const rows = await readSourcePage(src, limit);
      if (gen !== loadGen.current) return;
      loadedSource.current = src;
      setPages(rows);
      setHasMore(rows.length === limit);
      setStorageError(null);
    } catch (e) {
      if (gen !== loadGen.current) return;
      setPages([]);
      setHasMore(false);
      setStorageError(
        isQuotaMessage(e)
          ? "Storage is full. New runs cannot be saved on this computer."
          : "Could not read saved runs from storage on this computer.",
      );
    } finally {
      if (gen === loadGen.current) setLoading(false);
    }
  }, [readSourcePage]);

  /** Merges newly saved runs at the top of already-loaded pages without dropping older pages or resetting scroll. */
  const mergeTopPage = useCallback(async (activeFilter: RunsFilter) => {
    const src = sourceFor(activeFilter);
    if (loadedSource.current !== src || pagesRef.current.length === 0) {
      await fetchFirstPage(activeFilter, true);
      return;
    }
    const gen = loadGen.current;
    try {
      const fresh = await readSourcePage(src, PAGE_SIZE);
      if (gen !== loadGen.current) return;
      setPages((prev) => {
        const freshIds = new Set(fresh.map((r) => r.id));
        return [...fresh, ...prev.filter((r) => !freshIds.has(r.id))];
      });
      setStorageError(null);
    } catch (e) {
      if (isQuotaMessage(e)) setStorageError("Storage is full. New runs cannot be saved on this computer.");
    }
  }, [fetchFirstPage, readSourcePage]);

  useEffect(() => {
    if (!active) return;
    const force = loadedSource.current === null || dirtyWhileHidden.current;
    const removed = removedWhileHidden.current;
    dirtyWhileHidden.current = false;
    removedWhileHidden.current = false;
    if (removed) {
      void fetchFirstPage(filter, true, Math.max(PAGE_SIZE, pagesRef.current.length + 1));
    } else if (force && loadedSource.current === sourceFor(filter) && pagesRef.current.length > PAGE_SIZE) {
      void mergeTopPage(filter);
    } else {
      void fetchFirstPage(filter, force);
    }
    refreshPinnedCount();
  }, [active, filter, fetchFirstPage, mergeTopPage, refreshPinnedCount]);

  useEffect(() => {
    const onSaved = () => {
      if (!active) {
        dirtyWhileHidden.current = true;
        return;
      }
      void mergeTopPage(filter);
      refreshPinnedCount();
    };
    const onRemoved = (removed?: readonly string[]) => {
      setSubview((cur) => {
        if (!cur) return cur;
        const id = cur.saved.run.id;
        return isRunClearing(id) || removed?.includes(id) ? null : cur;
      });
      if (!active) {
        dirtyWhileHidden.current = true;
        removedWhileHidden.current = true;
        return;
      }
      // One more than is loaded: a run that Undo brought back must not push the last one out.
      void fetchFirstPage(filter, true, Math.max(PAGE_SIZE, pagesRef.current.length + 1));
      refreshPinnedCount();
    };
    const unSaved = onRunSaved(onSaved);
    const unRemoved = onRunsRemoved(onRemoved);
    return () => {
      unSaved();
      unRemoved();
    };
  }, [active, filter, fetchFirstPage, mergeTopPage, refreshPinnedCount]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    const last = pagesRef.current.at(-1);
    if (!last) return;
    const gen = loadGen.current;
    const moreGen = ++loadMoreGen.current;
    setLoadingMore(true);
    try {
      const next = KIND_FILTERS.has(filter)
        ? await listRunPageByKind(filter as RunKind, last, PAGE_SIZE)
        : filter === "pinned"
          ? []
          : await listRunPage(last, PAGE_SIZE);
      if (gen !== loadGen.current || moreGen !== loadMoreGen.current) return;
      setPages((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        return [...prev, ...next.filter((r) => !seen.has(r.id))];
      });
      setHasMore(next.length === PAGE_SIZE);
    } catch (e) {
      if (isQuotaMessage(e)) setStorageError("Storage is full. New runs cannot be saved on this computer.");
    } finally {
      if (moreGen === loadMoreGen.current) setLoadingMore(false);
    }
  }, [filter, hasMore, loadingMore]);

  const normalizedQuery = query.trim().toLowerCase();

  const visibleSaved = useMemo(
    // A run that goes on has its own row under Running. Its saved record says only how it began.
    () => pages.filter((r) => r.summary.state.at !== "running" && matchesFilter(r, filter) && matchesQuery(r, normalizedQuery)),
    [pages, filter, normalizedQuery],
  );

  const visibleLive = useMemo(
    // The run just started from here stays with its Stop, whatever the filter or search says.
    () => runningRuns.filter((r) => r.id === pendingSelectId || matchesLive(r, filter, normalizedQuery)),
    [runningRuns, filter, normalizedQuery, pendingSelectId],
  );

  // Scan older pages progressively when Failed or Search has few matches in the loaded pages.
  useEffect(() => {
    if (!active || loading || !hasMore || (filter !== "failed" && !normalizedQuery) || visibleSaved.length >= SCAN_TARGET) {
      setScanning(false);
      return;
    }
    const myScan = ++scanGen.current;
    let alive = true;
    setScanning(true);

    const step = async () => {
      let cursor = pagesRef.current.at(-1);
      let matched = visibleSaved.length;
      const seen = new Set(pagesRef.current.map((r) => r.id));
      const appended: StoredRun[] = [];
      let more = true;

      while (alive && myScan === scanGen.current && cursor && matched < SCAN_TARGET) {
        await new Promise((r) => setTimeout(r, 0));
        if (!alive || myScan !== scanGen.current) return;
        const chunk = KIND_FILTERS.has(filter)
          ? await listRunPageByKind(filter as RunKind, cursor, SCAN_BATCH)
          : await listRunPage(cursor, SCAN_BATCH);
        if (!alive || myScan !== scanGen.current) return;
        for (const r of chunk) {
          if (seen.has(r.id)) continue;
          seen.add(r.id);
          appended.push(r);
          if (matchesFilter(r, filter) && matchesQuery(r, normalizedQuery)) matched++;
        }
        cursor = chunk.at(-1);
        more = chunk.length === SCAN_BATCH;
        if (!more) break;
        if (appended.length >= SCAN_BATCH) {
          const batch = appended.splice(0, appended.length);
          setPages((prev) => [...prev, ...batch]);
        }
      }
      if (!alive || myScan !== scanGen.current) return;
      if (appended.length > 0) setPages((prev) => [...prev, ...appended]);
      setHasMore(more);
      setScanning(false);
    };

    void step().catch(() => {
      if (alive && myScan === scanGen.current) setScanning(false);
    });
    return () => {
      alive = false;
      setScanning(false);
    };
  }, [active, loading, hasMore, filter, normalizedQuery, visibleSaved.length]);

  // Hold selection across the brief gap after a live run ends and before its saved row arrives in `pages`.
  useEffect(() => {
    const liveIds = new Set(visibleLive.map((r) => r.id));
    if (selectedId && prevLiveIds.current.has(selectedId) && !liveIds.has(selectedId) && !visibleSaved.some((r) => r.id === selectedId)) {
      setPendingSelectId(selectedId);
    }
    prevLiveIds.current = liveIds;
  }, [visibleLive, visibleSaved, selectedId]);

  useEffect(() => {
    if (selectedId) {
      if (visibleSaved.some((r) => r.id === selectedId)) {
        if (pendingSelectId === selectedId) setPendingSelectId(null);
        return;
      }
      if (visibleLive.some((r) => r.id === selectedId)) return;
      if (pendingSelectId === selectedId) return;
    }
    const next = visibleLive[0]?.id ?? visibleSaved[0]?.id ?? null;
    if (next !== selectedId) {
      selectionSource.current = "auto";
      setSelectedId(next);
    }
  }, [selectedId, pendingSelectId, visibleLive, visibleSaved]);

  // If a pending run settled without being saved (e.g. keepHistory is off or save failed), release the hold.
  useEffect(() => {
    if (!pendingSelectId) return;
    if (visibleSaved.some((r) => r.id === pendingSelectId)) {
      setPendingSelectId(null);
      return;
    }
    if (visibleLive.some((r) => r.id === pendingSelectId)) return;
    const stillSaving = unsettledLiveRuns().some((r) => r.id === pendingSelectId);
    if (stillSaving) return;
    // Released also when the run is saved but the filter does not show it.
    const timer = setTimeout(() => {
      void mergeTopPage(filter).finally(() => setPendingSelectId((cur) => (cur === pendingSelectId ? null : cur)));
    }, 350);
    return () => clearTimeout(timer);
  }, [pendingSelectId, visibleLive, visibleSaved, filter, mergeTopPage]);

  const selectedLive = useMemo(() => visibleLive.find((r) => r.id === selectedId) ?? null, [visibleLive, selectedId]);
  const selectedStored = useMemo(() => visibleSaved.find((r) => r.id === selectedId) ?? null, [visibleSaved, selectedId]);

  // Load detail + last passed run only for the selected saved run; wait for keyboard arrow movement to rest.
  useEffect(() => {
    const gen = ++detailGen.current;
    if (!active || !selectedStored || selectedLive) {
      setDetail(null);
      setLastPassed(null);
      setDetailLoading(false);
      return;
    }
    let live = true;
    setDetail(null);
    setLastPassed(null);
    setDetailLoading(true);
    const id = selectedStored.id;
    const summary = selectedStored.summary;
    const delayMs = selectionSource.current === "keyboard" ? 120 : 0;

    const load = () => {
      Promise.all([
        readRun(id),
        readLastPassed(summary).then((prev) => prev ?? null, () => undefined),
      ])
        .then(([saved, prev]) => {
          if (!live || gen !== detailGen.current) return;
          setDetail(saved ?? null);
          setLastPassed(prev);
        })
        .catch((e) => {
          if (!live || gen !== detailGen.current) return;
          setDetail(null);
          setLastPassed(null);
          if (isQuotaMessage(e)) setStorageError("Storage is full. New runs cannot be saved on this computer.");
        })
        .finally(() => {
          if (live && gen === detailGen.current) setDetailLoading(false);
        });
    };

    if (delayMs === 0) {
      load();
      return () => {
        live = false;
      };
    }
    const timer = setTimeout(load, delayMs);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [active, selectedStored?.id, selectedLive]);

  const handleRerun = (plan: RerunPlan, action?: RerunAction) => {
    const buildJob = action?.buildJob ?? plan.buildJob;
    if (!plan.canRun || !buildJob) return;
    const askWhat = action?.askWhat ?? plan.askWhat;
    const job = buildJob();
    startRun(job, {
      ask: confirmRun.askFor(plan.env, askWhat, plan.targetName, action ? undefined : plan.target),
      onStarted: (runId) => {
        selectionSource.current = "auto";
        setPendingSelectId(runId);
        setSelectedId(runId);
      },
      onBusy: () => toast.show({ message: `${plan.targetName} is already running.` }),
    });
  };

  const commitDelete = (commit: () => Promise<void>) =>
    commit().catch(() => toast.show({ message: "Could not finish deleting the saved run. It stays hidden and will be retried on restart." })).finally(refreshPinnedCount);

  const handleTogglePin = async (stored: StoredRun) => {
    const isPinned = Boolean(stored.pinnedAt);
    if (!isPinned) {
      try {
        await setPinned(stored.id, true);
        setPages((prev) => prev.map((r) => (r.id === stored.id ? { ...r, pinnedAt: new Date().toISOString(), trimAt: undefined } : r)));
        refreshPinnedCount();
      } catch (e) {
        if (isQuotaMessage(e)) setStorageError("Storage is full. Could not pin this run.");
      }
      return;
    }

    // Unpinning a run older than 30 days warns that it will be removed, with Undo (correction 50).
    const olderThan30d = Date.parse(stored.keptFrom) < Date.now() - RUN_LIMITS.ageMs;
    if (olderThan30d) {
      let deferred: Awaited<ReturnType<typeof deferDeleteRuns>>;
      try {
        deferred = await deferDeleteRuns([stored.id], false);
      } catch {
        toast.show({ message: "Could not unpin this run because deletion could not be saved." });
        return;
      }
      if (deferred.count === 0) return;
      const name = currentMasker()(stored.summary.subject.name || "Run");
      setPages((prev) => prev.filter((r) => r.id !== stored.id));
      const undoUnpin = () =>
        void deferred.undo().catch(() =>
          toast.show({
            message: "Could not undo deletion. The run is still hidden.",
            action: { label: "Retry", onAction: undoUnpin },
          }),
        );
      toast.show({
        message: `Unpinned "${name}". It is older than 30 days and will be removed.`,
        onUndo: undoUnpin,
        onExpire: () => {
          void setPinned(stored.id, false)
            .catch(() => {})
            .finally(() => {
              void commitDelete(deferred.commit);
            });
        },
      });
      return;
    }

    try {
      await setPinned(stored.id, false);
      setPages((prev) =>
        filter === "pinned"
          ? prev.filter((r) => r.id !== stored.id)
          : prev.map((r) => (r.id === stored.id ? { ...r, pinnedAt: undefined, trimAt: r.keptFrom } : r)),
      );
      refreshPinnedCount();
    } catch (e) {
      if (isQuotaMessage(e)) setStorageError("Storage is full. Could not unpin this run.");
    }
  };

  const handleDelete = async (stored: StoredRun) => {
    const name = currentMasker()(stored.summary.subject.name || "run");
    const isFlow = stored.summary.subject.kind === "flow";
    const hasSuites = isFlow ? await hasSuiteListings(stored.id).catch(() => false) : false;
    const message = hasSuites
      ? `Deleted flow run "${name}" and its suite results`
      : `Deleted "${name}"`;

    let deferred: Awaited<ReturnType<typeof deferDeleteRuns>>;
    try {
      deferred = await deferDeleteRuns([stored.id], false);
    } catch {
      toast.show({ message: "Could not delete the saved run." });
      return;
    }
    if (deferred.count === 0) return;
    setPages((prev) => prev.filter((r) => r.id !== stored.id));
    if (subview?.saved.run.id === stored.id) setSubview(null);
    const undoDelete = () =>
      void deferred.undo().catch(() =>
        toast.show({
          message: "Could not undo deletion. The run is still hidden.",
          action: { label: "Retry", onAction: undoDelete },
        }),
      );
    toast.show({
      message,
      onUndo: undoDelete,
      undoFocus: () => {
        const root = runsRef.current;
        if (!root?.getClientRects().length) return;
        return root.querySelector<HTMLElement>('.runs-row[tabindex="0"]')
          ?? filterBarRef.current?.querySelector<HTMLButtonElement>("button");
      },
      onExpire: () => void commitDelete(deferred.commit),
    });
  };

  const handleDeleteById = async (id: string) => {
    const stored = pages.find((r) => r.id === id) ?? (await getStoredRun(id).catch(() => undefined));
    if (stored) void handleDelete(stored);
  };

  const handleOpenOtherRun = async (runId: string) => {
    const loaded = await readRun(runId).catch(() => undefined);
    if (loaded) {
      setSelectedId(runId);
      setSubview({ kind: "report", saved: loaded });
    }
  };

  /** One that is going on is shown in the list; a saved one opens its report, also when the list has not loaded it. */
  const showRun = async (id: string) => {
    setSubview(null);
    setFilter("all");
    setQuery("");
    setSelectedId(id);
    if (!getLiveRuns().some((r) => r.id === id && r.running)) await handleOpenOtherRun(id);
  };
  useEffect(() => {
    if (openRun) void showRun(openRun.id);
  }, [openRun]);

  const onFilterBarKeyDown = (e: React.KeyboardEvent) => {
    const buttons = [...(filterBarRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (idx < 0) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      buttons[(idx + 1) % buttons.length]?.focus();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      buttons[(idx - 1 + buttons.length) % buttons.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      buttons[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      buttons[buttons.length - 1]?.focus();
    }
  };

  const diskFullMessage =
    storageError ??
    (liveSaveError && isQuotaMessage(liveSaveError)
      ? "Storage is full. A run finished but could not be saved on this computer."
      : null);

  const activeEnv = environments.find((e) => e.id === envId) ?? null;
  const isEmptyDatabase = !loading && visibleLive.length === 0 && pages.length === 0 && filter === "all" && !normalizedQuery;
  const isEmptyList = !loading && visibleLive.length === 0 && visibleSaved.length === 0;

  return (
    <div className="mode runs-mode" ref={runsRef} onKeyDownCapture={preventRepeatedButtonActivation}>
      {subview ? (
        subview.kind === "compare" ? (
          <RunCompareView
            current={subview.saved}
            onClose={() => {
              setSubview(null);
              requestAnimationFrame(() => panelFocusRef.current?.());
            }}
          />
        ) : (
          <RunFullReport
            saved={subview.saved}
            currentEnvironment={activeEnv}
            onBack={() => {
              setSubview(null);
              requestAnimationFrame(() => panelFocusRef.current?.());
            }}
            onDelete={(id) => void handleDeleteById(id)}
            onOpenFlowCanvas={onOpenItem ? (flowRunId) => onOpenItem({ kind: "flow-run", id: flowRunId }) : undefined}
            onOpenOtherRun={(runId) => void handleOpenOtherRun(runId)}
          />
        )
      ) : (
        <div className="runs-layout">
          <main className="runs-main" aria-label="Runs">
            <div className="runs-toolbar">
              <div
                ref={filterBarRef}
                className="runs-filters"
                role="toolbar"
                aria-label="Filter runs"
                onKeyDown={onFilterBarKeyDown}
              >
                {FILTERS.map((f) => {
                  const activeFilter = filter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      className={`runs-filter-btn ${activeFilter ? "active" : ""}`}
                      aria-pressed={activeFilter}
                      onClick={() => setFilter(f.id)}
                    >
                      {f.id === "pinned" && <PinIcon size={12} filled={activeFilter} />}
                      <span>{f.label}</span>
                      {f.id === "pinned" && pinnedCount > 0 && (
                        <span className="runs-filter-count">{pinnedCount}</span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="runs-search-wrap">
                <span className="runs-search-icon" aria-hidden="true">
                  <SearchIcon size={13} />
                </span>
                <input
                  type="search"
                  className="runs-search"
                  aria-label="Search runs"
                  placeholder="Search runs"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && query) {
                      e.preventDefault();
                      setQuery("");
                    }
                  }}
                />
                {query && (
                  <button
                    type="button"
                    className="runs-search-clear"
                    aria-label="Clear search"
                    onClick={() => setQuery("")}
                  >
                    <CloseIcon size={12} />
                  </button>
                )}
              </div>
            </div>

            {diskFullMessage && (
              <div className="runs-alert" role="alert">
                <div className="runs-alert-body">
                  <span className="runs-alert-icon" aria-hidden="true">
                    <AlertIcon size={15} />
                  </span>
                  <span>
                    <strong>{diskFullMessage}</strong> Delete old runs, unpin large ones, or clear saved runs in Settings to free space.
                  </span>
                </div>
                <div className="runs-alert-actions">
                  {pinnedCount > 0 && filter !== "pinned" && (
                    <button type="button" className="secondary" onClick={() => setFilter("pinned")}>
                      Show pinned
                    </button>
                  )}
                  <button type="button" className="secondary" onClick={openUpdateDialog}>
                    Open Settings
                  </button>
                </div>
              </div>
            )}

            {loading && pages.length === 0 && visibleLive.length === 0 ? (
              <div className="runs-empty" role="status">
                <p>Loading saved runs…</p>
              </div>
            ) : isEmptyList ? (
              <div className="runs-empty" role="status">
                {isEmptyDatabase ? (
                  <>
                    <h2>No runs yet</h2>
                    <p>
                      Every send, CSV run, suite run, flow run and lookup from the last 30 days shows up here. Send a request or run a CSV, suite, flow or lookup to get started.
                    </p>
                  </>
                ) : filter === "pinned" && !normalizedQuery ? (
                  <>
                    <h2>No pinned runs</h2>
                    <p>Pin a run from its panel to keep it past 30 days and outside the 1 GB limit.</p>
                    <div className="runs-empty-actions">
                      <button type="button" className="secondary" onClick={() => setFilter("all")}>
                        Show all runs
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <h2>No matching runs</h2>
                    <p>
                      No runs match {normalizedQuery ? `"${query.trim()}"` : "this filter"}
                      {scanning ? ". Still searching older runs…" : ". Try clearing the search or choosing another filter."}
                    </p>
                    <div className="runs-empty-actions">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          setFilter("all");
                          setQuery("");
                        }}
                      >
                        Clear filters
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <RunsList
                liveRuns={visibleLive}
                savedRuns={visibleSaved}
                selectedId={selectedId}
                onSelect={selectRun}
                onOpenPanel={() => panelFocusRef.current?.()}
                onStopLive={stopLiveRun}
                hasMore={hasMore}
                loadingMore={loadingMore}
                scanning={scanning}
                onLoadMore={() => void loadMore()}
                listFocusRef={listFocusRef}
              />
            )}
          </main>

          <RunDetailPanel
            selectedLive={selectedLive}
            selectedStored={selectedStored}
            pendingRun={Boolean(pendingSelectId && selectedId === pendingSelectId && !selectedLive && !selectedStored)}
            detail={detail && selectedStored && detail.run.id === selectedStored.id ? detail : null}
            detailLoading={detailLoading || (!!selectedStored && detail?.run.id !== selectedStored.id)}
            lastPassed={detail && selectedStored && detail.run.id === selectedStored.id ? lastPassed : null}
            library={library}
            environments={environments}
            activeEnvId={envId}
            onStopLive={stopLiveRun}
            onRerun={handleRerun}
            onOpenReport={(saved) => setSubview({ kind: "report", saved })}
            onOpenCompare={(saved) => setSubview({ kind: "compare", saved })}
            onOpenItem={onOpenItem}
            onTogglePin={(stored) => void handleTogglePin(stored)}
            onDelete={(stored) => void handleDelete(stored)}
            onBackToList={() => {
              if (visibleLive.length > 0 || visibleSaved.length > 0) {
                listFocusRef.current?.();
              } else {
                filterBarRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
              }
            }}
            panelFocusRef={panelFocusRef}
          />
        </div>
      )}

      {active && (
        <SectionVariablesPanel
          environments={environments}
          activeEnvId={envId}
          setEnvironments={storeEnvironments}
          setActiveEnvId={setActiveEnvironmentId}
          used={[]}
          scope="Runs"
          onEditEnvironments={onEditEnvironments ?? (() => {})}
        />
      )}

      {confirmRun.dialog}
    </div>
  );
}
