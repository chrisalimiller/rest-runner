import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatMs } from "../../lib/earlierSends";
import { formatDate, formatDateTime, formatTime } from "../../lib/format";
import { runDurationMs, runSubjectSubtitle } from "../../lib/runs/cause";
import { verdictOf, type RunKind, type StoredRun } from "../../lib/runs/record";
import type { LiveRun } from "../../lib/runs/registry";
import { CheckIcon, ClockIcon, CrossIcon, DotIcon, FlowsIcon, PinIcon, PlayFilledIcon, StopIcon, TestingIcon, ToolsIcon } from "../shell/Icons";

const HEADING_H = 34;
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
  onSelect: (id: string) => void;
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

function liveProgressText(run: LiveRun): { sub: string; pct: number | null; envName: string; isProd: boolean } {
  const { view } = run;
  if ("results" in view && "total" in view) {
    const done = view.results.length;
    const total = view.total;
    return {
      sub: `${done} of ${total} rows`,
      pct: total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null,
      envName: view.environment.environmentName ?? "",
      isProd: false,
    };
  }
  if ("planned" in view && "results" in view) {
    const done = view.results.length;
    return {
      sub: `${done} of ${view.planned} case runs`,
      pct: view.planned > 0 ? Math.min(100, Math.round((done / view.planned) * 100)) : null,
      envName: view.environmentName ?? "",
      isProd: false,
    };
  }
  if ("steps" in view) {
    const n = view.steps.length;
    return {
      sub: n > 0 ? `${n} ${n === 1 ? "step" : "steps"} done` : "Running steps…",
      pct: null,
      envName: view.environmentName ?? "",
      isProd: false,
    };
  }
  if ("toolId" in view) {
    return { sub: "Looking up…", pct: null, envName: "", isProd: false };
  }
  return {
    sub: "Sending…",
    pct: null,
    envName: "environment" in view ? (view.environment.environmentName ?? "") : "",
    isProd: false,
  };
}

