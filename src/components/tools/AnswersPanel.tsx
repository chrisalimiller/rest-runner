import { useDeferredValue, useMemo, useRef, useState } from "react";
import type { RequestLookup } from "../../lib/flows/flows";
import { maskSecrets, nameMasker, storedSecrets } from "../../lib/secrets";
import { listPickableRequests, type PickableRequest } from "../../lib/testing/requestSources";
import { addCall, callGroups, removeCall } from "../../lib/tools/builder";
import {
  classifyAnswer,
  DEFAULT_VISIBLE_CHILDREN,
  FILTER_MATCH_LIMIT,
  missingFieldRefs,
  moveCall,
  replaceCallRequest,
  SECRET_NAME_REASON,
  usedPathsByCall,
  visibleAnswerRows,
  type AnswerPick,
  type AnswerRow,
  type MissingFieldRef,
} from "../../lib/tools/liveEdit";
import { suggestionsForCall } from "../../lib/tools/suggest";
import type { SessionState } from "../../lib/tools/session";
import type { Tool, ToolCall } from "../../lib/tools/types";
import { inputsSummary, requestLine } from "../../lib/tools/view";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ValuePicker } from "../picker/ValuePicker";
import { ChevronDownIcon, ChevronRightIcon, GripIcon, SearchIcon, TrashIcon } from "../shell/Icons";
import { OverflowMenu, type MenuItem } from "../shell/OverflowMenu";
import { AddRequestFlyout, REQUEST_DRAG_TYPE } from "./AddRequestFlyout";

/** DataTransfer type carried when dragging a field, object or list from the Answers panel onto the page. */
export const ANSWER_FIELD_DRAG_TYPE = "application/x-rest-runner-answer-field";

interface Props {
  tool: Tool;
  findRequest: RequestLookup;
  state: SessionState;
  onChange: (tool: Tool) => void;
  onAddField: (pick: AnswerPick) => void;
  onAddNonJson: (callId: string, kind: "text" | "image" | "json") => void;
  onAddAction: (callId: string) => void;
  onRemoveMissingField: (ref: MissingFieldRef) => void;
  onCallSettings: (callId: string) => void;
  onEditInputs: () => void;
  onOpenRequest: (requestId: string) => void;
  onRetry: (callId: string) => void;
  retryAlone: (callId: string) => boolean;
}

/**
 * The left column while editing a tool: "Answers you can add".
 * Lists each call as a heading (method, name, status, reorder/settings/remove) with its live or saved
 * answer fields underneath, ready to click, press Enter, or drag onto the page.
 */
