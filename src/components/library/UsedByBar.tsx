import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { navigate } from "../../lib/library/navigate";
import { formatUsedBySummary, type RequestUses } from "../../lib/library/usedBy";
import { ExitDiv } from "../ExitDiv";
import { ChevronDownIcon, FlowsIcon, TestingIcon, ToolsIcon } from "../shell/Icons";
import { useEscape } from "../useEscape";
import "./whereUsed.css";

interface Props {
  uses: RequestUses;
  projectCount: number;
  disabled?: boolean;
}

/**
 * Shown in the save bar when a saved request has unsaved changes and is used elsewhere:
 * reads "Used by 2 suites, 1 flow" and opens an upward list so any use can be opened directly.
 */
export const UsedByBar = memo(function UsedByBar({ uses, projectCount, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<React.CSSProperties | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const summary = formatUsedBySummary(uses.counts);
  const showProjects = projectCount > 1;

  const close = (restoreFocus = false) => {
    setOpen(false);
    setPos(null);
    if (restoreFocus) window.setTimeout(() => triggerRef.current?.focus(), 0);
  };

  useEscape(() => close(true), open);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const trigger = triggerRef.current?.getBoundingClientRect();
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const width = panel.offsetWidth || 360;
      const height = panel.offsetHeight || 200;
      const left = Math.max(8, Math.min(trigger.left, window.innerWidth - width - 8));
      const bottom = Math.max(8, window.innerHeight - trigger.top + 6);
      const top = Math.max(8, trigger.top - height - 6);
      setPos(trigger.top - height - 6 >= 8 ? { bottom, left } : { top, left });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, uses]);

  // The panel cannot take focus while it is still hidden, waiting to be placed.
  const placed = pos !== null;
  useEffect(() => {
    if (open && placed) panelRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!panelRef.current?.contains(e.target as Node) && !triggerRef.current?.contains(e.target as Node)) close(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Tab") {
      close(false);
      return;
    }
    const buttons = [...(panelRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    if (buttons.length === 0) return;
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let to = -1;
    if (e.key === "ArrowDown") to = (i + 1) % buttons.length;
    else if (e.key === "ArrowUp") to = (i - 1 + buttons.length) % buttons.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = buttons.length - 1;
    if (to >= 0) {
      e.preventDefault();
      buttons[to]?.focus();
    }
  };

  if (!summary) return null;

  return (
    <span className="popover-host">
      <button
        ref={triggerRef}
        type="button"
        className="used-by-trigger"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Saving updates these at once, with Undo. Open the list to jump to any of them."
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <span className="used-by-trigger-text">{summary}</span>
        <ChevronDownIcon size={11} />
      </button>
      {open && !disabled && (
        <ExitDiv
          ref={panelRef}
          className="popover-panel used-by-popover rr-pop rr-pop-bl"
          role="dialog"
          aria-label={summary}
          style={pos ?? { visibility: "hidden" }}
          onKeyDown={onKeyDown}
        >
          <p className="used-by-popover-head">Saving updates these at once, with Undo.</p>
          <div className="used-by-popover-list">
            {uses.cases.map((c) => (
              <button
                key={c.key}
                type="button"
                className="used-by-popover-row"
                onClick={() => {
                  close(false);
                  navigate({ kind: "suite", id: c.suiteId, caseId: c.caseId });
                }}
              >
                <TestingIcon size={13} className="where-used-icon" />
                <span className="used-by-popover-name" title={c.suiteName}>
                  {c.suiteName}
                </span>
                <span className="used-by-popover-detail">
                  Case {c.caseNumber}
                  {showProjects && c.projectName ? ` · ${c.projectName}` : ""}
                </span>
              </button>
            ))}
            {uses.flowSteps.map((f) => (
              <button
                key={f.key}
                type="button"
                className="used-by-popover-row"
                onClick={() => {
                  close(false);
                  navigate({ kind: "flow", id: f.flowId, nodeId: f.nodeId });
                }}
              >
                <FlowsIcon size={13} className="where-used-icon" />
                <span className="used-by-popover-name" title={f.flowName}>
                  {f.flowName}
                </span>
                <span className="used-by-popover-detail">
                  {f.stepNumber !== null ? `Step ${f.stepNumber}` : f.stepLabel}
                  {showProjects && f.projectName ? ` · ${f.projectName}` : ""}
                </span>
              </button>
            ))}
            {uses.toolCalls.map((t) => (
              <button
                key={t.key}
                type="button"
                className="used-by-popover-row"
                onClick={() => {
                  close(false);
                  navigate({ kind: "tool", id: t.toolId });
                }}
              >
                <ToolsIcon size={13} className="where-used-icon" />
                <span className="used-by-popover-name" title={t.toolName}>
                  {t.toolName}
                </span>
                <span className="used-by-popover-detail">
                  {t.callName}
                  {showProjects && t.projectName ? ` · ${t.projectName}` : ""}
                </span>
              </button>
            ))}
          </div>
        </ExitDiv>
      )}
    </span>
  );
});