function rowAccessibleName(stored: StoredRun): string {
  const { summary } = stored;
  const verdict = verdictOf(summary);
  const statusWord =
    verdict === "failed"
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

/** Virtualized list of running and saved runs, grouped under day headings. */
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
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(600);
  const pendingFocusId = useRef<string | null>(null);

  // Build flat items + precomputed offsets for O(log n) virtualization.
  const { items, offsets, totalHeight, selectableIndices, idToIndex } = useMemo(() => {
    const now = new Date();
    const todayStr = now.toDateString();
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    const yesterdayStr = yest.toDateString();

    const list: ListItem[] = [];
    if (liveRuns.length > 0) {
      list.push({ kind: "heading", key: "h-running", label: "Running" });
      for (const run of liveRuns) list.push({ kind: "live", key: `live:${run.id}`, run });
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
    if (hasMore && !loadingMore && el.scrollTop + el.clientHeight >= el.scrollHeight - 600) {
      onLoadMore();
    }
  }, [hasMore, loadingMore, onLoadMore]);

  // Binary search for first visible index.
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
    },
    [items.length, offsets],
  );

  // Focus a newly navigated row once virtualized into the DOM.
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
    const id = selectedId ?? (selectableIndices.length > 0 ? (items[selectableIndices[0]] as { run: { id: string } }).run.id : null);
    if (!id) return;
    const idx = idToIndex.get(id);
    if (idx !== undefined) ensureVisible(idx);
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-run-id="${CSS.escape(id)}"]`);
    if (el) el.focus();
    else pendingFocusId.current = id;
  }, [selectedId, selectableIndices, items, idToIndex, ensureVisible]);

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
    onSelect(targetId);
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
        role="listbox"
        aria-label="Runs"
        onScroll={handleScroll}
      >
        <div className="runs-list-canvas" style={{ height: `${totalHeight}px` }}>
          {items.slice(start, end).map((item, offsetIdx) => {
            const i = start + offsetIdx;
            const top = offsets[i];
            if (item.kind === "heading") {
              return (
                <div key={item.key} className="runs-day-heading" style={{ top: `${top}px`, height: `${HEADING_H}px` }} role="presentation">
                  {item.label}
                </div>
              );
            }
            if (item.kind === "live") {
              const live = item.run;
              const isSelected = live.id === selectedId;
              const prog = liveProgressText(live);
              return (
                <div
                  key={item.key}
                  data-run-id={live.id}
                  role="option"
                  aria-selected={isSelected}
                  aria-label={`${live.name}, ${KIND_LABEL[live.kind]}, running, ${prog.sub}`}
                  tabIndex={live.id === activeId ? 0 : -1}
                  className={`runs-row ${isSelected ? "selected" : ""}`}
                  style={{ top: `${top}px`, height: `${ROW_H}px` }}
                  onClick={() => onSelect(live.id)}
                  onKeyDown={onRowKeyDown}
                >
                  <div className="runs-result-cell">
                    <span className="runs-verdict-icon running" aria-hidden="true">
                      <DotIcon size={9} />
                    </span>
                    <span className="runs-bar" aria-hidden="true">
                      <span className="runs-bar-running" style={{ width: `${prog.pct ?? 55}%` }} />
                    </span>
                  </div>
                  <div className="runs-what-cell">
                    <span className="runs-kind-icon" aria-hidden="true">
                      <KindIcon kind={live.kind} />
                    </span>
                    <span className="runs-name">{live.name}</span>
                    <span className="runs-sub">{prog.sub}</span>
                  </div>
                  <div className={`runs-env-cell ${prog.envName ? "" : "none"}`}>{prog.envName || "None"}</div>
                  <div className="runs-when-cell">Running</div>
                  <button
                    type="button"
                    className="secondary danger runs-row-stop runs-took-col"
                    aria-label={`Stop ${live.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onStopLive(live.id);
                    }}
                  >
                    Stop
                  </button>
                </div>
              );
            }

            const stored = item.run;
            const { summary } = stored;
            const isSelected = stored.id === selectedId;
            const verdict = verdictOf(summary);
            const total = Math.max(1, summary.counts.planned, summary.counts.passed + summary.counts.failed);
            const passPct = Math.round((summary.counts.passed / total) * 100);
            const failPct = Math.round((summary.counts.failed / total) * 100);
            const countNum = verdict === "failed" ? Math.max(1, summary.counts.failed) : summary.counts.passed;
            const toneClass = verdict === "failed" ? "bad" : verdict === "stopped" ? "stopped" : "ok";
            const envName = summary.environment.environmentName;
            const isProd = summary.environment.color === "red" || envName.toLowerCase() === "production";
            const ms = runDurationMs(summary);

            return (
              <div
                key={item.key}
                data-run-id={stored.id}
                role="option"
                aria-selected={isSelected}
                aria-label={rowAccessibleName(stored)}
                tabIndex={stored.id === activeId ? 0 : -1}
                className={`runs-row ${isSelected ? "selected" : ""}`}
                style={{ top: `${top}px`, height: `${ROW_H}px` }}
                onClick={() => onSelect(stored.id)}
                onKeyDown={onRowKeyDown}
              >
                <div className="runs-result-cell">
                  <span className={`runs-verdict-icon ${toneClass}`} aria-hidden="true">
                    {verdict === "failed" ? <CrossIcon size={10} /> : verdict === "stopped" ? <StopIcon size={10} /> : <CheckIcon size={11} />}
                  </span>
                  <span className="runs-bar" aria-hidden="true">
                    {passPct > 0 && <span className="runs-bar-pass" style={{ width: `${passPct}%` }} />}
                    {failPct > 0 && <span className="runs-bar-fail" style={{ width: `${failPct}%` }} />}
                  </span>
                  <span className={`runs-count-num ${toneClass}`}>{countNum}</span>
                </div>
                <div className="runs-what-cell">
                  <span className="runs-kind-icon" aria-hidden="true">
                    <KindIcon kind={summary.subject.kind} />
                  </span>
                  <span className="runs-name">{summary.subject.name || "(unnamed)"}</span>
                  <span className="runs-sub">{runSubjectSubtitle(summary)}</span>
                  {stored.pinnedAt && (
                    <span className="runs-pin-mark" title="Pinned">
                      <PinIcon size={12} filled label="Pinned" />
                    </span>
                  )}
                </div>
                <div className={`runs-env-cell ${isProd ? "prod" : envName ? "" : "none"}`}>{envName || "None"}</div>
                <div className="runs-when-cell" title={formatDateTime(summary.startedAt)}>
                  {formatTime(summary.startedAt)}
                </div>
                <div className="runs-took-cell runs-took-col">
                  {summary.state.at === "broken" ? "Cut off" : ms !== null ? formatMs(ms) : ""}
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
