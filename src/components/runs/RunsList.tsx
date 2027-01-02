import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatMs } from "../../lib/earlierSends";
import { guardFor } from "../../lib/environments";
import { formatDate, formatDateTime, formatTime } from "../../lib/format";
import { liveProgress, runDurationMs, runSubjectSubtitle } from "../../lib/runs/cause";
import { verdictOf, type RunKind, type StoredRun } from "../../lib/runs/record";
import { currentMasker } from "../../lib/secrets";
import type { LiveRun } from "../../lib/runs/registry";
import { CheckIcon, ClockIcon, CrossIcon, DotIcon, FlowsIcon, PinIcon, PlayFilledIcon, StopIcon, TestingIcon, ToolsIcon } from "../shell/Icons";

const HEADING_H = 40;
const ROW_H = 40;
const OVERSCAN = 12;

export type ListItem =
  | { kind: "heading"; key: string; label: string }
  | { kind: "live"; key: string; run: LiveRun }
  | { kind: "saved"; key: string; run: StoredRun };

interface Props {
  liveRuns: readonly LiveRun[];
  savedRuns: readonly StoredRun[];
  selectedId: string | null;
  onSelect: (id: string, source?: "click" | "keyboard") => void;
  onOpenPanel: () => void;
  onStopLive: (runId: string) => void;
  hasMore: boolean;
  loadingMore: boolean;
  scanning: boolean;
  onLoadMore: () => void;
  listFocusRef: React.MutableRefObject<(() => void) | null>;
}

function dayHeadingLabel(iso: string, todayStr: string, yesterdayStr: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Earlier";
  const ds = d.toDateString();
  if (ds === todayStr) return "Today";
  if (ds === yesterdayStr) return "Yesterday";
  return formatDate(d);
}

export function KindIcon({ kind }: { kind: RunKind }) {
  switch (kind) {
    case "send":
      return <PlayFilledIcon size={11} />;
    case "csv":
      return <ClockIcon size={14} />;
    case "suite":
      return <TestingIcon size={14} />;
    case "flow":
      return <FlowsIcon size={14} />;
    case "lookup":
      return <ToolsIcon size={14} />;
  }
}

export const KIND_LABEL: Record<RunKind, string> = {
  send: "Send",
  csv: "CSV run",
  suite: "Suite",
  flow: "Flow",
  lookup: "Lookup",
};

function rowAccessibleName(stored: StoredRun): string {
  const { summary } = stored;
  const verdict = verdictOf(summary);
  const statusWord =
    summary.state.at === "broken" && summary.counts.failed === 0
      ? "cut off"
      : verdict === "failed"
        ? `${summary.counts.failed} failed`
        : verdict === "stopped"
          ? "stopped"
          : verdict === "running"
            ? "running"
            : summary.counts.passed > 0
              ? `${summary.counts.passed} passed`
              : "passed";
  const env = summary.environment.environmentName || "No environment";
  const ms = runDurationMs(summary);
  const parts = [
    summary.subject.name || "(unnamed)",
    KIND_LABEL[summary.subject.kind],
    statusWord,
    env,
    formatTime(summary.startedAt),
    ms !== null ? formatMs(ms) : "",
    stored.pinnedAt ? "Pinned" : "",
  ];
  return parts.filter(Boolean).join(", ");
}