export function AnswersPanel({
  tool,
  findRequest,
  state,
  onChange,
  onAddField,
  onAddNonJson,
  onAddAction,
  onRemoveMissingField,
  onCallSettings,
  onEditInputs,
  onOpenRequest,
  onRetry,
  retryAlone,
}: Props) {
  const [filter, setFilter] = useState("");
  const deferredFilter = useDeferredValue(filter);
  const [picking, setPicking] = useState<{ mode: "add" } | { mode: "replace"; callId: string } | null>(null);
  const [over, setOver] = useState(false);
  const addBtn = useRef<HTMLButtonElement>(null);

  const secrets = useMemo(() => storedSecrets(), [state.results, state.startedAt]);
  const mask = useMemo(() => (text: string) => maskSecrets(text, secrets), [secrets]);
  const maskName = useMemo(() => nameMasker(secrets), [secrets]);
  const usedByCall = useMemo(() => usedPathsByCall(tool), [tool]);
  const missingByCall = useMemo(() => {
    const map = new Map<string, MissingFieldRef[]>();
    for (const ref of missingFieldRefs(tool, state.results)) {
      const list = map.get(ref.callId) ?? [];
      list.push(ref);
      map.set(ref.callId, list);
    }
    return map;
  }, [tool, state.results]);
  const groups = useMemo(() => callGroups(tool, findRequest), [tool, findRequest]);
  const requestCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of tool.calls) counts.set(c.requestId, (counts.get(c.requestId) ?? 0) + 1);
    return counts;
  }, [tool.calls]);

  const hasResults = Object.keys(state.results).length > 0;
  const shownInputs = state.viewing?.inputs ?? Object.values(state.stamps)[0]?.inputs ?? state.inputs;
  const nonEmptyValues = Object.values(shownInputs).map((v) => v.trim()).filter(Boolean);
  const rawSummary = nonEmptyValues.length === 1 ? nonEmptyValues[0] : inputsSummary(shownInputs);
  const lookupLabel = rawSummary ? mask(rawSummary) : "";
  const subtitle = hasResults
    ? lookupLabel
      ? `From the lookup of ${lookupLabel}. Drag one onto the page.`
      : "From the latest lookup. Drag one onto the page."
    : tool.inputs.length > 0
      ? "No values yet. Enter an input and press Look up to see real answers."
      : "No values yet. Press Look up to see real answers.";

  const addRequest = (r: PickableRequest) => {
    if (picking?.mode === "replace") {
      onChange(replaceCallRequest(tool, picking.callId, { id: r.id, name: r.request.name || r.path[r.path.length - 1], method: r.request.method }));
      setPicking(null);
      return;
    }
    const { tool: next } = addCall(tool, { id: r.id, name: r.request.name || r.path[r.path.length - 1], method: r.request.method });
    onChange(next);
  };

  const acceptsRequest = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes(REQUEST_DRAG_TYPE);

  return (
    <aside
      className={`answers-panel ${over ? "drop-over" : ""}`}
      aria-label="Answers you can add"
      onDragOver={(e) => {
        if (!acceptsRequest(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        setOver(false);
        if (!acceptsRequest(e)) return;
        e.preventDefault();
        const id = e.dataTransfer.getData(REQUEST_DRAG_TYPE);
        const r = listPickableRequests().find((x) => x.id === id);
        if (r) {
          const { tool: next } = addCall(tool, { id: r.id, name: r.request.name || r.path[r.path.length - 1], method: r.request.method });
          onChange(next);
        }
      }}
    >
      <div className="answers-head">
        <h3>Answers you can add</h3>
        <p className="muted small answers-sub">{subtitle}</p>
        {hasResults && (
          <div className="answers-filter">
            <SearchIcon size={13} />
            <Input
              type="search"
              className="h-7 border border-[#30363d] bg-[#010409] pr-2 text-xs shadow-none focus-visible:border-[#2f81f7] focus-visible:ring-0"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter fields"
              aria-label="Filter answer fields"
              spellCheck={false}
            />
          </div>
        )}
      </div>

      <div className="answers-scroll">
        {!groups.ok && (
          <Alert variant="destructive" className="build-cycle py-2 text-xs">
            <p className="tone-bad col-span-2">
              {groups.message} Change where a value comes from, or this tool cannot be saved.
            </p>
          </Alert>
        )}

        {tool.calls.length === 0 && (
          <p className="muted small answers-empty">
            No requests yet. Add a saved request below to start building this tool.
          </p>
        )}

        {tool.calls.map((call, index) => (
          <CallAnswersSection
            key={call.id}
            tool={tool}
            call={call}
            index={index}
            total={tool.calls.length}
            findRequest={findRequest}
            state={state}
            filter={deferredFilter}
            usedPaths={usedByCall.get(call.id) ?? EMPTY_SET}
            missingFields={missingByCall.get(call.id) ?? EMPTY_MISSING}
            inLoop={!groups.ok && groups.cycle.includes(call.id)}
            mask={mask}
            maskName={maskName}
            onChange={onChange}
            onAddField={onAddField}
            onAddNonJson={onAddNonJson}
            onAddAction={onAddAction}
            onRemoveMissingField={onRemoveMissingField}
            onCallSettings={onCallSettings}
            onReplaceRequest={(callId) => setPicking({ mode: "replace", callId })}
            onOpenRequest={onOpenRequest}
            onRetry={onRetry}
            retryAlone={retryAlone}
          />
        ))}

        <div className="answers-footer">
          <Button
            ref={addBtn}
            type="button"
            variant="outline"
            size="sm"
            className="answers-add-req w-full justify-start gap-1.5 border-dashed"
            aria-expanded={picking !== null}
            aria-haspopup="dialog"
            aria-controls={picking ? "add-request-flyout" : undefined}
            onClick={() => setPicking((cur) => (cur ? null : { mode: "add" }))}
          >
            <span className="answers-plus" aria-hidden="true">+</span>
            <span>Add another request</span>
          </Button>
          <Button type="button" variant="link" size="xs" className="link-btn small answers-inputs-btn" onClick={onEditInputs}>
            Edit inputs{tool.inputs.length > 0 ? ` (${tool.inputs.length})` : ""}
          </Button>
        </div>
      </div>

      {picking && (
        <AddRequestFlyout
          anchor={addBtn}
          counts={requestCounts}
          onAdd={addRequest}
          onClose={(toButton) => {
            setPicking(null);
            if (toButton) addBtn.current?.focus();
          }}
        />
      )}
    </aside>
  );
}

const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_MISSING: MissingFieldRef[] = [];

interface CallSectionProps {
  tool: Tool;
  call: ToolCall;
  index: number;
  total: number;
  findRequest: RequestLookup;
  state: SessionState;
  filter: string;
  usedPaths: ReadonlySet<string>;
  missingFields: MissingFieldRef[];
  inLoop: boolean;
  mask: (s: string) => string;
  maskName: (s: string) => string;
  onChange: (tool: Tool) => void;
  onAddField: (pick: AnswerPick) => void;
  onAddNonJson: (callId: string, kind: "text" | "image" | "json") => void;
  onAddAction: (callId: string) => void;
  onRemoveMissingField: (ref: MissingFieldRef) => void;
  onCallSettings: (callId: string) => void;
  onReplaceRequest: (callId: string) => void;
  onOpenRequest: (requestId: string) => void;
  onRetry: (callId: string) => void;
  retryAlone: (callId: string) => boolean;
}

function CallAnswersSection({
  tool,
  call,
  index,
  total,
  findRequest,
  state,
  filter,
  usedPaths,
  missingFields,
  inLoop,
  mask,
  maskName,
  onChange,
  onAddField,
  onAddNonJson,
  onAddAction,
  onRemoveMissingField,
  onCallSettings,
  onReplaceRequest,
  onOpenRequest,
  onRetry,
  retryAlone,
}: CallSectionProps) {
  const def = findRequest(call.requestId);
  const line = requestLine(def);
  const result = state.results[call.id];
  const sending = state.sending.includes(call.id);
  const parsed = useMemo(() => classifyAnswer(call, result, !!def, sending), [call, result, def, sending]);

  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [shownCounts, setShownCounts] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [rawView, setRawView] = useState(false);
  // "Show more matches" holds only for the text it was pressed on.
  const [wider, setWider] = useState({ filter: "", limit: FILTER_MATCH_LIMIT });
  const matchLimit = wider.filter === filter ? wider.limit : FILTER_MATCH_LIMIT;

  const visible = useMemo(() => {
    if (parsed.kind !== "json") return null;
    return visibleAnswerRows(parsed.value, usedPaths, expanded, shownCounts, filter, mask, matchLimit, maskName);
  }, [parsed, usedPaths, expanded, shownCounts, filter, mask, matchLimit, maskName]);

  const toggleExpand = (path: string) => {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const showMore = (parentPath: string) => {
    setShownCounts((cur) => {
      const next = new Map(cur);
      next.set(parentPath, (cur.get(parentPath) ?? DEFAULT_VISIBLE_CHILDREN) + DEFAULT_VISIBLE_CHILDREN);
      return next;
    });
  };

  const hasSuggestions = useMemo(() => !!def && !call.write && suggestionsForCall(call, result).length > 0, [def, call, result]);
  const menuItems: MenuItem[] = [
    { label: "Call settings…", onSelect: () => onCallSettings(call.id) },
    ...(parsed.kind === "json" && result?.response
      ? [{ label: rawView ? "Show field list" : "Pick from JSON", onSelect: () => setRawView((v) => !v) }]
      : []),
    { label: "Move up", disabled: index === 0, onSelect: () => onChange(moveCall(tool, call.id, "up")) },
    { label: "Move down", disabled: index >= total - 1, onSelect: () => onChange(moveCall(tool, call.id, "down")) },
    ...(hasSuggestions ? [{ label: "Suggest views…", onSelect: () => onCallSettings(call.id) }] : []),
    ...(def ? [{ label: "Open request", onSelect: () => onOpenRequest(call.requestId) }] : [{ label: "Choose another request", onSelect: () => onReplaceRequest(call.id) }]),
    {
      label: "Remove call",
      icon: <TrashIcon />,
      danger: true,
      separated: true,
      onSelect: () => onChange(removeCall(tool, call.id)),
    },
  ];

  const statusBadge = (() => {
    switch (parsed.kind) {
      case "json":
        return <span className="answers-status mono tone-ok">{parsed.status}</span>;
      case "non-json":
        return <span className="answers-status mono tone-ok">{result?.status ?? 200}</span>;
      case "failed":
        return <span className="answers-status mono tone-bad">{parsed.status ?? "Error"}</span>;
      case "running":
        return <span className="answers-status muted">Running…</span>;
      case "write":
        return <span className="answers-status muted">Write</span>;
      case "missing-request":
        return <span className="answers-status tone-bad">Missing</span>;
      default:
        return null;
    }
  })();

  const isFilteredEmpty = filter.trim() !== "" && parsed.kind === "json" && visible && visible.items.length === 0;
  if (isFilteredEmpty && missingFields.length === 0) return null;

  return (
    <section className={`answers-call ${inLoop ? "in-loop" : ""}`} aria-label={`Call: ${call.name || "(unnamed)"}`} data-call-id={call.id}>
      <div className="answers-call-head">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="answers-fold size-5 shrink-0"
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? "Expand" : "Collapse"} ${call.name || "call"}`}
          onClick={() => setCollapsed((c) => !c)}
        >
          {collapsed ? <ChevronRightIcon size={11} /> : <ChevronDownIcon size={11} />}
        </Button>
        {line && <span className={`method m-${line.method.toLowerCase()}`}>{line.method}</span>}
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="answers-call-name h-auto min-w-0 flex-1 justify-start truncate px-1 py-0.5 text-left font-medium"
          title="Open call settings"
          onClick={() => onCallSettings(call.id)}
        >
          {call.name || "(unnamed)"}
        </Button>
        {statusBadge}
        <OverflowMenu label={`Call actions: ${call.name || "call"}`} items={menuItems} />
      </div>

      {!collapsed && (
        <div className="answers-call-body">
          {parsed.kind === "missing-request" && (
            <div className="answers-state tone-bad small">
              <p>This request was deleted from the library. Choose another request or remove this call.</p>
              <div className="answers-state-actions">
                <Button type="button" variant="secondary" size="xs" className="secondary" onClick={() => onReplaceRequest(call.id)}>
                  Choose request
                </Button>
                <Button type="button" variant="link" size="xs" className="link-btn small" onClick={() => onChange(removeCall(tool, call.id))}>
                  Remove call
                </Button>
              </div>
            </div>
          )}

          {parsed.kind === "write" && (
            <div className="answers-state muted small">
              <p>Write call. Never sent while editing. Use an Action button to run it when using this tool.</p>
              {!tool.blocks.some((b) => b.type === "action" && b.callId === call.id) && (
                <div className="answers-state-actions">
                  <Button type="button" variant="secondary" size="xs" className="secondary" onClick={() => onAddAction(call.id)}>
                    Add Action button
                  </Button>
                </div>
              )}
            </div>
          )}

          {parsed.kind === "not-run" && (
            <p className="answers-state muted small">No answer yet. Press Look up to load fields from this request.</p>
          )}

          {parsed.kind === "running" && (
            <p className="answers-state muted small" role="status">Loading answer…</p>
          )}

          {parsed.kind === "failed" && (
            <div className="answers-state small">
              <p className="tone-bad">{parsed.message}</p>
              <p className="muted">Check the request or inputs, then retry.</p>
              <div className="answers-state-actions">
                <Button type="button" variant="secondary" size="xs" className="secondary" disabled={state.running} onClick={() => onRetry(call.id)}>
                  {retryAlone(call.id) ? "Retry" : "Run lookup again"}
                </Button>
                {def && (
                  <Button type="button" variant="link" size="xs" className="link-btn small" onClick={() => onOpenRequest(call.requestId)}>
                    Open request
                  </Button>
                )}
              </div>
            </div>
          )}

          {parsed.kind === "non-json" && (
            <div className="answers-state small">
              <p className="muted">{parsed.reason}</p>
              {parsed.media !== "empty" && (
                <div className="answers-state-actions">
                  {parsed.media === "image" ? (
                    <Button type="button" variant="secondary" size="xs" className="secondary" onClick={() => onAddNonJson(call.id, "image")}>
                      Add Image block
                    </Button>
                  ) : (
                    <>
                      <Button type="button" variant="secondary" size="xs" className="secondary" onClick={() => onAddNonJson(call.id, "text")}>
                        Add Text block
                      </Button>
                      {(parsed.media === "cut" || parsed.media === "too-large") && (
                        <Button type="button" variant="link" size="xs" className="link-btn small" onClick={() => onAddNonJson(call.id, "json")}>
                          Add JSON block
                        </Button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {parsed.kind === "json" && visible && (
            <>
              {rawView && result?.response ? (
                <div className="answers-raw-picker">
                  <div className="answers-view-row">
                    <Button type="button" variant="link" size="xs" className="link-btn small" onClick={() => setRawView(false)}>
                      Show field list
                    </Button>
                  </div>
                  <ValuePicker
                    answer={result.response}
                    mask={mask}
                    blocked={(path) => (maskName(path) !== path ? SECRET_NAME_REASON : null)}
                    use={{
                      use: "page",
                      add: (picked) => onAddField({ callId: call.id, path: picked.path, kind: "primitive" }),
                    }}
                  />
                </div>
              ) : (
                <ul className="answers-fields" role="list" aria-label={`Fields from ${call.name}`}>
                  {visible.items.map((item) => {
                    if (item.kind === "more") {
                      return (
                        <li key={`more:${item.parentPath}`} style={{ paddingLeft: item.depth * 14 }}>
                          <Button type="button" variant="link" size="xs" className="link-btn small answers-more" onClick={() => showMore(item.parentPath)}>
                            Show {Math.min(DEFAULT_VISIBLE_CHILDREN, item.remaining)} more ({item.remaining.toLocaleString("en-US")} remaining)
                          </Button>
                        </li>
                      );
                    }
                    return (
                      <FieldItemRow
                        key={item.path}
                        call={call}
                        row={item}
                        onToggleExpand={() => toggleExpand(item.path)}
                        onAdd={() => onAddField({ callId: call.id, path: item.path, kind: item.kind })}
                      />
                    );
                  })}
                  {visible.truncatedFilter && (
                    <li className="muted small answers-truncated">
                      <span role="status">Showing the first {matchLimit.toLocaleString("en-US")} matches.</span>{" "}
                      <Button type="button" variant="link" size="xs" className="link-btn small" onClick={() => setWider({ filter, limit: matchLimit + FILTER_MATCH_LIMIT })}>
                        Show more matches
                      </Button>
                    </li>
                  )}
                </ul>
              )}
            </>
          )}

          {missingFields.length > 0 && (
            <div className="answers-missing-group" role="status">
              {missingFields.map((ref) => (
                <div key={`${ref.blockId}:${ref.fieldIndex}`} className="answers-missing-row small">
                  <code className="mono">{maskName(ref.path) === ref.path ? ref.path.replace(/^\$\.?/, "") : maskName(ref.path)}</code>
                  <span className="tone-warn">not in this answer</span>
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    className="link-btn small"
                    aria-label={`Remove missing field ${maskName(ref.label)} from ${maskName(ref.blockTitle)}`}
                    onClick={() => onRemoveMissingField(ref)}
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function FieldItemRow({
  call,
  row,
  onToggleExpand,
  onAdd,
}: {
  call: ToolCall;
  row: AnswerRow;
  onToggleExpand: () => void;
  onAdd: () => void;
}) {
  const actionHint = row.secret
    ? `${row.key} from ${call.name}. ${SECRET_NAME_REASON}`
    : row.kind === "array"
      ? `Add ${row.key} as a table from ${call.name}`
      : row.kind === "object"
        ? `Add ${row.key} as a fields block from ${call.name}`
        : row.used
          ? `${row.key}, already on page, add again from ${call.name}`
          : `Add ${row.key} (${row.preview}) from ${call.name}`;

  return (
    <li className={`answers-field-li ${row.used ? "used" : ""}`} style={{ paddingLeft: row.depth * 14 }}>
      {row.expandable ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="answers-field-twisty size-5 shrink-0"
          aria-expanded={row.expanded}
          aria-label={`${row.expanded ? "Collapse" : "Expand"} ${row.key}`}
          onClick={onToggleExpand}
        >
          {row.expanded ? <ChevronDownIcon size={10} /> : <ChevronRightIcon size={10} />}
        </Button>
      ) : (
        <span className="answers-field-twisty-gap" aria-hidden="true" />
      )}
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className={`answers-field-btn h-auto min-w-0 flex-1 justify-start gap-1.5 rounded-[4px] px-1 py-0.5 text-left font-normal ${row.used ? "used" : ""}`}
        disabled={!row.pickable}
        draggable={row.pickable}
        data-answer-call={call.id}
        data-answer-path={row.path}
        data-answer-kind={row.kind}
        aria-label={actionHint}
        title={row.pickable ? `${actionHint}. Click, press Enter, or drag onto the page.` : row.secret ? SECRET_NAME_REASON : "This field name cannot be written as a path."}
        onClick={onAdd}
        onDragStart={(e) => {
          if (!row.pickable) return;
          e.dataTransfer.setData(ANSWER_FIELD_DRAG_TYPE, JSON.stringify({ callId: call.id, path: row.path, kind: row.kind } satisfies AnswerPick));
          e.dataTransfer.setData("text/plain", row.key);
          e.dataTransfer.effectAllowed = "copy";
        }}
      >
        <span className="answers-grip" aria-hidden="true">
          <GripIcon size={12} />
        </span>
        <code className="answers-key mono">{row.key}</code>
        {row.secret ? (
          <span className="answers-on-page">secret name</span>
        ) : row.used ? (
          <span className="answers-on-page">on page</span>
        ) : (
          <code className={`answers-val mono kind-${row.kind}`}>{row.preview}</code>
        )}
      </Button>
    </li>
  );
}
