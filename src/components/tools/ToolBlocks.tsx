import { Fragment, memo, useCallback, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody as UiTableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import "../revealsMotion.css";
import { requestPlaceholders } from "../../lib/request";
import type { RequestLookup } from "../../lib/flows/flows";
import { groupRows, resolveBoardMode, sectionTitle, type LayoutRow } from "../../lib/tools/layout";
import {
  loadActiveTab,
  loadCollapsedSections,
  nextTabIndex,
  resolveActiveTab,
  saveActiveTab,
  saveCollapsedSections,
  toggleCollapsedSection,
} from "../../lib/tools/layoutState";
import { blockDeps, depsEqual } from "../../lib/tools/blockDeps";
import { callNeeds, findList, listsToAsk } from "../../lib/tools/lists";
import { blockSamples, inputScope, trendOf } from "../../lib/tools/metrics";
import { answerHistoryEnvironment } from "../../lib/tools/session";
import { emptyMessage, responseImage, type EmptyReason } from "../../lib/tools/responseValue";
import { pendingRows, type PendingPick, type SessionState } from "../../lib/tools/session";
import { ariaSort, cycleSort, hasFilter, initialTableState, moreLabel, orderRows, setQuery, showMore, tableText, windowRows, type TableUiState } from "../../lib/tools/tableState";
import type { CallResult, Tool, ToolBlock, ToolCall } from "../../lib/tools/types";
import {
  callView,
  canRetry,
  fieldRows,
  type FieldTable,
  jsonText,
  numberView,
  rawResponseText,
  requestLine,
  reuseNote,
  statusBadgeView,
  headerStatus,
  statusLabel,
  tableSortKeys,
  tableView,
  eachCapNote,
  eachLabel,
  eachStatusText,
  perItemListName,
  type CallView,
  type CellMark,
  type CellStatus,
  type RowDetail,
} from "../../lib/tools/view";
import { eachFailed, inputChoices, type WriteGuard } from "../../lib/tools/engine";
import { BodyView } from "../BodyView";
import { RainbowText } from "../RainbowText";
import { ChevronDownIcon, RetryIcon, ChevronUpIcon, ChevronRightIcon } from "../shell/Icons";
import { OverflowMenu } from "../shell/OverflowMenu";
import { Ago } from "./Ago";
import { BlockTitle, FieldEdit, type BlockEditing } from "./BlockEdit";
import { ChartBody, MetricChartBody } from "./ToolChart";
import { ChartEdit } from "./ChartEdit";
import { InputControl } from "./InputControl";
import { NumberTrend } from "./NumberTrend";
import { useMetricSeries } from "./useMetricSeries";
import { useResponseText } from "./useResponseText";
import { visibleFieldIndexes } from "../../lib/tools/builder";
import { formatDateTime } from "../../lib/format";

/** The blocks of a tool's page in Use mode. Each fills in by itself when its call finishes. */

export interface BoardActions {
  onInput: (name: string, value: string) => void;
  onRunKey: () => void;
  onRetry: (callId: string) => void;
  /** The refresh button in a data block's header: run that block's call again, and the calls that read from it. Without this there is no button. */
  onRefreshBlock?: (callId: string) => void;
  /** Send one item of a call that runs once per item again (Retry in a table cell). */
  onRetryItem?: (callId: string, index: number) => void;
  onOpenRequest: (requestId: string) => void;
  onCopy: (text: string) => void;
  /** The user chose a row (or, with `listId`, an item of one of the call's lists) while a lookup waits for it. Null for none. */
  onPick: (callId: string, index: number | null, listId?: string) => void;
  /** An Action button was pressed: run this write call. */
  onRunAction: (callId: string) => void;
  /** Set when the environment in use asks before a write. Action buttons say so and ask first. */
  guard?: WriteGuard | null;
  environmentId?: string | null;
  environmentName?: string;
  blocked?: string;
  /** Change the row picked in a pick-a-row call after the lookup finished; only the calls that read from it run again. Without this the picked row is read-only. */
  onChangeRow?: (callId: string, index: number | null, listId?: string) => void;
  /** A block's request is gone: switch to Build with this block selected so another request can be chosen. */
  onChooseRequest?: (blockId: string) => void;
  /** Whether Retry on this call runs only that call (true) or the whole lookup (false). Default false. */
  retryAlone?: (callId: string) => boolean;
}

interface BoardProps {
  tool: Tool;
  state: SessionState;
  findRequest: RequestLookup;
  actions: BoardActions;
  /** Optional container width (px) for deterministic narrow-width stacking (browser uses CSS container queries). */
  widthPx?: number;
}

/** Blocks grouped by row, rows in order, blocks in array order. */
export const blockRows = groupRows;

const tabDomId = (panelId: string, sectionId: string) => `${panelId}-tab-${sectionId}`;

/**
 * The same actions object for as long as the page offers the same handlers, calling whatever handler was passed last. The page
 * builds its actions afresh on every render; this keeps a block whose own data did not change from rendering again for that alone.
 * Which handlers are present decides what a block shows (a Refresh button, Retry or Run lookup again), so a change there is a new object.
 */
export function useStableActions(actions: BoardActions): BoardActions {
  const latest = useRef(actions);
  latest.current = actions;
  const { onRefreshBlock, onRetryItem, onChangeRow, onChooseRequest, retryAlone, guard, environmentId, environmentName, blocked } = actions;
  const has = [!!onRefreshBlock, !!onRetryItem, !!onChangeRow, !!onChooseRequest, !!retryAlone];
  return useMemo((): BoardActions => {
    const [refresh, retryItem, changeRow, chooseRequest, alone] = has;
    const a = () => latest.current;
    return {
      onInput: (name, value) => a().onInput(name, value),
      onRunKey: () => a().onRunKey(),
      onRetry: (callId) => a().onRetry(callId),
      onOpenRequest: (requestId) => a().onOpenRequest(requestId),
      onCopy: (text) => a().onCopy(text),
      onPick: (callId, index, listId) => a().onPick(callId, index, listId),
      onRunAction: (callId) => a().onRunAction(callId),
      guard,
      environmentId,
      environmentName,
      blocked,
      ...(refresh ? { onRefreshBlock: (callId: string) => a().onRefreshBlock?.(callId) } : {}),
      ...(retryItem ? { onRetryItem: (callId: string, index: number) => a().onRetryItem?.(callId, index) } : {}),
      ...(changeRow ? { onChangeRow: (callId: string, index: number | null, listId?: string) => a().onChangeRow?.(callId, index, listId) } : {}),
      ...(chooseRequest ? { onChooseRequest: (blockId: string) => a().onChooseRequest?.(blockId) } : {}),
      ...(alone ? { retryAlone: (callId: string) => a().retryAlone?.(callId) ?? false } : {}),
    };
  }, [...has, guard === undefined, guard?.name, guard?.cssColor, guard?.production, environmentId, environmentName, blocked]);
}

export function ToolBoard({ tool, state, findRequest, actions: pageActions, widthPx }: BoardProps) {
  const actions = useStableActions(pageActions);
  const board = resolveBoardMode(tool, { widthPx });
  const [stateToolId, setStateToolId] = useState(tool.id);
  const [collapsed, setCollapsed] = useState<string[]>(() => loadCollapsedSections(tool.id));
  const [savedTab, setSavedTab] = useState<string | null>(() => loadActiveTab(tool.id));
  if (stateToolId !== tool.id) {
    setStateToolId(tool.id);
    setCollapsed(loadCollapsedSections(tool.id));
    setSavedTab(loadActiveTab(tool.id));
  }
  const panelId = useId();
  const tabStripRef = useRef<HTMLDivElement>(null);
  const revealRef = useRef<(callId: string, listId?: string) => void>(() => {});
  const onRevealPick = useCallback((callId: string, listId?: string) => revealRef.current(callId, listId), []);

  if (!board.unsectioned && board.sections.length === 0) {
    return <p className="muted tool-empty-board">This tool has no blocks yet. Press Edit to add some.</p>;
  }

  const visibleSectionIds = board.sections.map((s) => s.section.id);
  const activeTabId = resolveActiveTab(visibleSectionIds, savedTab);

  const toggleSection = (sectionId: string) => {
    const next = toggleCollapsedSection(collapsed, sectionId);
    setCollapsed(next);
    saveCollapsedSections(tool.id, next);
  };

  const selectTab = (sectionId: string) => {
    if (sectionId === activeTabId) return;
    setSavedTab(sectionId);
    saveActiveTab(tool.id, sectionId);
  };

  const onTabKeyDown = (e: React.KeyboardEvent) => {
    const cur = activeTabId ? visibleSectionIds.indexOf(activeTabId) : 0;
    const to = nextTabIndex(e.key, cur, visibleSectionIds.length);
    if (to === null) return;
    e.preventDefault();
    selectTab(visibleSectionIds[to]);
    requestAnimationFrame(() => tabStripRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus());
  };

  // "Go to the table" on a waiting block expands its section or switches to its tab before scrolling to it.
  const revealPick = (callId: string, listId?: string) => {
    const target = tool.blocks.find((b) => b.type === "table" && b.callId === callId && (listId === undefined || b.listId === listId));
    const secId = target?.sectionId;
    if (secId) {
      if (board.asTabs && activeTabId !== secId) {
        setSavedTab(secId);
        saveActiveTab(tool.id, secId);
      } else if (!board.asTabs && collapsed.includes(secId)) {
        const next = collapsed.filter((id) => id !== secId);
        setCollapsed(next);
        saveCollapsedSections(tool.id, next);
      }
      requestAnimationFrame(() => focusPickTable(callId, listId));
      return;
    }
    focusPickTable(callId, listId);
  };
  revealRef.current = revealPick;

  const renderRows = (rows: LayoutRow[], keyPrefix: string) =>
    rows.map((row) => (
      <div key={`${keyPrefix}-${row.row}`} className="tool-row" data-row={row.row}>
        {row.cells.map((cell) => (
          <div key={cell.block.id} className="tool-cell" data-span={cell.span} style={{ "--span": cell.span } as React.CSSProperties}>
            <BlockCard block={cell.block} tool={tool} state={state} findRequest={findRequest} actions={actions} onRevealPick={onRevealPick} />
          </div>
        ))}
      </div>
    ));

  const activeSection = board.asTabs ? board.sections.find((s) => s.section.id === activeTabId) ?? board.sections[0] : null;

  return (
    <div className="tool-board" data-stacked={board.stacked ? "true" : undefined}>
      {board.unsectioned && renderRows(board.unsectioned, "top")}
      {board.asTabs && activeSection ? (
        <div className="tool-tabs-wrap">
          <Tabs variant="underline" value={activeSection.section.id} onValueChange={selectTab} className="w-full gap-0">
            <TabsList className="tool-tabs" aria-label="Tool sections" ref={tabStripRef} onKeyDown={onTabKeyDown}>
              {board.sections.map((entry, idx) => (
                <TabsTrigger
                  key={entry.section.id}
                  value={entry.section.id}
                  id={tabDomId(panelId, entry.section.id)}
                  aria-controls={panelId}
                >
                  {sectionTitle(entry.section, idx)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div id={panelId} role="tabpanel" aria-labelledby={tabDomId(panelId, activeSection.section.id)} tabIndex={0} className="tool-tabpanel">
            {renderRows(activeSection.rows, activeSection.section.id)}
          </div>
        </div>
      ) : (
        board.sections.map((entry, idx) => {
          const isCollapsed = collapsed.includes(entry.section.id);
          const bodyId = `${panelId}-sec-${entry.section.id}`;
          const headingId = `${panelId}-head-${entry.section.id}`;
          const count = entry.rows.reduce((n, r) => n + r.cells.length, 0);
          return (
            <div key={entry.section.id} className={`tool-section${isCollapsed ? " is-collapsed" : ""}`} role="region" aria-labelledby={headingId} data-section-id={entry.section.id}>
              <h3 id={headingId} className="tool-section-heading">
                <Button type="button" variant="ghost" size="sm" className="tool-section-toggle h-auto w-full justify-start gap-1.5 rounded-sm px-1 py-0.5 font-semibold" aria-expanded={!isCollapsed} aria-controls={isCollapsed ? undefined : bodyId} onClick={() => toggleSection(entry.section.id)}>
                  <span className={`tool-section-chev${isCollapsed ? " collapsed" : ""}`} aria-hidden="true">
                    <ChevronDownIcon size={13} />
                  </span>
                  <span className="tool-section-title">{sectionTitle(entry.section, idx)}</span>
                  {isCollapsed && (
                    <span className="tool-section-count muted small">
                      {count} {count === 1 ? "block" : "blocks"}
                    </span>
                  )}
                </Button>
              </h3>
              {!isCollapsed && (
                <div id={bodyId} className="tool-section-body">
                  {renderRows(entry.rows, entry.section.id)}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

interface CardProps {
  block: ToolBlock;
  tool: Tool;
  state: SessionState;
  findRequest: RequestLookup;
  actions: BoardActions;
  edit?: BlockEditing;
  onRevealPick?: (callId: string, listId?: string) => void;
}

const NEEDS_CALL: ToolBlock["type"][] = ["fields", "table", "number", "status", "json", "text", "image", "chart"];

/**
 * One block. It renders again only when one of its props changes or the part of the session it reads does (`blockDeps`), so an
 * answer landing for one call does not redraw the blocks of the others.
 */
export const BlockCard = memo(
  BlockCardView,
  (p, n) =>
    p.block === n.block &&
    p.tool === n.tool &&
    p.findRequest === n.findRequest &&
    p.actions === n.actions &&
    p.edit === n.edit &&
    p.onRevealPick === n.onRevealPick &&
    (p.state === n.state || depsEqual(blockDeps(p.block, p.tool, p.state), blockDeps(n.block, n.tool, n.state))),
);

function BlockCardView({ block, tool, state, findRequest, actions, edit, onRevealPick }: CardProps) {
  const [raw, setRaw] = useState(false);
  const [tableUi, setTableUi] = useState<TableUiState>(initialTableState);
  const call = block.callId ? tool.calls.find((c) => c.id === block.callId) : undefined;
  const result = call ? state.results[call.id] : undefined;
  const view = call
    ? callView({ result, sending: state.sending.includes(call.id), lookingUp: state.running })
    : ({ kind: "idle" } as CallView);
  const def = call ? findRequest(call.requestId) : null;
  const line = requestLine(def);
  const title = block.title || call?.name || "";
  const heading = edit ? <BlockTitle block={block} title={title} edit={edit} /> : title && <h3 className="tool-block-title">{title}</h3>;

  if (block.type === "note") {
    return (
      <section className="tool-block tool-note" data-block="note">
        {heading}
        {block.text && <p className="tool-note-text">{block.text}</p>}
      </section>
    );
  }
  if (block.type === "input") {
    const input = tool.inputs.find((i) => i.name === block.inputName);
    return (
      <section className="tool-block tool-input-block" data-block="input">
        {heading}
        {input ? (
          <InputControl input={input} value={state.inputs[input.name] ?? ""} onChange={(v) => actions.onInput(input.name, v)} onEnter={actions.onRunKey} choices={inputChoices(input, state.results)} />
        ) : (
          <p className="muted small">This block's input was removed.</p>
        )}
      </section>
    );
  }
  if (block.type === "chart" && block.chart?.source.kind === "metric") {
    const metricTitle = block.title || "History";
    const otherOrigin = !edit && !!state.answersFrom && state.answersFrom.id !== (actions.environmentId ?? null);
    return (
      <section className="tool-block tool-data" data-block="chart" data-source="metric">
        <header className="tool-block-head">{edit ? heading : <h3 className="tool-block-title">{metricTitle}</h3>}</header>
        <div className="tool-block-body">
          {edit && <ChartEdit block={block} tool={tool} edit={edit} />}
          {otherOrigin && actions.environmentName && <p className="muted small">History on {actions.environmentName}</p>}
          <MetricChartBody block={block} tool={tool} state={state} title={metricTitle} environmentId={actions.environmentId ?? null} />
        </div>
      </section>
    );
  }
  if (block.type === "action") {
    return <ActionBody block={block} call={call} title={title} hasRequest={!!def} state={state} actions={actions} editing={!!edit} />;
  }

  const copyTable = (delimiter: "," | "\t") => {
    if (call) actions.onCopy(tableText({ ...tableView(block, call, result, undefined, state.results, { lazyDetails: true }), sortKeys: tableSortKeys(block, call, result, undefined, state.results) }, tableUi, delimiter));
  };
  const menu = (
    <OverflowMenu
      label={`${title || "Block"} actions`}
      items={[
        { label: raw ? "Hide raw response" : "Show raw response", onSelect: () => setRaw((r) => !r), disabled: !result },
        { label: "Copy", onSelect: () => actions.onCopy(rawResponseText(result)), disabled: !result },
        ...(block.type === "table"
          ? [
              { label: "Copy as CSV", onSelect: () => copyTable(","), disabled: !result, title: "Every row that matches the filter, in the order shown" },
              { label: "Copy as TSV", onSelect: () => copyTable("\t"), disabled: !result, title: "Every row that matches the filter, in the order shown" },
            ]
          : []),
        { label: "Open request", onSelect: () => call && actions.onOpenRequest(call.requestId), disabled: !def },
      ]}
    />
  );

  const head = headerStatus(view);
  const sent = line ? `${line.method} ${line.path}` : undefined;
  return (
    <section className={`tool-block tool-data state-${view.kind}`} data-block={block.type} data-state={view.kind} aria-busy={view.kind === "running" || view.kind === "waiting"}>
      <header className="tool-block-head">
        {edit ? heading : <h3 className="tool-block-title">{title}</h3>}
        <div className="tool-block-head-actions">
          {head && (
            <span className={`tool-block-status tone-${head.tone}${head.loud ? " loud" : ""}`} title={sent}>
              {head.text}
            </span>
          )}
          <ReusedLabel result={result} />
          {actions.onRefreshBlock && !edit && call && !state.viewing && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="icon-btn tool-block-refresh"
              aria-label={`Refresh ${title || "block"}`}
              title="Look this block up again"
              disabled={!result || state.running || state.refreshing || state.sending.includes(call.id)}
              onClick={() => actions.onRefreshBlock?.(call.id)}
            >
              <RetryIcon />
            </Button>
          )}
          {menu}
        </div>
      </header>
      {result?.pageRun?.stoppedReason && (
        <p className="small tone-warn tool-page-note" role="status">
          {result.pageRun.stoppedReason}
        </p>
      )}
      <div className={`tool-block-body${view.kind === "idle" || view.kind === "waiting" || view.kind === "running" || view.kind === "stopped" ? "" : " tool-block-reveal"}`}>
        {edit && block.type === "chart" && <ChartEdit block={block} tool={tool} edit={edit} />}
        <BlockBody block={block} tool={tool} call={call} result={result} view={view} state={state} actions={actions} hasRequest={!!def} findRequest={findRequest} tableUi={{ state: tableUi, set: setTableUi }} edit={edit} onRevealPick={onRevealPick} />
        {raw && result && (
          <div className="tool-raw">
            <BodyView body={rawResponseText(result)} />
          </div>
        )}
      </div>
    </section>
  );
}

/** Says in the header when this answer was not sent for this call, and for a kept one how long ago it was fetched. */
function ReusedLabel({ result }: { result: CallResult | undefined }) {
  const note = reuseNote(result);
  if (!note) return null;
  if (note.kind === "in-flight") {
    return (
      <span className="tool-block-status tone-faint" title="Sent once for this call and an identical call that ran at the same time">
        Shared
      </span>
    );
  }
  const title = "Not sent again: the answer kept by this call's Reuse answers time. Refresh sends it again.";
  if (note.fetchedAt === null) {
    return (
      <span className="tool-block-status tone-faint" title={title}>
        Reused
      </span>
    );
  }
  return <Ago className="tool-block-status tone-faint" at={note.fetchedAt} prefix="Reused · fetched " title={`${title} Fetched ${formatDateTime(note.fetchedAt)}.`} />;
}

/** Where the arrow keys, Home and End move in a list of `count` rows, or null when the key does nothing. */
export function nextRowIndex(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowDown":
    case "ArrowRight":
      return Math.min(count - 1, current + 1);
    case "ArrowUp":
    case "ArrowLeft":
      return Math.max(0, current - 1);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/** The pick (of a pick-a-row call, or of one list) this call is waiting on, directly or through other calls, when a pick is open. */
export function pickWaitingFor(tool: Tool, call: ToolCall, state: SessionState, findRequest?: RequestLookup): PendingPick | null {
  if (state.pending.length === 0) return null;
  const byId = new Map(tool.calls.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const walk = (c: ToolCall): PendingPick | null => {
    const def = findRequest?.(c.requestId);
    for (const n of callNeeds(c, def ? requestPlaceholders(def) : null, byId, tool.inputs)) {
      const hit = state.pending.find((p) => p.callId === n.callId && (p.listId === undefined || n.lists.includes(p.listId)));
      if (hit) return hit;
      if (seen.has(n.callId)) continue;
      seen.add(n.callId);
      const next = byId.get(n.callId);
      const found = next ? walk(next) : null;
      if (found) return found;
    }
    return null;
  };
  return walk(call);
}

/** The pick-a-row call this call is waiting on (directly or through other calls), when a pick is open. */
export function pickBlocking(tool: Tool, call: ToolCall, state: SessionState, findRequest?: RequestLookup): string | null {
  return pickWaitingFor(tool, call, state, findRequest)?.callId ?? null;
}

/** An open list pick that one of this block's fields reads with the "ask" rule. */
function fieldWaitsForPick(block: ToolBlock, call: ToolCall, state: SessionState): PendingPick | null {
  if (state.pending.length === 0) return null;
  return (
    state.pending.find(
      (p) =>
        p.callId === call.id &&
        p.listId !== undefined &&
        block.fields.some((f) => {
          const ref = f.list;
          if (!ref || ref.listId !== p.listId) return false;
          const rule = ref.item ?? findList(call, p.listId!)?.choose;
          return rule?.kind === "ask";
        }),
    ) ?? null
  );
}

function PickWait({ name, callId, listId, onRevealPick }: { name: string; callId: string; listId?: string; onRevealPick?: (callId: string, listId?: string) => void }) {
  return (
    <p className="small tool-waiting-pick" role="status">
      Waiting for a row in {name}.{" "}
      <Button type="button" variant="link" size="xs" className="link-btn" onClick={() => (onRevealPick ? onRevealPick(callId, listId) : focusPickTable(callId, listId))}>
        Go to the table
      </Button>
    </p>
  );
}

/** What a waiting pick is called: the list's name, or for a pick-a-row call its table's title (else the call's name). */
function pickName(tool: Tool, pick: PendingPick): string {
  const call = tool.calls.find((c) => c.id === pick.callId);
  if (pick.listId !== undefined) return (call && findList(call, pick.listId)?.name) || "the list";
  const table = tool.blocks.find((b) => b.type === "table" && b.callId === pick.callId);
  return table?.title || call?.name || "the list";
}

function focusPickTable(callId: string, listId?: string) {
  const list = listId === undefined ? "" : `[data-pick-list="${CSS.escape(listId)}"]`;
  const el = document.querySelector<HTMLElement>(`[data-pick-call="${CSS.escape(callId)}"]${list}`);
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
}

interface ActionProps {
  block: ToolBlock;
  call: ToolCall | undefined;
  title: string;
  hasRequest: boolean;
  state: SessionState;
  actions: BoardActions;
  editing?: boolean;
}

/** An Action button: runs a write request with the values on screen, and shows what came back. Never part of Look up, and inert while editing. */
function ActionBody({ block, call, title, hasRequest, state, actions, editing = false }: ActionProps) {
  const [pressedEditing, setPressedEditing] = useState(false);
  const label = title || call?.name || "Action";
  const result = call ? state.writes[call.id] : undefined;
  const writing = !editing && !!call && state.writing.includes(call.id);
  const usable = !!call && call.write && hasRequest;
  const why = editing
    ? "Actions do not run while editing."
    : !call
      ? "No request chosen for this button."
      : !call.write
        ? "This is a lookup call, so it runs with Look up."
        : !hasRequest
          ? "The request is missing."
          : actions.blocked
            ? actions.blocked
            : state.running
              ? "Wait for the lookup to finish."
              : "";
  const origin = call && state.writingOn?.[call.id];
  const sendingLabel = !origin ? "Sending…" : origin.id === null
    ? "Sending without an environment…"
    : `Sending on ${origin.name || "(unnamed)"}…`;
  const guarded = !editing && !writing && !!actions.guard;
  const view = !editing && result ? callView({ result, sending: false, lookingUp: false }) : null;
  return (
    <section className="tool-block tool-action" data-block="action" data-state={writing ? "running" : (view?.kind ?? "idle")} aria-busy={writing}>
      <div className="tool-action-row">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className={`secondary tool-action-btn ${guarded ? "guarded" : ""}`}
          disabled={!editing && (!usable || !!actions.blocked || state.running || writing)}
          aria-disabled={editing ? true : undefined}
          style={guarded ? ({ "--guard": actions.guard?.cssColor } as React.CSSProperties) : undefined}
          title={why || (guarded ? actions.guard?.production ? `Asks first: ${actions.guard.name} is marked as production` : "Asks first" : block.text ? "Asks first" : "Sends this write request")}
          onClick={(e) => {
            if (editing) {
              e.stopPropagation();
              setPressedEditing(true);
              return;
            }
            if (call) actions.onRunAction(call.id);
          }}
        >
          {writing ? sendingLabel : label}
        </Button>
        {guarded && <span className="tool-action-env small">on {actions.guard?.name}</span>}
        {why && (
          <span className="muted small" role={editing && pressedEditing ? "status" : undefined}>
            {why}
          </span>
        )}
      </div>
      {!editing && result && view && <ActionResult result={result} view={view} />}
    </section>
  );
}

function ActionResult({ result, view }: { result: CallResult; view: CallView }) {
  if (view.kind === "skipped") {
    const notConfirmed = result.reason === "not-confirmed";
    return (
      <p className={`small ${notConfirmed ? "muted" : "tone-warn"}`} role="status">
        {notConfirmed ? "Not confirmed" : view.message}
        {notConfirmed && " — nothing was sent."}
      </p>
    );
  }
  if (view.kind === "network-error") {
    return (
      <p className="tone-bad small" role="alert">
        {view.message}
      </p>
    );
  }
  if (view.kind === "stopped") return <p className="muted small">Stopped.</p>;
  const body = rawResponseText(result);
  const bad = view.kind === "http-error";
  return (
    <div className="tool-action-result rr-action-reveal" role="status">
      <p className={`small ${bad ? "tone-bad" : "tone-ok"}`}>
        <strong>{statusLabel(view)}</strong>
        {result.response?.statusText ? ` ${result.response.statusText}` : ""}
      </p>
      {view.kind === "http-error" && view.graphqlErrors && <GraphqlErrorList messages={view.graphqlErrors} />}
      {body && <pre className="code-view tool-error-body">{body}</pre>}
    </div>
  );
}

/** The error messages of a GraphQL response that came back with a 200. */
function GraphqlErrorList({ messages }: { messages: string[] }) {
  return (
    <ul className="graphql-errors-list small">
      {messages.map((m, i) => (
        <li key={i}>{m}</li>
      ))}
    </ul>
  );
}

interface BodyProps {
  block: ToolBlock;
  tool: Tool;
  call: ToolCall | undefined;
  result: CallResult | undefined;
  view: CallView;
  state: SessionState;
  actions: BoardActions;
  hasRequest: boolean;
  findRequest: RequestLookup;
  tableUi: TableUi;
  edit?: BlockEditing;
  onRevealPick?: (callId: string, listId?: string) => void;
}

interface TableUi {
  state: TableUiState;
  set: (s: TableUiState) => void;
}

function BlockBody({ block, tool, call, result, view, state, actions, hasRequest, findRequest, tableUi, edit, onRevealPick }: BodyProps) {
  if (!call) return <p className="muted small">{NEEDS_CALL.includes(block.type) ? `No request chosen for this block. ${edit ? "Select it and press More to choose one." : "Press Edit to choose one."}` : ""}</p>;
  switch (view.kind) {
    case "idle":
      return (
        <p className="tool-idle" aria-label="Not looked up yet">
          —
        </p>
      );
    case "waiting":
    case "running": {
      const blocking = view.kind === "waiting" ? pickWaitingFor(tool, call, state, findRequest) : null;
      if (blocking) return <PickWait name={pickName(tool, blocking)} callId={blocking.callId} listId={blocking.listId} onRevealPick={onRevealPick} />;
      return (
        <div className="tool-skeleton" role="status" aria-label={view.kind === "running" ? "Loading" : "Waiting for another call"}>
          <span />
          <span />
          <span />
        </div>
      );
    }
    case "stopped":
      return <p className="muted small">Stopped.</p>;
    case "skipped":
      return (
        <div className="tool-problem">
          <p className={`small tool-problem-text ${view.missingRequest ? "tone-bad" : "tone-warn"}`}>{view.message}</p>
          {view.missingRequest && actions.onChooseRequest && (
            <div className="tool-problem-actions">
              <Button type="button" variant="secondary" size="xs" className="secondary" onClick={() => actions.onChooseRequest?.(block.id)}>
                Choose another request
              </Button>
            </div>
          )}
        </div>
      );
    case "network-error":
      return (
        <div className="tool-problem">
          <p className="tone-bad tool-problem-text">{view.message}</p>
          <div className="tool-problem-actions">{canRetry(view) && <RetryButton call={call} actions={actions} disabled={state.running} />}</div>
        </div>
      );
    case "http-error": {
      if (view.partialData && view.graphqlErrors) {
        return (
          <div className="tool-partial">
            <div className="tool-problem">
              <p className="tone-bad tool-problem-text">
                <strong>GraphQL errors</strong>
              </p>
              <GraphqlErrorList messages={view.graphqlErrors} />
              <div className="tool-problem-actions">
                <RetryButton call={call} actions={actions} disabled={state.running} />
              </div>
            </div>
            <OkBody block={block} tool={tool} call={call} result={result} state={state} actions={actions} tableUi={tableUi} edit={edit} onRevealPick={onRevealPick} />
          </div>
        );
      }
      const body = rawResponseText(result);
      return (
        <div className="tool-problem">
          <p className="tone-bad tool-problem-text">
            <strong>{view.graphqlErrors ? "GraphQL errors" : view.status}</strong>
            {!view.graphqlErrors && result?.response?.statusText ? ` ${result.response.statusText}` : ""}
          </p>
          {view.graphqlErrors && <GraphqlErrorList messages={view.graphqlErrors} />}
          {body && <pre className="code-view tool-error-body">{body}</pre>}
          <div className="tool-problem-actions">
            <RetryButton call={call} actions={actions} disabled={state.running} />
            {hasRequest && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="ghost-open-req block max-w-full overflow-hidden text-ellipsis whitespace-nowrap"
                title="Open request"
                onClick={() => actions.onOpenRequest(call.requestId)}
              >
                Open request
              </Button>
            )}
          </div>
        </div>
      );
    }
    case "ok":
      return <OkBody block={block} tool={tool} call={call} result={result} state={state} actions={actions} tableUi={tableUi} edit={edit} onRevealPick={onRevealPick} />;
    case "each":
      return result ? <EachBody tool={tool} call={call} result={result} actions={actions} state={state} /> : null;
  }
}

function RetryButton({ call, actions, disabled }: { call: ToolCall; actions: BoardActions; disabled: boolean }) {
  const alone = actions.retryAlone?.(call.id) ?? false;
  return (
    <Button
      type="button"
      variant="secondary"
      size="xs"
      className="secondary tool-retry"
      onClick={() => actions.onRetry(call.id)}
      disabled={disabled}
      title={alone ? "Sends this call again" : "Runs the whole lookup again, so anything that depends on this call is refreshed too"}
    >
      {alone ? "Retry" : "Run lookup again"}
    </Button>
  );
}

function EmptyNote({ reason }: { reason: EmptyReason }) {
  return (
    <span className="tool-empty" data-empty={reason.kind}>
      {emptyMessage(reason)}
    </span>
  );
}

/**
 * A value that stands out: a pill in the tone its rules gave it, or a link. Only the address the view checked
 * (http or https) is ever put in `href`, and it opens outside the app's window.
 */
function MarkedValue({ text, mark }: { text: string; mark?: CellMark | null }) {
  if (!mark) return <>{text}</>;
  const cls = [mark.tone ? `tool-badge tool-rule rule-${mark.tone}` : "", mark.href !== undefined ? "tool-link" : ""].filter(Boolean).join(" ");
  if (mark.href === undefined) return <span className={cls}>{text}</span>;
  return (
    <a
      className={cls}
      href={mark.href}
      target="_blank"
      rel="noopener noreferrer"
      // A link in a row of a pick table opens; it does not also pick the row.
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {text}
    </a>
  );
}

function FieldTableView({ table }: { table: FieldTable }) {
  const [count, setCount] = useState(table.max);
  const { ids, left } = windowRows(table.rows.map((_, i) => i), count);
  const shown = ids.map((i) => table.rows[i]);
  return (
    <div className="tool-field-rows">
      <Table>
        <TableHeader>
          <TableRow>
            {table.columns.map((c, i) => (
              <TableHead key={i}>{c}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <UiTableBody>
          {shown.map((r, ri) => (
            <TableRow key={ri}>
              {r.map((c, ci) => (
                <TableCell key={ci}>{c}</TableCell>
              ))}
            </TableRow>
          ))}
        </UiTableBody>
      </Table>
      {left > 0 && (
        <Button type="button" variant="link" size="xs" className="link-btn small tool-show-more" onClick={() => setCount(showMore(count))}>
          {moreLabel(left)}
        </Button>
      )}
    </div>
  );
}

function OkBody({ block, tool, call, result, state, actions, tableUi, edit, onRevealPick }: { block: ToolBlock; tool: Tool; call: ToolCall; result: CallResult | undefined; state: SessionState; actions: BoardActions; tableUi: TableUi; edit?: BlockEditing; onRevealPick?: (callId: string, listId?: string) => void }) {
  // A value that reads an item you have not picked yet says so, instead of showing a dash.
  const waiting = block.type !== "table" ? fieldWaitsForPick(block, call, state) : null;
  if (waiting) return <PickWait name={pickName(tool, waiting)} callId={waiting.callId} listId={waiting.listId} onRevealPick={onRevealPick} />;
  switch (block.type) {
    case "fields": {
      const rows = fieldRows(block, call, result);
      if (rows.length === 0) return <p className="muted small">No fields picked.</p>;
      return (
        <dl className="tool-fields">
          {rows.map((r, i) => (
            <div key={i} className={r.table ? "tool-field tool-field-table" : "tool-field"}>
              <dt>
                {r.label}
                {edit && <FieldEdit block={block} index={i} kind="field" edit={edit} />}
              </dt>
              <dd>{r.table ? <FieldTableView table={r.table} /> : r.empty ? <EmptyNote reason={r.empty} /> : <MarkedValue text={r.value} mark={r.mark} />}</dd>
            </div>
          ))}
        </dl>
      );
    }
    case "number":
      return <NumberBody block={block} tool={tool} call={call} result={result} state={state} edit={edit} />;
    case "status": {
      const s = statusBadgeView(block, call, result);
      return (
        <p className="tool-status-line">
          {s.empty ? <EmptyNote reason={s.empty} /> : <span className={`tool-badge badge-${s.colour}`}>{s.text}</span>}
          {edit && block.fields[0] && <FieldEdit block={block} index={0} kind="field" edit={edit} />}
        </p>
      );
    }
    case "json": {
      const text = jsonText(block, call, result);
      return (
        <details className="tool-json" open>
          <summary>{block.fields[0]?.path ? block.fields[0].path : "Response"}</summary>
          <pre className="code-view">{text ? <RainbowText text={text} /> : "(nothing at that path)"}</pre>
        </details>
      );
    }
    case "text":
      return <TextBody block={block} result={result} />;
    case "image": {
      const img = responseImage(result);
      return img.ok ? <img className="tool-image" src={String(img.value)} alt={block.title || call.name} /> : <p><EmptyNote reason={img.reason} /></p>;
    }
    case "table":
      return <TableBody block={block} tool={tool} call={call} result={result} state={state} actions={actions} ui={tableUi} edit={edit} />;
    case "chart":
      return <ChartBody block={block} tool={tool} call={call} result={result} results={state.results} inputs={state.inputs} title={block.title || call.name} />;
    default:
      return null;
  }
}

/** A Number block. With Keep history on its field it also shows the change since the reading before this one, and a tiny line of the last readings (not while editing). */
function NumberBody({ block, tool, call, result, state, edit }: { block: ToolBlock; tool: Tool; call: ToolCall; result: CallResult | undefined; state: SessionState; edit?: BlockEditing }) {
  const n = numberView(block, call, result);
  const field = block.fields[0];
  // The reading this value will have (or has) in the history: of the inputs it was looked up with. What it is compared with is the history
  // before the run its answer is from, so a saved lookup being viewed is compared with what came before it, and an answer kept through a failed refresh with what came before that.
  const stamp = state.stamps[call.id];
  const sample = !edit && field?.track === true && stamp ? blockSamples(block, call, result, inputScope(tool, stamp.inputs), answerHistoryEnvironment(state))[0] : undefined;
  const before = useMetricSeries(tool.id, sample?.metricKey ?? null, stamp?.at ?? null);
  const trend = sample ? trendOf(before, sample.value) : null;
  return (
    <>
      <p className="tool-number">
        {n.empty ? <EmptyNote reason={n.empty} /> : <span className={n.tone ? `tool-number-value rule-${n.tone}` : "tool-number-value"}>{n.value}</span>}
        {n.unit && !n.empty && <span className="tool-number-unit">{n.unit}</span>}
        {edit && field && <FieldEdit block={block} index={0} kind="field" edit={edit} />}
      </p>
      {trend && field && <NumberTrend trend={trend} format={field.format} now={Date.now()} />}
    </>
  );
}

/** A Text block. A pattern is searched in a worker, so the block says so until the search answers. */
function TextBody({ block, result }: { block: ToolBlock; result: CallResult | undefined }) {
  const t = useResponseText(result, block.pattern);
  if (t === null) return <p className="muted small" role="status">Searching the response…</p>;
  return t.ok ? <pre className="code-view tool-text">{String(t.value)}</pre> : <p><EmptyNote reason={t.reason} /></p>;
}

/** `useMemo` over a list of dependencies whose length can change (one per column). */
function useMemoList<T>(compute: () => T, deps: readonly unknown[]): T {
  const memo = useRef<{ deps: readonly unknown[]; value: T } | null>(null);
  if (!memo.current || !depsEqual(memo.current.deps, deps)) memo.current = { deps, value: compute() };
  return memo.current.value;
}

function TableBody({ block, tool, call, result, state, actions, ui, edit }: { block: ToolBlock; tool: Tool; call: ToolCall; result: CallResult | undefined; state: SessionState; actions: BoardActions; ui: TableUi; edit?: BlockEditing }) {
  const { state: tableState, set: setTableState } = ui;
  // A filter keystroke, a sort, Show more or opening a row does not read the rows again; a new answer (or per-item answer) does.
  const viewDeps = [block, call, result, ...block.fields.map((f) => (f.callId === undefined ? undefined : state.results[f.callId]))];
  const t = useMemoList(() => tableView(block, call, result, undefined, state.results, { lazyDetails: true }), viewDeps);
  const sorting = tableState.sort !== undefined;
  const sortKeys = useMemoList(() => (sorting ? tableSortKeys(block, call, result, undefined, state.results) : []), [...viewDeps, sorting]);
  // A table on a list the lookup asks about is its radio group; a pick-a-row call's table is one as before.
  const listId = block.listId !== undefined && listsToAsk(tool, call).includes(block.listId) ? block.listId : undefined;
  const isPick = !!call.pickRow || listId !== undefined;
  const picking = pendingRows(state, call.id, listId) !== null;
  const canChange = !picking && !state.running && !!actions.onChangeRow && (listId !== undefined || t.pickedIndex !== null);
  const selectable = isPick && (picking || canChange);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);
  const [focusAt, setFocusAt] = useState<number | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (ri: number, to?: boolean) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (to ?? !next.has(ri)) next.add(ri);
      else next.delete(ri);
      return next;
    });
  const expandable = block.expandable === true && t.lazyDetails !== undefined;
  const filterable = hasFilter(t.rows.length);
  const q = filterable ? tableState.query.trim() : "";
  const order = orderRows(t.rows, sortKeys, tableState);
  const { ids: visible, left } = windowRows(order, tableState.shown, t.pickedIndex);
  if (block.fields.length === 0) return <p className="muted small">No columns picked.</p>;
  if (t.rows.length === 0) return <p className="muted small">{t.empty ? emptyMessage(t.empty) : (t.note ?? "No rows.")}</p>;
  const choose = (ri: number) => {
    if (picking) actions.onPick(call.id, ri, listId);
    else if (canChange && ri !== t.pickedIndex) actions.onChangeRow?.(call.id, ri, listId);
  };
  const wanted = focusAt ?? t.pickedIndex ?? 0;
  const tabStop = visible.includes(wanted) ? wanted : (visible[0] ?? 0);
  const onKeyDown = (e: React.KeyboardEvent, ri: number) => {
    // Keys pressed on the row's own button belong to the button.
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      choose(ri);
      return;
    }
    const to = nextRowIndex(e.key, visible.indexOf(ri), visible.length);
    if (to === null) return;
    e.preventDefault();
    setFocusAt(visible[to]);
    rowRefs.current[visible[to]]?.focus();
  };
  const label = block.title || call.name;
  const columnFields = visibleFieldIndexes(block);
  return (
    <div className="tool-table-wrap" data-pick-call={isPick ? call.id : undefined} data-pick-list={listId}>
      {picking && <p className="small tool-pick-note">Pick a row. The calls that need it are waiting.</p>}
      {filterable && (
        <div className="tool-table-filter">
          <Input className="search h-7 max-w-xs text-xs" type="search" placeholder="Filter rows" aria-label={`Filter ${label} rows`} value={tableState.query} onChange={(e) => setTableState(setQuery(tableState, e.target.value))} />
          {q !== "" && (
            <span className="muted small" role="status">
              {order.length} of {t.rows.length}
            </span>
          )}
        </div>
      )}
      <div className="tool-table-scroll">
        <Table className={`tool-table${selectable ? " selectable" : ""}`} role={isPick ? "radiogroup" : undefined} aria-label={isPick ? `${label}: choose a row` : undefined}>
          <TableHeader>
            <TableRow role={isPick ? "presentation" : undefined}>
              {t.columns.map((c, i) => (
                <TableHead key={i} scope="col" aria-sort={ariaSort(tableState, i)}>
                  <Button type="button" variant="ghost" size="xs" className="tool-th-sort h-auto px-0 py-0 text-[11px] font-medium hover:bg-transparent" onClick={() => setTableState(cycleSort(tableState, i))}>
                    {c}
                    <span className="tool-sort-mark" aria-hidden="true">
                      {tableState.sort?.column === i ? (tableState.sort.dir === "asc" ? <ChevronUpIcon size={10} /> : <ChevronDownIcon size={10} />) : null}
                    </span>
                  </Button>
                  {edit && <FieldEdit block={block} index={columnFields[i]} kind="column" edit={edit} />}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <UiTableBody>
            {visible.map((ri) => {
              const hasDetail = expandable && t.lazyDetails!.has(ri);
              const isOpen = hasDetail && open.has(ri);
              const detail = isOpen ? t.lazyDetails!.get(ri) : undefined;
              return (
                <Fragment key={ri}>
                  <TableRow
                    ref={(el) => {
                      rowRefs.current[ri] = el;
                    }}
                    className={t.pickedIndex === ri ? "picked" : undefined}
                    role={isPick ? "radio" : undefined}
                    aria-checked={isPick ? t.pickedIndex === ri : undefined}
                    aria-disabled={isPick && !selectable ? true : undefined}
                    tabIndex={selectable ? (ri === tabStop ? 0 : -1) : undefined}
                    onClick={selectable ? () => choose(ri) : undefined}
                    onFocus={selectable ? () => setFocusAt(ri) : undefined}
                    onKeyDown={selectable ? (e) => onKeyDown(e, ri) : undefined}
                  >
                    {t.rows[ri].map((cell, ci) => (
                      <TableCell key={ci} className={t.cellStatus?.[ri]?.[ci] ? `tool-item-cell item-${t.cellStatus[ri][ci]!.kind}` : undefined}>
                        {ci === 0 && expandable ? (
                          <span className="tool-row-first">
                            {hasDetail ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                className="tool-row-toggle size-5"
                                aria-expanded={isOpen}
                                aria-label={`${isOpen ? "Hide" : "Show"} details of ${cell}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggle(ri);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    toggle(ri, e.key === "ArrowRight");
                                  } else if (e.key === "Enter" || e.key === " ") e.stopPropagation();
                                }}
                              >
                                <span aria-hidden="true">{isOpen ? <ChevronDownIcon size={10} /> : <ChevronRightIcon size={10} />}</span>
                              </Button>
                            ) : (
                              <span className="tool-row-toggle-gap" aria-hidden="true" />
                            )}
                            {cellContent(cell, t.cellStatus?.[ri]?.[ci] ?? null, t.marks?.[ri]?.[ci] ?? null, actions, state.running)}
                          </span>
                        ) : (
                          cellContent(cell, t.cellStatus?.[ri]?.[ci] ?? null, t.marks?.[ri]?.[ci] ?? null, actions, state.running)
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                  {isOpen && detail && (
                    <TableRow className="tool-row-detail" role={isPick ? "presentation" : undefined}>
                      <TableCell colSpan={Math.max(1, t.columns.length)} role={isPick ? "presentation" : undefined}>
                        <RowDetails detail={detail} />
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </UiTableBody>
        </Table>
      </div>
      {left > 0 && (
        <Button type="button" variant="secondary" size="xs" className="secondary tool-show-more" onClick={() => setTableState({ ...tableState, shown: showMore(tableState.shown) })}>
          {moreLabel(left)}
        </Button>
      )}
      {order.length === 0 && <p className="muted small">No rows match "{q}".</p>}
      {t.notes?.map((n) => (
        <p key={n} className="small muted tool-each-note">
          {n}
        </p>
      ))}
      {picking && (
        <Button type="button" variant="secondary" size="xs" className="secondary tool-pick-none" onClick={() => actions.onPick(call.id, null, listId)}>
          Use none
        </Button>
      )}
    </div>
  );
}

/** A cell of a column from a per-item call: its value, or what the item is doing, with Retry when it failed. */
function cellContent(cell: string, status: CellStatus | null, mark: CellMark | null, actions: BoardActions, lookupRunning: boolean) {
  if (!status) return <MarkedValue text={cell} mark={mark} />;
  if (status.kind !== "failed") return cell;
  return (
    <span className="tool-item-failed">
      <span className="tone-bad">{cell}</span>
      {actions.onRetryItem && (
        <Button
          type="button"
          variant="link"
          size="xs"
          className="link-btn small"
          disabled={lookupRunning}
          title="Sends this item's request again"
          onClick={(e) => {
            e.stopPropagation();
            actions.onRetryItem?.(status.callId, status.index);
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          Retry
        </Button>
      )}
    </span>
  );
}

/** What a call that runs once per item shows in its own block: one line per item, with its answer and a Retry for the ones that failed. */
function EachBody({ tool, call, result, actions, state }: { tool: Tool; call: ToolCall; result: CallResult; actions: BoardActions; state: SessionState }) {
  const items = result.each ?? [];
  const note = eachCapNote(perItemListName(tool, call), result);
  return (
    <div className="tool-each">
      <Table className="tool-table">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Item</TableHead>
            <TableHead scope="col">Result</TableHead>
            <TableHead scope="col" />
          </TableRow>
        </TableHeader>
        <UiTableBody>
          {items.map((e) => (
            <TableRow key={e.index}>
              <TableCell>{eachLabel(e)}</TableCell>
              <TableCell className={eachFailed(e) ? "tone-bad" : e.state === "done" ? undefined : "muted"}>{eachStatusText(e)}</TableCell>
              <TableCell>
                {eachFailed(e) && actions.onRetryItem && (
                  <Button type="button" variant="link" size="xs" className="link-btn small" disabled={state.running} onClick={() => actions.onRetryItem?.(call.id, e.index)}>
                    Retry
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </UiTableBody>
      </Table>
      {note && <p className="small muted tool-each-note">{note}</p>}
    </div>
  );
}

/** The inside of an opened table row: the item's other fields, then each list inside it. */
function RowDetails({ detail }: { detail: RowDetail }) {
  return (
    <div className="tool-row-detail-body">
      {detail.pairs.length > 0 && (
        <dl className="tool-row-pairs">
          {detail.pairs.map((p, i) => (
            <Fragment key={i}>
              <dt>{p.label}</dt>
              <dd>{p.value}</dd>
            </Fragment>
          ))}
        </dl>
      )}
      {detail.tables.map((t, i) => (
        <div key={i} className="tool-row-inner">
          <p className="small muted">{t.name}</p>
          <Table className="tool-table">
            <TableHeader>
              <TableRow>
                {t.columns.map((c, ci) => (
                  <TableHead key={ci} scope="col">
                    {c}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <UiTableBody>
              {t.rows.map((r, ri) => (
                <TableRow key={ri}>
                  {r.map((c, ci) => (
                    <TableCell key={ci}>{c}</TableCell>
                  ))}
                </TableRow>
              ))}
            </UiTableBody>
          </Table>
          {t.more > 0 && <p className="small muted">and {t.more} more</p>}
        </div>
      ))}
    </div>
  );
}