export function RunsList({
  liveRuns,
  savedRuns,
  selectedId,
  onSelect,
  onOpenPanel,
  onStopLive,
  hasMore,
  loadingMore,
  scanning,
  onLoadMore,
  listFocusRef,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // A value can become a secret after the run, before the stored runs are masked again.
  const mask = currentMasker();
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(600);
  const pendingFocusId = useRef<string | null>(null);
  /** A run stopped from its row, whose row is gone until its saved run arrives. */
  const stoppedId = useRef<string | null>(null);
  const scrollAnchor = useRef<{ id: string; delta: number } | null>(null);

  const { items, offsets, totalHeight, selectableIndices, idToIndex } = useMemo(() => {
    const now = new Date();
    const todayStr = now.toDateString();
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    const yesterdayStr = yest.toDateString();

    const list: ListItem[] = [];
    if (liveRuns.length > 0) {
      list.push({ kind: "heading", key: "h-running", label: "Running" });
      for (const run of liveRuns) list.push({ kind: "live", key: run.id, run });
    }

    let lastDay = "";
    for (const run of savedRuns) {
      const day = dayHeadingLabel(run.startedAt, todayStr, yesterdayStr);
      if (day !== lastDay) {
        lastDay = day;
        list.push({ kind: "heading", key: `h-${day}-${run.id}`, label: day });
      }
      list.push({ kind: "saved", key: run.id, run });
    }

    const pos = new Float64Array(list.length);
    const selectables: number[] = [];
    const byId = new Map<string, number>();
    let y = 0;
    for (let i = 0; i < list.length; i++) {
      pos[i] = y;
      const item = list[i];
      if (item.kind === "heading") {
        y += HEADING_H;
      } else {
        selectables.push(i);
        byId.set(item.run.id, i);
        y += ROW_H;
      }
    }
    return { items: list, offsets: pos, totalHeight: y, selectableIndices: selectables, idToIndex: byId };
  }, [liveRuns, savedRuns]);

  const recordAnchor = useCallback(
    (top: number) => {
      if (top <= 0 || items.length === 0) {
        scrollAnchor.current = null;
        return;
      }
      let lo = 0;
      let hi = items.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (offsets[mid] + ROW_H < top) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < items.length; i++) {
        const it = items[i];
        if (it.kind !== "heading") {
          scrollAnchor.current = { id: it.run.id, delta: offsets[i] - top };
          return;
        }
      }
    },
    [items, offsets],
  );

  // Keep the user's visible anchor row stationary when new rows are prepended at the top.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const anchor = scrollAnchor.current;
    if (!el || !anchor || el.scrollTop <= 0) return;
    const newIdx = idToIndex.get(anchor.id);
    if (newIdx === undefined) return;
    const targetTop = Math.max(0, offsets[newIdx] - anchor.delta);
    if (Math.abs(targetTop - el.scrollTop) >= 1) {
      el.scrollTop = targetTop;
      setScrollTop(targetTop);
    }
  }, [items, offsets, idToIndex]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewHeight(el.clientHeight || 600);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setViewHeight(el.clientHeight || 600));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setScrollTop(el.scrollTop);
    recordAnchor(el.scrollTop);
    if (hasMore && !loadingMore && el.scrollTop + el.clientHeight >= el.scrollHeight - 600) {
      onLoadMore();
    }
  }, [hasMore, loadingMore, onLoadMore, recordAnchor]);

  const { start, end } = useMemo(() => {
    const n = items.length;
    if (n === 0) return { start: 0, end: 0 };
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid] + ROW_H < scrollTop) lo = mid + 1;
      else hi = mid;
    }
    const s = Math.max(0, lo - OVERSCAN);
    const bottom = scrollTop + viewHeight;
    let e = lo;
    while (e < n && offsets[e] < bottom) e++;
    return { start: s, end: Math.min(n, e + OVERSCAN) };
  }, [items.length, offsets, scrollTop, viewHeight]);

  const ensureVisible = useCallback(
    (itemIndex: number) => {
      const el = scrollRef.current;
      if (!el || itemIndex < 0 || itemIndex >= items.length) return;
      const top = offsets[itemIndex];
      const bottom = top + ROW_H;
      if (top < el.scrollTop) el.scrollTop = Math.max(0, top - HEADING_H);
      else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
      setScrollTop(el.scrollTop);
      recordAnchor(el.scrollTop);
    },
    [items.length, offsets, recordAnchor],
  );

  useEffect(() => {
    const id = pendingFocusId.current;
    if (!id) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-run-id="${CSS.escape(id)}"]`);
    if (el) {
      pendingFocusId.current = null;
      el.focus();
    }
  }, [start, end, selectedId, items]);

  const focusSelected = useCallback(() => {
    const firstId = selectableIndices.length > 0 ? (items[selectableIndices[0]] as { run: { id: string } }).run.id : null;
    const id = selectedId && idToIndex.has(selectedId) ? selectedId : firstId;
    if (!id) return;
    const idx = idToIndex.get(id);
    if (idx !== undefined) ensureVisible(idx);
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-run-id="${CSS.escape(id)}"]`);
    if (el) el.focus();
    else pendingFocusId.current = id;
  }, [selectedId, selectableIndices, items, idToIndex, ensureVisible]);

  useLayoutEffect(() => {
    const id = stoppedId.current;
    if (!id) return;
    const at = document.activeElement;
    // The person went somewhere else in the meantime.
    if (at && at !== document.body) {
      if (at.getAttribute("data-run-id") !== id) stoppedId.current = null;
      return;
    }
    const row = scrollRef.current?.querySelector<HTMLElement>(`[data-run-id="${CSS.escape(id)}"]`);
    if (row) return row.focus();
    // A run that was stopped before any result is not saved, so its row does not come back.
    const timer = setTimeout(() => document.activeElement === document.body && focusSelected(), 1000);
    return () => clearTimeout(timer);
  }, [items, focusSelected]);

  useEffect(() => {
    listFocusRef.current = focusSelected;
    return () => {
      listFocusRef.current = null;
    };
  }, [listFocusRef, focusSelected]);

  const moveSelection = (delta: number | "home" | "end") => {
    if (selectableIndices.length === 0) return;
    const curItemIdx = selectedId ? (idToIndex.get(selectedId) ?? -1) : -1;
    const curPos = curItemIdx >= 0 ? selectableIndices.indexOf(curItemIdx) : 0;
    let nextPos: number;
    if (delta === "home") nextPos = 0;
    else if (delta === "end") nextPos = selectableIndices.length - 1;
    else nextPos = Math.max(0, Math.min(selectableIndices.length - 1, curPos + delta));
    const targetItemIdx = selectableIndices[nextPos];
    const targetItem = items[targetItemIdx];
    if (!targetItem || targetItem.kind === "heading") return;
    const targetId = targetItem.run.id;
    ensureVisible(targetItemIdx);
    pendingFocusId.current = targetId;
    onSelect(targetId, "keyboard");
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-run-id="${CSS.escape(targetId)}"]`);
    if (el) {
      pendingFocusId.current = null;
      el.focus();
    }
  };

  const onRowKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLButtonElement) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveSelection(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveSelection(-1);
    } else if (e.key === "Home") {
      e.preventDefault();
      moveSelection("home");
    } else if (e.key === "End") {
      e.preventDefault();
      moveSelection("end");
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const rowId = e.currentTarget.dataset.runId;
      if (rowId && rowId !== selectedId) onSelect(rowId, "click");
      onOpenPanel();
    }
  };

  const activeId =
    selectedId && idToIndex.has(selectedId)
      ? selectedId
      : selectableIndices.length > 0
        ? (items[selectableIndices[0]] as { run: { id: string } }).run.id
        : null;

  return (
    <>
      <div className="runs-col-head" aria-hidden="true">
        <span>Result</span>
        <span>What ran</span>
        <span>Environment</span>
        <span>When</span>
        <span className="runs-col-right runs-took-col">Took</span>
      </div>
      <div
        ref={scrollRef}
        className="runs-list-scroll"
        role="grid"
        aria-label="Runs"
        aria-rowcount={items.length}
        onScroll={handleScroll}
      >
        <div className="runs-list-canvas" style={{ height: `${totalHeight}px` }}>
          {items.slice(start, end).map((item, offsetIdx) => {
            const i = start + offsetIdx;
            const top = offsets[i];
            if (item.kind === "heading") {
              return (
                <div
                  key={item.key}
                  className="runs-day-heading"
                  style={{ top: `${top}px`, height: `${HEADING_H}px` }}
                  role="row"
                  aria-rowindex={i + 1}
                >
                  <div role="columnheader" aria-colspan={5} className="runs-day-heading-cell">
                    <span role="heading" aria-level={2}>
                      {item.label}
                    </span>
                  </div>
                </div>
              );
            }
            if (item.kind === "live") {
              const live = item.run;
              const isSelected = live.id === selectedId;
              const prog = liveProgress(live);
              return (
                <div
                  key={item.key}
                  data-run-id={live.id}
                  role="row"
                  aria-rowindex={i + 1}
                  aria-selected={isSelected}
                  aria-label={mask(`${live.name}, ${KIND_LABEL[live.kind]}, running, ${prog.sub}`)}
                  tabIndex={live.id === activeId ? 0 : -1}
                  className={cn("runs-row transition-colors", isSelected && "selected")}
                  style={{ top: `${top}px`, height: `${ROW_H}px` }}
                  onClick={() => onSelect(live.id, "click")}
                  onKeyDown={onRowKeyDown}
                >
                  <div role="gridcell" className="runs-result-cell">
                    <span className="runs-verdict-icon running" aria-hidden="true">
                      <DotIcon size={9} />
                    </span>
                    {prog.pct !== null && (
                      <span className="runs-bar" aria-hidden="true">
                        <span className="runs-bar-running" style={{ width: `${prog.pct}%` }} />
                      </span>
                    )}
                  </div>
                  <div role="gridcell" className="runs-what-cell">
                    <span className="runs-kind-icon" aria-hidden="true">
                      <KindIcon kind={live.kind} />
                    </span>
                    <span className="runs-name">{mask(live.name)}</span>
                    <span className="runs-sub">{prog.sub}</span>
                  </div>
                  <div role="gridcell" className={`runs-env-cell ${prog.envName ? "" : "none"}`}>
                    {prog.envName || "None"}
                  </div>
                  <div role="gridcell" className="runs-when-cell runs-took-col">
                    Running
                  </div>
                  <div role="gridcell" className="runs-action-cell">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="runs-row-stop border-destructive/40 text-destructive hover:bg-destructive/15 hover:text-destructive"
                      aria-label={mask(`Stop ${live.name}`)}
                      onClick={(e) => {
                        e.stopPropagation();
                        // The button goes with the run, and for a moment the row too.
                        e.currentTarget.closest<HTMLElement>(".runs-row")?.focus();
                        stoppedId.current = live.id;
                        onSelect(live.id, "click");
                        onStopLive(live.id);
                      }}
                    >
                      Stop
                    </Button>
                  </div>
                </div>
              );
            }

            const stored = item.run;
            const { summary } = stored;
            const isSelected = stored.id === selectedId;
            const verdict = verdictOf(summary);
            const cutOffNoFails = summary.state.at === "broken" && summary.counts.failed === 0;
            const total = Math.max(1, summary.counts.planned, summary.counts.passed + summary.counts.failed);
            const passPct = Math.round((summary.counts.passed / total) * 100);
            const failPct = Math.round((summary.counts.failed / total) * 100);
            const countText = cutOffNoFails
              ? "Cut off"
              : verdict === "failed"
                ? `${summary.counts.failed} failed`
                : verdict === "stopped"
                  ? "Stopped"
                  : `${summary.counts.passed} passed`;
            const toneClass = verdict === "failed" ? "bad" : verdict === "stopped" ? "stopped" : "ok";
            const envName = summary.environment.environmentName;
            const envGuard =
              summary.environment.color && summary.environment.color !== "none"
                ? guardFor({ id: summary.environment.environmentId ?? "", name: envName, vars: [], color: summary.environment.color })
                : null;
            const ms = runDurationMs(summary);

            return (
              <div
                key={item.key}
                data-run-id={stored.id}
                role="row"
                aria-rowindex={i + 1}
                aria-selected={isSelected}
                aria-label={mask(rowAccessibleName(stored))}
                tabIndex={stored.id === activeId ? 0 : -1}
                className={cn("runs-row transition-colors", isSelected && "selected")}
                style={{ top: `${top}px`, height: `${ROW_H}px` }}
                onClick={() => onSelect(stored.id, "click")}
                onKeyDown={onRowKeyDown}
              >
                <div role="gridcell" className="runs-result-cell">
                  <span className={`runs-verdict-icon ${toneClass}`} aria-hidden="true">
                    {verdict === "failed" ? <CrossIcon size={10} /> : verdict === "stopped" ? <StopIcon size={10} /> : <CheckIcon size={11} />}
                  </span>
                  {!cutOffNoFails && (
                    <span className="runs-bar" aria-hidden="true">
                      {passPct > 0 && <span className="runs-bar-pass" style={{ width: `${passPct}%` }} />}
                      {failPct > 0 && <span className="runs-bar-fail" style={{ width: `${failPct}%` }} />}
                    </span>
                  )}
                  <span className={`runs-count-num ${toneClass}`}>{countText}</span>
                </div>
                <div role="gridcell" className="runs-what-cell">
                  <span className="runs-kind-icon" aria-hidden="true">
                    <KindIcon kind={summary.subject.kind} />
                  </span>
                  <span className="runs-name">{mask(summary.subject.name || "(unnamed)")}</span>
                  <span className="runs-sub">{mask(runSubjectSubtitle(summary))}</span>
                  {stored.pinnedAt && (
                    <span className="runs-pin-mark" title="Pinned">
                      <PinIcon size={12} filled label="Pinned" />
                    </span>
                  )}
                </div>
                <div
                  role="gridcell"
                  className={`runs-env-cell ${envGuard ? "guarded" : envName ? "" : "none"}`}
                  style={envGuard ? { color: envGuard.cssColor } : undefined}
                >
                  {envName || "None"}
                </div>
                <div role="gridcell" className="runs-when-cell" title={formatDateTime(summary.startedAt)}>
                  {formatTime(summary.startedAt)}
                </div>
                <div role="gridcell" className="runs-took-cell runs-took-col">
                  {summary.state.at === "broken" && !cutOffNoFails ? "Cut off" : ms !== null ? formatMs(ms) : ""}
                </div>
              </div>
            );
          })}
        </div>
        {(loadingMore || scanning) && (
          <div className="runs-scanning-note" role="status">
            {scanning ? "Searching older runs…" : "Loading more runs…"}
          </div>
        )}
      </div>
    </>
  );
}
