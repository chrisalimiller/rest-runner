import { useEffect, useMemo, useRef } from "react";
import type { RequestLookup } from "../../lib/flows/flows";
import { whenLabel } from "../../lib/earlierSends";
import { inputChoices } from "../../lib/tools/engine";
import { refreshFromValue, refreshLabel, refreshNote } from "../../lib/tools/refresh";
import type { SessionState } from "../../lib/tools/session";
import { REFRESH_SECONDS, type Tool, type ToolProblem, type ToolRefresh } from "../../lib/tools/types";
import { inputsSummary, progressCounts } from "../../lib/tools/view";
import { guardFor, type Environment } from "../../lib/environments";
import { useKeptScroll } from "../useKeptScroll";
import { Ago } from "./Ago";
import { ToolBoard, type BoardActions } from "./ToolBlocks";
import { InputControl } from "./InputControl";

interface Props {
  tool: Tool;
  state: SessionState;
  findRequest: RequestLookup;
  environment: Environment | null;
  locked?: boolean;
  blocked?: string;
  environmentBar?: React.ReactNode;
  problems: ToolProblem[];
  /** False while the Library is hidden; focus-on-open waits for it. */
  active?: boolean;
  /** Why the tool's auto-refresh cannot go on right now, when it is set to refresh. */
  refreshPaused?: string | null;
  onRefreshChange: (refresh: ToolRefresh | undefined) => void;
  onLookup: () => void;
  onStop: () => void;
  onCopyAll: () => void;
  onSaveHtml: () => void;
  onEdit?: () => void;
  editBtnRef?: React.RefObject<HTMLButtonElement | null>;
  headerExtra?: React.ReactNode;
  actions: Omit<BoardActions, "onRunKey">;
}

/**
 * Whether opening a tool may move focus: not while the user is typing in a field elsewhere (a search box, a dialog).
 * A button, the page body or nothing at all is fair game, so clicking a tool in the sidebar lands in its first input.
 */
