import { useEffect, useMemo, useRef } from "react";
import type { RequestLookup } from "../../lib/flows/flows";
import { whenLabel } from "../../lib/earlierSends";
import { inputChoices } from "../../lib/tools/engine";
import { refreshFromValue, refreshLabel, refreshNote } from "../../lib/tools/refresh";
import type { SessionState } from "../../lib/tools/session";
import { REFRESH_SECONDS, type Tool, type ToolProblem, type ToolRefresh } from "../../lib/tools/types";
import { inputsSummary, progressCounts } from "../../lib/tools/view";
import { guardFor, type Environment } from "../../lib/environments";
import { Copy, Download, MoreHorizontal, RefreshCw } from "lucide-react";
import { Fragment } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { MenuItem } from "../shell/OverflowMenu";
import { useKeptScroll } from "../useKeptScroll";
import { Ago } from "./Ago";
import { ToolBoard, type BoardActions } from "./ToolBlocks";
import { InputControl } from "./InputControl";

const REFRESH_OFF = "__off__";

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
  recentLookups?: React.ReactNode;
  menuItems?: MenuItem[];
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
export function ToolUse({ tool, state, findRequest, environment, locked = false, blocked, environmentBar, problems, active = true, refreshPaused = null, onRefreshChange, onLookup, onStop, onCopyAll, onSaveHtml, onEdit, editBtnRef, recentLookups, menuItems, headerExtra, actions }: Props) {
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
              <Button
                ref={editBtnRef}
                type="button"
                variant="secondary"
                size="sm"
                onClick={onEdit}
              >
                Edit
              </Button>
            )}
            <div className="tool-refresh flex items-center gap-1" title="Look up again by itself while this tool is on screen. Action buttons never run by themselves.">
              <RefreshCw className="size-3 text-muted-foreground" aria-hidden="true" />
              <Label className="sr-only">Refresh</Label>
              <Select
                value={tool.refresh?.everySeconds !== undefined ? String(tool.refresh.everySeconds) : REFRESH_OFF}
                onValueChange={(v) => onRefreshChange(refreshFromValue(v === REFRESH_OFF ? "" : v))}
              >
                <SelectTrigger
                  size="sm"
                  className="h-7 w-auto min-w-[4.5rem] border-transparent bg-transparent px-2 text-xs text-muted-foreground shadow-none hover:bg-accent hover:text-foreground"
                  aria-label="Refresh"
                >
                  <SelectValue>{refreshLabel(tool.refresh?.everySeconds)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={REFRESH_OFF}>{refreshLabel(undefined)}</SelectItem>
                  {REFRESH_SECONDS.map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {refreshLabel(n)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {state.running && (
              <Button type="button" variant="destructive" size="sm" className="send cancel" onClick={onStop}>
                Stop
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onCopyAll}
              disabled={!hasAny || state.running}
            >
              Copy all
            </Button>
            {recentLookups}
            {headerExtra}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="overflow-btn"
                  aria-label="Tool actions"
                  title="More actions"
                >
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[200px]">
                <DropdownMenuItem disabled={!hasAny || state.running} onSelect={onCopyAll}>
                  <Copy className="size-3.5" />
                  Copy all answers
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!hasAny || state.running} onSelect={onSaveHtml}>
                  <Download className="size-3.5" />
                  Save as HTML
                </DropdownMenuItem>
                {menuItems && menuItems.length > 0 && (
                  <>
                    <DropdownMenuSeparator />
                    {menuItems.map((item) => (
                      <Fragment key={item.label}>
                        {item.separated && <DropdownMenuSeparator />}
                        <DropdownMenuItem
                          variant={item.danger ? "destructive" : "default"}
                          disabled={item.disabled}
                          title={item.title}
                          onSelect={item.onSelect}
                        >
                          {item.icon}
                          {item.label}
                        </DropdownMenuItem>
                      </Fragment>
                    ))}
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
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
          <Button
            type="submit"
            variant={guard || blocked ? "guarded" : "primary"}
            size="lg"
            className={cn("send tool-lookup px-4", (guard || blocked) && "guarded")}
            style={guard || blocked ? ({ "--guard": blocked ? "var(--danger)" : guard!.cssColor } as React.CSSProperties) : undefined}
            disabled={state.running || errors.length > 0 || !!blocked}
            title={blocked ?? (errors[0]?.message ?? "Send this tool's requests and fill in the blocks")}
          >
            {state.running || blocked || (!guard && !locked) ? "Look up" : environment ? `Look up on ${environment.name || "(unnamed)"}` : "Look up with no environment"}
          </Button>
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
          <Alert variant="destructive" className="tool-error py-2 text-xs">
            <span className="tone-bad col-span-2">{state.error}</span>
          </Alert>
        )}
        {errors.length > 0 && !state.error && (
          <Alert variant="destructive" className="tool-error py-2 text-xs">
            <span className="tone-bad col-span-2">{errors[0].message}</span>
          </Alert>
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
