import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { writeClipboard } from "../../lib/copyFormats";
import { formatMs } from "../../lib/earlierSends";
import { guardFor, type Environment } from "../../lib/environments";
import { formatDateTime, formatTime } from "../../lib/format";
import type { LibraryState } from "../../lib/library/libraryStore";
import { extractFailure, extractPassedPreview, liveProgress, runResultSentence, runSubjectSubtitle } from "../../lib/runs/cause";
import { changesSinceLastPassed, liveItemNote } from "../../lib/runs/changes";
import { buildRunExports, type RunExportOption } from "../../lib/runs/export";
import { verdictOf, type StoredRun } from "../../lib/runs/record";
import type { LiveRun } from "../../lib/runs/registry";
import { scriptValues } from "../../lib/scriptValues";
import { planRerun, type RerunAction, type RerunPlan } from "../../lib/runs/rerun";
import type { SavedRun } from "../../lib/runs/runStore";
import { saveTextFile } from "../../lib/saveFile";
import { currentMasker, storedSecrets } from "../../lib/secrets";
import { requestFinder } from "../../lib/testing/caseRequest";
import { ArrowLeftIcon, CheckIcon, ChevronDownIcon, CrossIcon, PinIcon, StopIcon, TrashIcon } from "../shell/Icons";

interface Props {
  selectedLive: LiveRun | null;
  selectedStored: StoredRun | null;
  pendingRun?: boolean;
  detail: SavedRun | null;
  detailLoading: boolean;
  lastPassed: SavedRun | null | undefined;
  library: LibraryState;
  environments: readonly Environment[];
  activeEnvId: string | null;
  onStopLive: (runId: string) => void;
  onRerun: (plan: RerunPlan, action?: RerunAction) => void;
  onOpenReport: (saved: SavedRun) => void;
  onOpenCompare: (saved: SavedRun) => void;
  onOpenItem?: (target: { kind: "request" | "suite" | "flow" | "tool" | "send"; id: string }) => void;
  onTogglePin: (stored: StoredRun) => void;
  onDelete: (stored: StoredRun) => void;
  onBackToList: () => void;
  panelFocusRef: React.MutableRefObject<(() => void) | null>;
}

function panelSubtitle(stored: StoredRun): string {
  const { summary } = stored;
  const { subject } = summary;
  const what =
    subject.kind === "csv" && subject.rowsName
      ? `${subject.name} over ${subject.rowsName}`
      : subject.kind === "lookup" && subject.asked
        ? `${subject.name}, ${subject.asked}`
        : `${subject.name || "(unnamed)"} (${runSubjectSubtitle(summary)})`;
  const d = new Date(summary.startedAt);
  const now = new Date();
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  const when =
    d.toDateString() === now.toDateString()
      ? `today ${formatTime(d)}`
      : d.toDateString() === yest.toDateString()
        ? `yesterday ${formatTime(d)}`
        : formatDateTime(d);
  const env = summary.environment.environmentName ? `, on ${summary.environment.environmentName}` : "";
  return `${what}, ${when}${env}`;
}

function openItemInfo(
  stored: StoredRun,
  library: LibraryState,
): { label: string; target: { kind: "request" | "suite" | "flow" | "tool"; id: string } } | null {
  const { subject } = stored.summary;
  const findRequest = requestFinder(library.collections);
  switch (subject.kind) {
    case "send":
      return subject.requestId && findRequest(subject.requestId)
        ? { label: "Open request", target: { kind: "request", id: subject.requestId } }
        : null;
    case "csv":
      return findRequest(subject.requestId)
        ? { label: "Open request", target: { kind: "request", id: subject.requestId } }
        : null;
    case "suite":
      return library.suites.some((s) => s.id === subject.suiteId)
        ? { label: "Open suite", target: { kind: "suite", id: subject.suiteId } }
        : null;
    case "flow":
      return library.flows.some((f) => f.id === subject.flowId)
        ? { label: "Open flow", target: { kind: "flow", id: subject.flowId } }
        : null;
    case "lookup":
      return library.tools.some((t) => t.id === subject.toolId)
        ? { label: "Open tool", target: { kind: "tool", id: subject.toolId } }
        : null;
  }
}