export function mayTakeFocus(active: { tagName: string; isContentEditable?: boolean } | null, insideTool = false): boolean {
  if (!active || insideTool || active.tagName === "BODY") return true;
  if (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT") return false;
  return !active.isContentEditable;
}

/** Use mode: the inputs and a Look up button in one header row, then the blocks. Nothing is sent until Look up (or Enter) is pressed. */
export function ToolUse({ tool, state, findRequest, environment, locked = false, blocked, environmentBar, problems, active = true, refreshPaused = null, onRefreshChange, onLookup, onStop, onCopyAll, onSaveHtml, onEdit, editBtnRef, headerExtra, actions }: Props) {
  // Inputs live in the header row beside Look up; Input blocks would only repeat them, so the board leaves them out.
  const boardTool = useMemo(() => (tool.blocks.some((b) => b.type === "input") ? { ...tool, blocks: tool.blocks.filter((b) => b.type !== "input") } : tool), [tool]);
  const onlyInputs = tool.blocks.length > 0 && boardTool.blocks.length === 0;
  const errors = problems.filter((p) => p.level === "error");
  const guard = guardFor(environment);
  const counts = progressCounts(tool, state.results, state.sending);
  const viewingLabel = state.viewing?.sample ? "Sample from the file" : "Saved lookup";
  const viewingText = state.viewing
    ? `${viewingLabel} · ${whenLabel(state.viewing.startedAt)}${state.viewing.environmentName ? ` · ${state.viewing.environmentName}` : ""}${inputsSummary(state.viewing.inputs) ? ` · ${inputsSummary(state.viewing.inputs)}` : ""} · Nothing was sent`
    : "";
  const released = state.releasedFrom !== null;
  const hasAny = !released && (Object.keys(state.results).length > 0 || state.running);
  const failedNote = refreshNote(tool, state.refreshFailed);
  const boardActions: BoardActions = { ...actions, onRunKey: onLookup };
  const formRef = useRef<HTMLFormElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useKeptScroll(tool.id, "page", scrollRef);

  // Once per open (a new tool, or coming back to its tab): the first input, else Look up.
  useEffect(() => {
    if (!active) return;
    const form = formRef.current;
    if (!form || !mayTakeFocus(document.activeElement, form.contains(document.activeElement))) return;
    const target = form.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled)") ?? form.querySelector<HTMLElement>("button[type=submit]");
    target?.focus();
  }, [tool.id, active]);

  return (
    <main className="tool-main">
      <div className="tool-head tool-use-head">
        <div className="tool-head-top">
          <div className="tool-title">
            <h2>{tool.name || "(unnamed)"}</h2>
            {tool.description && <p className="muted small">{tool.description}</p>}
          </div>
          <div className="tool-head-actions">
            {onEdit && (
              <button ref={editBtnRef} type="button" className="secondary" onClick={onEdit}>
                Edit
              </button>
            )}
            <label className="tool-refresh" title="Look up again by itself while this tool is on screen. Action buttons never run by themselves.">
              <span className="muted">Refresh</span>
              <select value={tool.refresh?.everySeconds ?? ""} onChange={(e) => onRefreshChange(refreshFromValue(e.target.value))} aria-label="Refresh">
                <option value="">{refreshLabel(undefined)}</option>
                {REFRESH_SECONDS.map((n) => (
                  <option key={n} value={n}>
                    {refreshLabel(n)}
                  </option>
                ))}
              </select>
            </label>
            {state.running && (
              <button type="button" className="send cancel" onClick={onStop}>
                Stop
              </button>
            )}
            <button type="button" className="secondary" onClick={onCopyAll} disabled={!hasAny || state.running}>
              Copy all
            </button>
            <button type="button" className="secondary" onClick={onSaveHtml} disabled={!hasAny || state.running} title="Save these answers as a web page to send to someone. Secret values are masked.">
              Save as HTML
            </button>
            {headerExtra}
          </div>
        </div>
        {environmentBar}
        <form
          ref={formRef}
          className="tool-use-bar"
          onSubmit={(e) => {
            e.preventDefault();
            onLookup();
          }}
          aria-label="Tool inputs"
        >
          {tool.inputs.map((i) => (
            <InputControl key={i.name} input={i} value={state.inputs[i.name] ?? ""} onChange={(v) => actions.onInput(i.name, v)} onEnter={onLookup} choices={inputChoices(i, state.results)} />
          ))}
          <button
            type="submit"
            className={`send tool-lookup ${guard || blocked ? "guarded" : ""}`}
            style={guard || blocked ? ({ "--guard": blocked ? "var(--danger)" : guard!.cssColor } as React.CSSProperties) : undefined}
            disabled={state.running || errors.length > 0 || !!blocked}
            title={blocked ?? (errors[0]?.message ?? "Send this tool's requests and fill in the blocks")}
          >
            {state.running || blocked || (!guard && !locked) ? "Look up" : environment ? `Look up on ${environment.name || "(unnamed)"}` : "Look up with no environment"}
          </button>
          <div className={`tool-status ${state.viewing ? "saved" : ""}`} role="status" >
            {state.viewing && (
              <span className="tool-viewing" title={viewingText}>
                <strong>{viewingLabel}</strong>
                {viewingText.slice(viewingLabel.length)}
              </span>
            )}
            {!state.viewing && state.startedAt && (
              <span className="muted">
                {state.running ? "Looking up…" : state.refreshing ? "Refreshing…" : state.ranAt !== null ? <Ago at={state.ranAt} prefix="Updated " /> : `Looked up ${whenLabel(state.startedAt)}`}
                {state.stopped ? " · stopped" : ""}
              </span>
            )}
            {!hasAny && !state.viewing && !released && !state.answersLost && !state.changed && <span className="muted">Not looked up yet.</span>}
            {hasAny && (
              <span className="tool-counts">
                {counts.done} of {counts.total} calls done{counts.running > 0 ? `, ${counts.running} running` : ""}
              </span>
            )}
          </div>
        </form>
        {state.viewing?.broken && (
          <p className="tool-refresh-note small tone-warn" role="status">
            {state.viewing.broken}
          </p>
        )}
        {failedNote && (
          <p className="tool-refresh-note small tone-warn" role="status">
            {failedNote}
          </p>
        )}
        {tool.refresh && refreshPaused && !state.error && (
          <p className="tool-refresh-note small muted" role="status">
            Refresh paused. {refreshPaused}
          </p>
        )}
        {state.error && (
          <p className="tool-error tone-bad" role="alert">
            {state.error}
          </p>
        )}
        {errors.length > 0 && !state.error && (
          <p className="tool-error tone-bad" role="alert">
            {errors[0].message}
          </p>
        )}
      </div>
      <div className="tool-scroll" ref={scrollRef}>
        {!onlyInputs && !hasAny && !state.viewing && !released && (
          <p className="muted tool-idle-line" role={state.answersLost || state.changed ? "status" : undefined}>
            {state.answersLost
              ? "The last answers could not be restored from history. Look up to get them again."
              : state.changed
                ? "The tool changed. Press Look up to see it with new answers."
                : "Look up to fill these in."}
          </p>
        )}
        {released ? (
          <p className="muted tool-idle-line" role="status">
            Loading the last answers…
          </p>
        ) : onlyInputs ? (
          <p className="muted tool-empty-board">This tool only has inputs. Press Edit to add blocks for the answers.</p>
        ) : (
          <ToolBoard key={tool.id} tool={boardTool} state={state} findRequest={findRequest} actions={boardActions} />
        )}
      </div>
    </main>
  );
}
