import { Check, Download, ExternalLink, FileText, GitCompare, MoreHorizontal, Pin, Square, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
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
            <Button ref={backBtnRef} type="button" variant="ghost" size="icon-sm" onClick={leavePanel} aria-label="Back to runs list" title="Back to runs list (Esc)">
              <X className="size-3.5" />
            </Button>
          </div>
          <p className="runs-panel-sub">Running now · {prog.sub}</p>
          {prog.pct !== null && (
            <div className="runs-panel-bar" aria-hidden="true">
              <span className="runs-bar-running" style={{ width: `${prog.pct}%` }} />
            </div>
          )}
        </div>
        <div className="runs-actions">
          <Button
            ref={firstActionRef}
            type="button"
            variant="outline"
            size="sm"
            className="runs-action-btn border-destructive/40 text-destructive hover:bg-destructive/15 hover:text-destructive"
            onClick={() => onStopLive(selectedLive.id)}
          >
            <Square className="size-3" /> Stop run
          </Button>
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
            <Button ref={backBtnRef} type="button" variant="ghost" size="icon-sm" onClick={leavePanel} aria-label="Back to runs list" title="Back to runs list (Esc)">
              <X className="size-3.5" />
            </Button>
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
            <Button
              ref={backBtnRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onBackToList}
              aria-label="Back to runs list"
              title="Back to runs list (Esc)"
            >
              <X className="size-3.5" />
            </Button>
          </div>
        </div>
        <p className="runs-panel-sub">
          <span>{mask(panelSubtitle(selectedStored))}</span>
          {isPinned && (
            <Badge variant="outline" className="runs-panel-pin-pill ml-1 gap-1 rounded-sm px-1.5 py-0 text-[10px]">
              <Pin className="size-2.5 fill-current" /> Pinned
            </Badge>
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
        <Card className="runs-cause-card gap-2 p-3 shadow-none" aria-label="First failure">
          <div className="runs-cause-head">
            <div className="runs-cause-headline">
              <span className="runs-cause-icon" aria-hidden="true">
                <X className="size-3" />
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
        </Card>
      )}

      {/* Passed summary preview (when no failure) */}
      {!failure && detail && (
        <Card className="runs-cause-card passed gap-2 p-3 shadow-none" aria-label="Run result">
          <div className="runs-cause-head">
            <div className="runs-cause-headline">
              <span className="runs-cause-icon" aria-hidden="true">
                {verdict === "stopped" ? <Square className="size-3" /> : <Check className="size-3.5" />}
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
        </Card>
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
        <section className="runs-actions-section" aria-label="Run actions">
          <div className="runs-actions-primary">
            <Button
              ref={firstActionRef}
              type="button"
              variant={guard ? "guarded" : "primary"}
              size="default"
              className={cn("runs-rerun-btn", guard && "guarded")}
              style={guard ? ({ "--guard": guard.cssColor } as React.CSSProperties) : undefined}
              aria-disabled={!rerunPlan.canRun}
              aria-describedby={!rerunPlan.canRun ? "runs-rerun-reason" : undefined}
              onClick={() => {
                if (rerunPlan.canRun) onRerun(rerunPlan);
              }}
            >
              {rerunButtonLabel}
            </Button>

            {((rerunPlan.canRun && rerunPlan.secondary) || (onOpenItem && summary.subject.kind === "send")) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    className="runs-more-btn"
                    aria-label="More run actions"
                    title="More actions"
                  >
                    <MoreHorizontal className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" aria-label="More run actions" className="min-w-[200px]">
                  {rerunPlan.canRun && rerunPlan.secondary && (
                    <DropdownMenuItem onSelect={() => onRerun(rerunPlan, rerunPlan.secondary)}>
                      {rerunPlan.secondary.label}
                    </DropdownMenuItem>
                  )}
                  {onOpenItem && summary.subject.kind === "send" && (
                    <DropdownMenuItem onSelect={() => onOpenItem({ kind: "send", id: selectedStored.id })}>
                      Open as sent
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>

          <div className="runs-actions-strip" role="group" aria-label="Secondary run actions">
            {openInfo && onOpenItem && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="runs-strip-btn"
                onClick={() => onOpenItem(openInfo.target)}
              >
                <ExternalLink className="size-3" />
                {openInfo.label}
              </Button>
            )}

            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="runs-strip-btn"
              onClick={() => onOpenReport(detail)}
            >
              <FileText className="size-3" />
              Open report
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="runs-strip-btn"
              onClick={() => onOpenCompare(detail)}
            >
              <GitCompare className="size-3" />
              Compare
            </Button>

            {exportOptions.length > 0 && (
              <DropdownMenu open={exportOpen} onOpenChange={setExportOpen}>
                <DropdownMenuTrigger asChild>
                  <Button
                    ref={exportBtnRef}
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="runs-strip-btn"
                    aria-label="Export"
                  >
                    <Download className="size-3" />
                    Export
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" aria-label="Export formats" className="min-w-[200px]">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">Export formats</DropdownMenuLabel>
                    {exportOptions.map((opt) => (
                      <DropdownMenuItem
                        key={opt.id}
                        disabled={opt.disabled}
                        className="flex flex-col items-start gap-0.5"
                        onSelect={() => void runExport(opt)}
                      >
                        <span>{opt.label}</span>
                        {opt.reason && <span className="text-[11px] text-muted-foreground">{opt.reason}</span>}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            <Button
              type="button"
              variant="ghost"
              size="xs"
              className={cn("runs-strip-btn", isPinned && "active")}
              aria-pressed={isPinned}
              onClick={() => onTogglePin(selectedStored)}
            >
              <Pin className={cn("size-3", isPinned && "fill-current")} />
              {isPinned ? "Unpin" : "Pin"}
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="runs-strip-btn danger"
              onClick={() => onDelete(selectedStored)}
            >
              <Trash2 className="size-3" />
              Delete
            </Button>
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