export function RunDetailPanel({
  selectedLive,
  selectedStored,
  pendingRun,
  detail,
  detailLoading,
  lastPassed,
  library,
  environments,
  activeEnvId,
  onStopLive,
  onRerun,
  onOpenReport,
  onOpenCompare,
  onOpenItem,
  onTogglePin,
  onDelete,
  onBackToList,
  panelFocusRef,
}: Props) {
  const mask = currentMasker();
  const [exportOpen, setExportOpen] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const exportWrapRef = useRef<HTMLDivElement>(null);
  const exportBtnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const firstActionRef = useRef<HTMLButtonElement>(null);
  const backBtnRef = useRef<HTMLButtonElement>(null);
  const wantsActionFocus = useRef(false);
  const hadFocusInPanel = useRef(false);

  useEffect(() => {
    setExportOpen(false);
    setExportMsg(null);
  }, [selectedStored?.id, selectedLive?.id, pendingRun]);

  useEffect(() => {
    panelFocusRef.current = () => {
      hadFocusInPanel.current = true;
      if (firstActionRef.current) {
        wantsActionFocus.current = false;
        firstActionRef.current.focus();
      } else {
        wantsActionFocus.current = true;
        backBtnRef.current?.focus();
      }
    };
    return () => {
      panelFocusRef.current = null;
    };
  }, [panelFocusRef]);

  useLayoutEffect(() => {
    const activeEl = document.activeElement;
    // Never pull focus away from another control (e.g. an Undo toast, a dialog, or Library).
    if (activeEl instanceof HTMLElement && activeEl !== document.body && !panelRef.current?.contains(activeEl)) {
      hadFocusInPanel.current = false;
      wantsActionFocus.current = false;
      return;
    }
    const inPanel = hadFocusInPanel.current || Boolean(panelRef.current?.contains(activeEl));
    if (!inPanel && !wantsActionFocus.current) return;
    if (selectedLive && firstActionRef.current) {
      wantsActionFocus.current = true;
      firstActionRef.current.focus();
    } else if (pendingRun && backBtnRef.current) {
      wantsActionFocus.current = true;
      backBtnRef.current.focus();
    } else if (detail && firstActionRef.current && (wantsActionFocus.current || !panelRef.current?.contains(activeEl))) {
      wantsActionFocus.current = false;
      firstActionRef.current.focus();
    } else if (backBtnRef.current && (!activeEl || activeEl === document.body)) {
      wantsActionFocus.current = true;
      backBtnRef.current.focus();
    }
  }, [detail, selectedLive, selectedStored?.id, pendingRun]);

  useEffect(() => {
    if (!exportOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!exportWrapRef.current?.contains(e.target as Node)) setExportOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [exportOpen]);

  // The plan reads them: a script or a hand edit can give a name its value while this is open.
  const scriptVars = useSyncExternalStore(scriptValues.subscribe, scriptValues.get);
  const rerunPlan = useMemo(
    () => (detail ? planRerun(detail, library, environments, activeEnvId) : null),
    [detail, library, environments, activeEnvId, scriptVars],
  );

  const exportOptions = useMemo(
    () => (detail ? buildRunExports(detail, library, storedSecrets()) : []),
    [detail, library],
  );

  const failure = useMemo(() => (detail ? extractFailure(detail, mask) : null), [detail, mask]);
  const passedPreview = useMemo(() => (detail && !failure ? extractPassedPreview(detail, mask) : null), [detail, failure, mask]);
  const changes = useMemo(
    () => (detail ? changesSinceLastPassed(detail, lastPassed, new Date(), mask) : null),
    [detail, lastPassed, mask],
  );
  const liveNote = useMemo(() => (detail ? liveItemNote(detail, library) : undefined), [detail, library]);

  const runExport = async (opt: RunExportOption) => {
    if (opt.disabled) return;
    setExportOpen(false);
    setExportMsg(null);
    try {
      const res = await opt.run();
      if (opt.kind === "copy") {
        const ok = await writeClipboard({ text: res.content });
        setExportMsg(ok ? "Copied to clipboard." : "Could not copy to clipboard.");
      } else {
        const saved = await saveTextFile(res.filename ?? "export.txt", res.content, res.description ?? "File", res.ext ?? "txt");
        if (saved.saved) setExportMsg(saved.path ? `Saved to ${saved.path}.` : "Export downloaded.");
      }
    } catch (e) {
      setExportMsg(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    }
    exportBtnRef.current?.focus();
  };

  const leavePanel = () => {
    hadFocusInPanel.current = false;
    wantsActionFocus.current = false;
    onBackToList();
  };

  const onPanelKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      if (exportOpen) {
        e.preventDefault();
        e.stopPropagation();
        setExportOpen(false);
        exportBtnRef.current?.focus();
      } else {
        e.preventDefault();
        leavePanel();
      }
    }
  };

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(idx + 1) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === "Tab") {
      setExportOpen(false);
    }
  };

  const onPanelBlur = (e: React.FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null) && e.relatedTarget !== null) {
      hadFocusInPanel.current = false;
      wantsActionFocus.current = false;
    }
  };

  if (selectedLive) {
    const prog = liveProgress(selectedLive);
    return (
      <aside
        ref={panelRef}
        className="runs-panel"
        aria-label="Run details"
        onFocus={() => {
          hadFocusInPanel.current = true;
        }}
        onBlur={onPanelBlur}
        onKeyDown={onPanelKeyDown}
      >
        <div className="runs-panel-head">
          <div className="runs-panel-top">
            <h2 className="runs-panel-title">{mask(selectedLive.name)}</h2>
            <button ref={backBtnRef} type="button" className="icon-btn" onClick={leavePanel} aria-label="Back to runs list" title="Back to runs list (Esc)">
              <ArrowLeftIcon size={14} />
            </button>
          </div>
          <p className="runs-panel-sub">Running now · {prog.sub}</p>
          {prog.pct !== null && (
            <div className="runs-panel-bar" aria-hidden="true">
              <span className="runs-bar-running" style={{ width: `${prog.pct}%` }} />
            </div>
          )}
        </div>
        <div className="runs-actions">
          <button
            ref={firstActionRef}
            type="button"
            className="secondary danger runs-action-btn"
            onClick={() => onStopLive(selectedLive.id)}
          >
            <StopIcon size={12} /> Stop run
          </button>
        </div>
      </aside>
    );
  }

  if (pendingRun) {
    return (
      <aside
        ref={panelRef}
        className="runs-panel"
        aria-label="Run details"
        onFocus={() => {
          hadFocusInPanel.current = true;
        }}
        onBlur={onPanelBlur}
        onKeyDown={onPanelKeyDown}
      >
        <div className="runs-panel-head">
          <div className="runs-panel-top">
            <h2 className="runs-panel-title">Finishing run…</h2>
            <button ref={backBtnRef} type="button" className="icon-btn" onClick={leavePanel} aria-label="Back to runs list" title="Back to runs list (Esc)">
              <ArrowLeftIcon size={14} />
            </button>
          </div>
        </div>
        <p className="muted small" role="status">
          Saving results…
        </p>
      </aside>
    );
  }

  if (!selectedStored) {
    return (
      <aside className="runs-panel" aria-label="Run details">
        <p className="muted small">Choose a run from the list to see what happened, what changed since it last passed, and what to do next.</p>
      </aside>
    );
  }

  const { summary } = selectedStored;
  const verdict = verdictOf(summary);
  const total = Math.max(1, summary.counts.planned, summary.counts.passed + summary.counts.failed);
  const passPct = Math.round((summary.counts.passed / total) * 100);
  const failPct = Math.round((summary.counts.failed / total) * 100);
  const isPinned = Boolean(selectedStored.pinnedAt);
  const openInfo = onOpenItem ? openItemInfo(selectedStored, library) : null;
  const guard = rerunPlan?.env ? guardFor(rerunPlan.env) : null;
  const rerunButtonLabel = rerunPlan ? (guard ? `${rerunPlan.label} on ${guard.name}` : rerunPlan.label) : "Run again";

  return (
    <aside
      ref={panelRef}
      className="runs-panel"
      aria-label={mask(`Details for ${summary.subject.name || "selected run"}`)}
      onFocus={() => {
        hadFocusInPanel.current = true;
      }}
      onBlur={onPanelBlur}
      onKeyDown={onPanelKeyDown}
    >
      <div className="runs-panel-head">
        <div className="runs-panel-top">
          <h2 className="runs-panel-title">{mask(runResultSentence(summary))}</h2>
          <div className="runs-panel-head-btns">
            <button
              ref={backBtnRef}
              type="button"
              className="icon-btn"
              onClick={onBackToList}
              aria-label="Back to runs list"
              title="Back to runs list (Esc)"
            >
              <ArrowLeftIcon size={14} />
            </button>
          </div>
        </div>
        <p className="runs-panel-sub">
          <span>{mask(panelSubtitle(selectedStored))}</span>
          {isPinned && (
            <span className="runs-panel-pin-pill">
              <PinIcon size={11} filled /> Pinned
            </span>
          )}
        </p>
        <div className="runs-panel-bar" aria-hidden="true">
          {passPct > 0 && <span className="runs-bar-pass" style={{ width: `${passPct}%` }} />}
          {failPct > 0 && <span className="runs-bar-fail" style={{ width: `${failPct}%` }} />}
        </div>
      </div>

      {detailLoading && !detail && <p className="muted small" role="status">Loading run details…</p>}

      {/* 1. First failure / Cause card (always first when failed or broken) */}
      {failure && (
        <section className="runs-cause-card" aria-label="First failure">
          <div className="runs-cause-head">
            <div className="runs-cause-headline">
              <span className="runs-cause-icon" aria-hidden="true">
                <CrossIcon size={12} />
              </span>
              <span>{failure.headline}</span>
            </div>
            {failure.durationMs !== undefined && <span className="runs-cause-ms">{formatMs(failure.durationMs)}</span>}
          </div>
          {failure.sent && (
            <div className="runs-cause-block">
              <span className="runs-cause-label">Sent</span>
              <pre className="runs-cause-mono">{failure.sent}</pre>
            </div>
          )}
          {failure.check && (
            <div className="runs-cause-block">
              <span className="runs-cause-label">Failed check</span>
              <pre className="runs-cause-mono">{failure.check}</pre>
            </div>
          )}
          {failure.values.length > 0 && (
            <div className="runs-cause-block">
              <span className="runs-cause-label">{failure.valuesLabel ?? "Values"}</span>
              <div className="runs-cause-values">
                {failure.values.map((v) => (
                  <span key={v.key}>
                    <span className="runs-cause-val-key">{v.key}</span>
                    <span className={v.withheld ? "runs-cause-val-withheld" : ""}>{v.value}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
          {failure.answer && (
            <div className="runs-cause-block">
              <span className="runs-cause-label">{failure.answerLabel}</span>
              <pre className="runs-cause-mono">{failure.answer}</pre>
            </div>
          )}
        </section>
      )}

      {/* Passed summary preview (when no failure) */}
      {!failure && detail && (
        <section className="runs-cause-card passed" aria-label="Run result">
          <div className="runs-cause-head">
            <div className="runs-cause-headline">
              <span className="runs-cause-icon" aria-hidden="true">
                {verdict === "stopped" ? <StopIcon size={12} /> : <CheckIcon size={13} />}
              </span>
              <span>{passedPreview?.headline ?? (verdict === "stopped" ? "Stopped before finishing" : "Passed with no failures")}</span>
            </div>
            {passedPreview?.durationMs !== undefined && <span className="runs-cause-ms">{formatMs(passedPreview.durationMs)}</span>}
          </div>
          {passedPreview?.sent && (
            <div className="runs-cause-block">
              <span className="runs-cause-label">Sent</span>
              <pre className="runs-cause-mono">{passedPreview.sent}</pre>
            </div>
          )}
          {passedPreview?.answer && (
            <div className="runs-cause-block">
              <span className="runs-cause-label">Answer</span>
              <pre className="runs-cause-mono">{passedPreview.answer}</pre>
            </div>
          )}
        </section>
      )}

      {/* 2. Since it last passed */}
      {changes && (
        <section className="runs-changes" aria-label="Since it last passed">
          <h3 className="runs-section-title">Since it last passed</h3>
          <p className="runs-changes-sub">{changes.headline}</p>
          {changes.rows.length > 0 && (
            <dl className="runs-changes-dl">
              {changes.rows.map((row) => (
                <div key={row.label} style={{ display: "contents" }}>
                  <dt>{row.label}</dt>
                  <dd className={row.changed ? "" : "unchanged"}>
                    {row.lines.map((line, i) => (
                      <span key={i}>{line}</span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {liveNote && <p className="runs-live-note">{liveNote}</p>}
        </section>
      )}

      {/* 3. Actions */}
      {detail && rerunPlan && (
        <section aria-label="Run actions" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <div className="runs-actions">
            <button
              ref={firstActionRef}
              type="button"
              className={`runs-rerun-btn ${guard ? "guarded" : ""}`}
              style={guard ? ({ "--guard": guard.cssColor } as React.CSSProperties) : undefined}
              aria-disabled={!rerunPlan.canRun}
              aria-describedby={!rerunPlan.canRun ? "runs-rerun-reason" : undefined}
              onClick={() => {
                if (rerunPlan.canRun) onRerun(rerunPlan);
              }}
            >
              {rerunButtonLabel}
            </button>

            {rerunPlan.canRun && rerunPlan.secondary && (
              <button
                type="button"
                className="secondary runs-action-btn"
                onClick={() => onRerun(rerunPlan, rerunPlan.secondary)}
              >
                {rerunPlan.secondary.label}
              </button>
            )}

            {openInfo && onOpenItem && (
              <button
                type="button"
                className="secondary runs-action-btn"
                onClick={() => onOpenItem(openInfo.target)}
              >
                {openInfo.label}
              </button>
            )}

            {onOpenItem && summary.subject.kind === "send" && (
              <button type="button" className="secondary runs-action-btn" title="Open the request as it was sent, with its answer" onClick={() => onOpenItem({ kind: "send", id: selectedStored.id })}>
                Open as sent
              </button>
            )}

            <button
              type="button"
              className="secondary runs-action-btn"
              onClick={() => onOpenReport(detail)}
            >
              Open report
            </button>

            <button
              type="button"
              className="secondary runs-action-btn"
              onClick={() => onOpenCompare(detail)}
            >
              Compare
            </button>

            <div ref={exportWrapRef} className="runs-export-wrap">
              <button
                ref={exportBtnRef}
                type="button"
                className="secondary runs-action-btn"
                aria-haspopup="menu"
                aria-expanded={exportOpen}
                onClick={() => {
                  const next = !exportOpen;
                  setExportOpen(next);
                  if (next) {
                    requestAnimationFrame(() => {
                      exportWrapRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
                    });
                  }
                }}
              >
                Export <ChevronDownIcon size={11} />
              </button>
              {exportOpen && (
                <div className="runs-export-menu" role="menu" aria-label="Export options" onKeyDown={onMenuKeyDown}>
                  {exportOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitem"
                      className="runs-export-item"
                      aria-disabled={opt.disabled || undefined}
                      onClick={() => void runExport(opt)}
                    >
                      <span>{opt.label}</span>
                      {opt.reason && <span className="runs-export-reason">{opt.reason}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              className="secondary runs-action-btn"
              aria-pressed={isPinned}
              onClick={() => onTogglePin(selectedStored)}
            >
              <PinIcon size={13} filled={isPinned} />
              {isPinned ? "Unpin" : "Pin"}
            </button>

            <button
              type="button"
              className="secondary danger runs-action-btn"
              onClick={() => onDelete(selectedStored)}
            >
              <TrashIcon size={13} />
              Delete
            </button>
          </div>

          {!rerunPlan.canRun && rerunPlan.disabledReason && (
            <p id="runs-rerun-reason" className="runs-action-note" role="note">
              {rerunPlan.disabledReason}
            </p>
          )}
          {rerunPlan.canRun && rerunPlan.note && (
            <p className="runs-action-note" role="note">
              {rerunPlan.note}
            </p>
          )}
          {exportMsg && (
            <p className="runs-action-note" role="status">
              {exportMsg}
            </p>
          )}
        </section>
      )}
    </aside>
  );
}
