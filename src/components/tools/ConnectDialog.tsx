import { createContext, useContext, useMemo, useState, type ComponentProps } from "react";
import { RunSampleButton as GuardedSampleButton, type SampleGuard } from "./RunSampleButton";
import type { RequestLookup } from "../../lib/flows/flows";
import { requestPlaceholders } from "../../lib/request";
import { callBody } from "../../lib/tools/engine";
import { emptyMessage, responseDetailPaths, responseJson } from "../../lib/tools/responseValue";
import {
  addCall,
  connectSuggestion,
  deleteBlock,
  blockSample,
  blockLabel,
  colourEntries,
  colourMapText,
  defaultPaginate,
  humanize,
  isPicked,
  isSingleField,
  listPathOptions,
  paginatePathOptions,
  guessLabelPath,
  mappingSources,
  moveField,
  pruneMappings,
  removeField,
  renameCall,
  setFieldHidden,
  saveBlockers,
  sampleFor,
  sampleValue,
  setCallWrite,
  setMappingSource,
  setCacheSeconds,
  setPaginate,
  setPickRow,
  switchPaginateKind,
  sourceCalls,
  togglePath,
  uniqueName,
  updateField,
  setFieldRules,
  usesFields,
  type SourceKind,
} from "../../lib/tools/builder";
import { chartAxes, chartListId, chartStarted, resetChartSource, setChartList } from "../../lib/tools/chartSpec";
import { blockTakesRules } from "../../lib/tools/formatRules";
import { listSource, resolveInputs, valueResolver } from "../../lib/tools/engine";
import { inputRefs } from "../../lib/tools/inputs";
import { cleanPaginate } from "../../lib/tools/paginate";
import { suggestionsForCall, type Suggestion } from "../../lib/tools/suggest";
import { convertPickRow, eachPlaceholders, itemNoun, listItems, listItemsBeforeTransforms, MAX_EACH_ITEMS } from "../../lib/tools/lists";
import { addFoundList, addTypedField, fieldIsPicked, findLists, listOutline, mappingIsPicked, perItemCallsFor, perItemColumnPicked, perItemSample, pickMappingPath, reshapedKeyIsPicked, reshapedLists, setListTransforms, toggleListEntry, toggleListField, togglePerItemColumn, toggleReshapedKey, updateList } from "../../lib/tools/listBuilder";
import type { SessionState } from "../../lib/tools/session";
import { DEFAULT_MAX_PAGES, FIELD_FORMATS, MAX_CACHE_SECONDS, MAX_PAGES_CAP, type BlockField, type CallResult, type FieldFormat, type ListItemChoice, type Paginate, type PlaceholderMapping, type RowsColumn, type Tool, type ToolBlock, type ToolCall } from "../../lib/tools/types";
import { BADGE_COLOURS, FORMAT_LABELS, requestLine, formatFieldValue, pagesLabel, type BadgeColour } from "../../lib/tools/view";
import { listPickableRequests } from "../../lib/testing/requestSources";
import { maskSecrets, storedSecrets } from "../../lib/secrets";
import { replaceCallRequest } from "../../lib/tools/liveEdit";
import { defaultIsWrite } from "../../lib/tools/tools";
import { ValuePicker } from "../picker/ValuePicker";
import { Modal } from "../shell/Modal";
import { JsonTree } from "./JsonTree";
import { ListsSection } from "./ListsSection";
import { FormatRulesEditor } from "./FormatRulesEditor";
import { StepChartFields, StepChartLabels } from "./ChartConnect";
import { ListEntryControls, hasShowAs } from "./ListEntryControls";
import { ChoiceEditor, RuleEditor, TransformEditor } from "./ListControls";
import { RefBreadcrumb, RefSample, sampleOfRef } from "./ListValue";
import { useResponseText } from "./useResponseText";
import { CloseIcon, CheckIcon, ArrowUpIcon, ArrowDownIcon } from "../shell/Icons";

/**
 * The Connect dialog: where a block gets its data, in four steps. 1. the saved request (a call), 2. where each
 * placeholder of that request is filled from, 3. the fields to show, clicked in a sample response, 4. each field's
 * label and format. Edits go to a copy of the tool and are kept only on Done.
 */

export type ConnectTarget = { blockId: string } | { callId: string };

type StepKey = "request" | "fill" | "fields" | "format" | "input" | "note";

const STEP_TITLES: Record<StepKey, string> = {
  request: "Request",
  fill: "Values",
  fields: "Fields",
  format: "Labels",
  input: "Input",
  note: "Note",
};

export function stepsFor(block: ToolBlock | undefined): StepKey[] {
  if (!block) return ["fill"];
  switch (block.type) {
    case "input":
      return ["input"];
    case "note":
      return ["note"];
    case "action":
    case "text":
    case "image":
      return ["request", "fill", "format"];
    default:
      return ["request", "fill", "fields", "format"];
  }
}

interface Props {
  tool: Tool;
  target: ConnectTarget;
  findRequest: RequestLookup;
  state: SessionState;
  onRunSample: (tool: Tool) => void;
  blocked?: string;
  sampleGuard?: SampleGuard | null;
  onStop: () => void;
  onCancel: () => void;
  onDone: (tool: Tool) => void;
  onOpenRequest?: (requestId: string) => void;
}

const SampleControls = createContext<{ blocked?: string; guard?: SampleGuard | null }>({});

function RunSampleButton({ disabled, ...props }: ComponentProps<"button">) {
  const { blocked, guard } = useContext(SampleControls);
  const className = guard && props.className?.includes("link-btn") ? "secondary small" : props.className;
  return <GuardedSampleButton {...props} className={className} guard={guard} disabled={disabled || !!blocked} title={blocked} />;
}

export function ConnectDialog({ tool, target, findRequest, state, blocked, sampleGuard, onRunSample, onStop, onCancel, onDone, onOpenRequest }: Props) {
  const [work, setWork] = useState<Tool>(tool);
  const blockId = "blockId" in target ? target.blockId : undefined;
  const block = blockId ? work.blocks.find((b) => b.id === blockId) : undefined;
  const steps = stepsFor(block);
  const [step, setStep] = useState<StepKey>(steps[0]);
  const callId = block ? block.callId : "callId" in target ? target.callId : undefined;
  const call = work.calls.find((c) => c.id === callId);
  const stepIndex = Math.max(0, steps.indexOf(step));
  const blockers = saveBlockers(work, findRequest);

  const setBlock = (b: ToolBlock) => setWork((w) => ({ ...w, blocks: w.blocks.map((x) => (x.id === b.id ? b : x)) }));
  const finish = (from: Tool) => {
    let next = from;
    const def = call ? findRequest(call.requestId) : null;
    if (call && def) next = { ...next, calls: next.calls.map((c) => (c.id === call.id ? pruneMappings(c, requestPlaceholders(def)) : c)) };
    onDone(next);
  };
  const done = () => finish(work);
  const [byHand, setByHand] = useState(false);
  const fresh = block ? block.fields.length === 0 && block.title === "" && block.type !== "action" && !chartStarted(block) : !work.blocks.some((b) => b.callId === callId);
  const suggestions = call && fresh && !byHand ? suggestionsForCall(call, state.results[call.id], block?.type) : [];
  const useSuggestion = (s: Suggestion) => {
    if (call) finish(connectSuggestion(work, call.id, s, block?.id).tool);
  };

  const title = block ? `Connect ${blockLabel(block.type).toLowerCase()} block` : `Call settings: ${call?.name ?? "call"}`;
  const needsCall = steps.includes("request") && !call;
  const isLast = stepIndex === steps.length - 1;
  const connected = step !== "request" && call ? requestLine(findRequest(call.requestId)) : null;

  return (
    <Modal label={title} onClose={onCancel} className="connect-dialog">
      <div className="modal-head">
        <h3>{title}</h3>
        <button className="icon-btn" onClick={onCancel} aria-label="Close">
          <CloseIcon />
        </button>
      </div>
      {steps.length > 1 && (
        <div className="cd-stepbar">
        <ol className="cd-steps" aria-label="Steps">
          {steps.map((s, i) => (
            <li key={s} className={s === step ? "on" : i < stepIndex ? "past" : ""}>
              <button type="button" onClick={() => setStep(s)} aria-current={s === step ? "step" : undefined} disabled={i > 0 && needsCall}>
                <span className="cd-step-num">{i + 1}</span>
                {STEP_TITLES[s]}
              </button>
            </li>
          ))}
        </ol>
        {connected && (
          <span className="cd-request mono small muted" title={`${connected.method} ${connected.path}`}>
            <span className={`method m-${connected.method.toLowerCase()}`}>{connected.method}</span> {connected.path}
          </span>
        )}
        </div>
      )}
      <div className="cd-body">
        <SampleControls.Provider value={{ blocked, guard: sampleGuard }}>
          {blocked && <p className="cd-sample-help small muted" role="status">{blocked}</p>}
          {suggestions.length > 0 && (step === "fill" || step === "fields") && <SuggestionCards suggestions={suggestions} onChoose={useSuggestion} onByHand={() => setByHand(true)} />}
          {step === "request" && block && <StepRequest work={work} setWork={setWork} block={block} setBlock={setBlock} findRequest={findRequest} />}
          {step === "fill" && call && <StepFill work={work} setWork={setWork} call={call} findRequest={findRequest} state={state} onRunSample={() => onRunSample(work)} isCallDialog={!block} onOpenRequest={onOpenRequest} />}
          {step === "fields" && block?.type === "chart" && call && <ChartFields work={work} setWork={setWork} block={block} setBlock={setBlock} call={call} state={state} onRunSample={() => onRunSample(work)} onStop={onStop} />}
          {step === "fields" && block && block.type !== "chart" && call && <StepFields work={work} setWork={setWork} block={block} setBlock={setBlock} call={call} state={state} onRunSample={() => onRunSample(work)} onStop={onStop} />}
          {step === "format" && block && <StepFormat work={work} block={block} setBlock={setBlock} call={call} state={state} />}
          {step === "input" && block && <StepInput work={work} setWork={setWork} block={block} setBlock={setBlock} />}
          {step === "note" && block && <StepNote block={block} setBlock={setBlock} />}
          {(step === "fill" || step === "fields") && !call && <p className="muted">Choose a request first.</p>}
        </SampleControls.Provider>
      </div>
      <div className="modal-foot cd-foot">
        {blockers.length > 0 ? (
          <span className="small tone-bad" role="alert">
            {blockers[0].message}
          </span>
        ) : (
          <span className="muted small">Changes are kept when you finish.</span>
        )}
        {!isLast && blockers.length === 0 && !needsCall && (
          <button type="button" className="link-btn small" onClick={done}>
            Save and close
          </button>
        )}
        <button className="secondary" onClick={onCancel}>
          Cancel
        </button>
        {stepIndex > 0 && (
          <button className="secondary" onClick={() => setStep(steps[stepIndex - 1])}>
            Back
          </button>
        )}
        {!isLast ? (
          <button className="primary-outline" onClick={() => setStep(steps[stepIndex + 1])} disabled={needsCall}>
            Next
          </button>
        ) : (
          <button className="primary-outline" onClick={done} disabled={blockers.length > 0}>
            Done
          </button>
        )}
      </div>
    </Modal>
  );
}

function SuggestionCards({ suggestions, onChoose, onByHand }: { suggestions: Suggestion[]; onChoose: (s: Suggestion) => void; onByHand: () => void }) {
  return (
    <section className="cd-suggest" aria-label="Suggested views">
      <p className="cd-lead">This response fits these views</p>
      <ul className="cd-suggest-list">
        {suggestions.map((s) => (
          <li key={s.type}>
            <button type="button" className="cd-suggest-card" onClick={() => onChoose(s)}>
              <span className="cd-suggest-type">{blockLabel(s.type)}</span>
              <span className="cd-suggest-why">{s.why}</span>
              {(s.chart ?? s.fields.length > 0) && <span className="cd-suggest-fields muted small">{(s.chart ? chartAxes(s.chart) : s.fields).map((f) => f.label).join(", ")}</span>}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="link-btn small" onClick={onByHand}>
        Set up by hand
      </button>
    </section>
  );
}

// ---- 1. the request ----

interface WorkProps {
  work: Tool;
  setWork: (t: Tool | ((t: Tool) => Tool)) => void;
}

function StepRequest({ work, setWork, block, setBlock, findRequest }: WorkProps & { block: ToolBlock; setBlock: (b: ToolBlock) => void; findRequest: RequestLookup }) {
  const all = useMemo(() => listPickableRequests(), []);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(work.calls.length === 0);
  const q = query.trim().toLowerCase();
  const shown = all.filter((r) => !q || `${r.path.join(" ")} ${r.request.method} ${r.request.url}`.toLowerCase().includes(q));
  const action = block.type === "action";
  const call = work.calls.find((c) => c.id === block.callId);

  // The paths a chart or a table picked belong to the answer of its call, so another call starts them again.
  const forCall = (b: ToolBlock, callId: string): ToolBlock => (b.callId === callId ? b : resetChartSource({ ...b, callId, fields: [] }));
  const choose = (c: ToolCall) => setBlock(forCall(block, c.id));
  const addRequest = (r: (typeof all)[number]) => {
    const { tool, call: added } = addCall(work, { id: r.id, name: r.request.name || r.path[r.path.length - 1], method: r.request.method });
    setWork({ ...tool, blocks: tool.blocks.map((b) => (b.id === block.id ? forCall(b, added.id) : b)) });
    setAdding(false);
  };

  return (
    <div className="cd-pane">
      <p className="cd-lead">{action ? "Which write request does this button send?" : "Which request fills this block?"}</p>
      {work.calls.length > 0 && (
        <ul className="cd-calls" role="radiogroup" aria-label="Requests in this tool">
          {work.calls.map((c) => {
            const def = findRequest(c.requestId);
            const line = requestLine(def);
            return (
              <li key={c.id}>
                <label className={block.callId === c.id ? "on" : ""}>
                  <input type="radio" name="cd-call" checked={block.callId === c.id} onChange={() => choose(c)} />
                  <span className="cd-call-name">{c.name || "(unnamed)"}</span>
                  {line ? (
                    <span className="mono small muted">
                      <span className={`method m-${line.method.toLowerCase()}`}>{line.method}</span> {line.path}
                    </span>
                  ) : (
                    <span className="small tone-bad">Request missing</span>
                  )}
                  {c.write && <span className="cd-tag">Write</span>}
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {action && call && !call.write && (
        <p className="small tone-warn cd-note">
          This is a lookup call, so it runs with Look up. Action buttons run write requests.{" "}
          <button className="link-btn" onClick={() => setWork(setCallWrite(work, call.id, true))}>
            Make it a write call
          </button>
        </p>
      )}
      {!adding ? (
        <button className="secondary cd-add" onClick={() => setAdding(true)}>
          Add another saved request
        </button>
      ) : (
        <div className="cd-picker">
          <input className="search" type="search" placeholder="Search name, folder or URL" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus aria-label="Search saved requests" />
          {all.length === 0 && <p className="muted small">No saved requests yet. Save requests in the Library first.</p>}
          <ul className="picker-list cd-picker-list">
            {shown.map((r) => (
              <li key={r.id}>
                <button type="button" className="cd-pick-row" onClick={() => addRequest(r)}>
                  <span className={`method m-${r.request.method.toLowerCase()}`}>{r.request.method}</span>
                  <span className="picker-name">
                    {r.path.slice(0, -1).map((p, i) => (
                      <span key={i} className="muted">
                        {p} ›{" "}
                      </span>
                    ))}
                    {r.isExample && <span className="muted">example: </span>}
                    {r.path[r.path.length - 1]}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ---- 2. filling in placeholders ----

function SampleStatus({ call, state, onRunSample }: { call: ToolCall; state: SessionState; onRunSample: () => void }) {
  const result = state.results[call.id];
  if (result?.state === "done") return null;
  return (
    <div className="cd-sample-help">
      <p className="small muted">
        {result?.message ?? result?.error ?? (state.running ? "Running with sample values…" : "No sample response yet. Run with sample to fetch one and click the fields you want.")}
      </p>
      <RunSampleButton className="secondary" onClick={onRunSample} disabled={state.running}>
        Run with sample
      </RunSampleButton>
    </div>
  );
}

function StepFill({
  work,
  setWork,
  call,
  findRequest,
  state,
  onRunSample,
  isCallDialog = false,
  onOpenRequest,
}: WorkProps & {
  call: ToolCall;
  findRequest: RequestLookup;
  state: SessionState;
  onRunSample: () => void;
  isCallDialog?: boolean;
  onOpenRequest?: (requestId: string) => void;
}) {
  const def = findRequest(call.requestId);
  const result = state.results[call.id];
  const hasLists = (call.lists?.length ?? 0) > 0;
  const rowList = result?.state === "done" ? listPathOptions(callBody(result)) : [];
  const togglePick = (on: boolean) => {
    if (!on) return setWork((w) => setPickRow(w, call.id, null));
    const json = result?.state === "done" ? callBody(result) : undefined;
    const list = rowList[0] ?? "$";
    const rows = Array.isArray(json) ? json : (json as Record<string, unknown> | undefined)?.[list.replace(/^\$\./, "")];
    setWork((w) => setPickRow(w, call.id, { listPath: list, labelPath: guessLabelPath(Array.isArray(rows) ? rows[0] : undefined) }));
  };
  const pickable = useMemo(() => (isCallDialog && !def ? listPickableRequests() : []), [isCallDialog, def]);
  const callSettings = isCallDialog && (
    <section className="cd-call-settings" aria-label="Call settings">
      <div className="cd-call-head-row">
        <label className="field small">
          Call name
          <input type="text" value={call.name} onChange={(e) => setWork((w) => renameCall(w, call.id, e.target.value))} spellCheck={false} />
        </label>
        {def && onOpenRequest && (
          <button type="button" className="secondary" onClick={() => onOpenRequest(call.requestId)}>
            Open request
          </button>
        )}
      </div>
      {!def && (
        <label className="field small">
          Choose another saved request
          <select
            value=""
            onChange={(e) => {
              const r = pickable.find((x) => x.id === e.target.value);
              if (r) setWork((w) => replaceCallRequest(w, call.id, { id: r.id, name: r.request.name, method: r.request.method }));
            }}
          >
            <option value="">Select a saved request…</option>
            {pickable.map((r) => (
              <option key={r.id} value={r.id}>
                {r.request.method} {r.path.join(" › ")}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="cd-call-options">
        <label className="check small" title="Write calls change data, so they run only from an Action button, never in Look up or while editing">
          <input
            type="checkbox"
            checked={call.write}
            onChange={(e) => setWork((w) => setCallWrite(w, call.id, e.target.checked))}
          />
          <span>Write call{def && call.write !== defaultIsWrite(def.method) ? " (overridden)" : ""}</span>
        </label>
        <label className="check small" title={hasLists ? 'This call has lists. Set "Ask me to pick" on a list instead.' : "When the response is a list, stop and ask which row to use"}>
          <input type="checkbox" checked={!!call.pickRow} disabled={hasLists} onChange={(e) => togglePick(e.target.checked)} />
          <span>Ask me to pick a row</span>
        </label>
      </div>
      {call.pickRow && (
        <div className="call-pick">
          <label className="field small">
            List
            <input type="text" className="mono" list={`cd-lists-${call.id}`} value={call.pickRow.listPath} placeholder="$.items or $" onChange={(e) => setWork((w) => setPickRow(w, call.id, { ...call.pickRow!, listPath: e.target.value }))} spellCheck={false} />
          </label>
          <datalist id={`cd-lists-${call.id}`}>
            {rowList.map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
          <label className="field small">
            Shown when choosing
            <input type="text" className="mono" value={call.pickRow.labelPath} placeholder="$.name" onChange={(e) => setWork((w) => setPickRow(w, call.id, { ...call.pickRow!, labelPath: e.target.value }))} spellCheck={false} />
          </label>
          <button type="button" className="secondary use-lists" onClick={() => setWork((w) => convertPickRow(w, call.id))}>
            Use lists instead
          </button>
        </div>
      )}
      {!call.pickRow && <ListsSection tool={work} call={call} result={result} onChange={setWork} />}
    </section>
  );
  if (!def) {
    return (
      <div className="cd-pane">
        {callSettings}
        <p className="tone-bad">Request missing. The saved request this call used was deleted. Choose another request above or remove the call from Answers.</p>
      </div>
    );
  }
  const placeholders = requestPlaceholders(def);
  return (
    <div className="cd-pane">
      {callSettings}
      <p className="cd-lead">
        Where should each value in <strong>{call.name}</strong> come from?
      </p>
      <p className="small muted">Tried in order: input, another request, fixed text. If none has a value, the environment variable is used.</p>
      {placeholders.length === 0 && <p className="muted">This request has nothing to fill in.</p>}
      <ul className="cd-maps">
        {placeholders.map((p) => (
          <li key={p}>
            <MappingEditor work={work} setWork={setWork} call={call} placeholder={p} findRequest={findRequest} state={state} onRunSample={onRunSample} />
          </li>
        ))}
      </ul>
      {!call.write && <PaginateEditor setWork={setWork} call={call} state={state} onRunSample={onRunSample} />}
      {!call.write && <ReuseEditor setWork={setWork} call={call} />}
    </div>
  );
}

const PAGINATE_STYLES: Record<Paginate["kind"], string> = {
  "next-link": "A link to the next page",
  cursor: "A cursor to send back",
  page: "Page numbers",
  offset: "Offsets",
};

function PathField({ label, value, onChange, suggestions, placeholder }: { label: string; value: string; onChange: (v: string) => void; suggestions: string[]; placeholder?: string }) {
  return (
    <div className="cd-path-field">
      <label className="field small">
        {label}
        <input type="text" className="mono" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      </label>
      {suggestions.length > 0 && (
        <div className="cd-path-chips" role="group" aria-label={`Paths from the sample for ${label}`}>
          {suggestions.slice(0, 8).map((path) => (
            <button key={path} type="button" className={`link-btn small mono${path === value.trim() ? " on" : ""}`} aria-pressed={path === value.trim()} onClick={() => onChange(path)}>
              {path}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function NumberField({ label, value, min, max, onChange, hint }: { label: string; value: number | undefined; min: number; max?: number; onChange: (n: number | undefined) => void; hint?: string }) {
  return (
    <label className="field small">
      {label}
      <input
        type="number"
        className="cd-number"
        min={min}
        max={max}
        step={1}
        value={value ?? ""}
        placeholder={hint}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (e.target.value === "") onChange(undefined);
          else if (Number.isInteger(n) && n >= min && (max === undefined || n <= max)) onChange(n);
        }}
      />
    </label>
  );
}

export function PaginateEditor({ setWork, call, state, onRunSample }: { setWork: WorkProps["setWork"]; call: ToolCall; state: SessionState; onRunSample: () => void }) {
  const p = call.paginate;
  const result = state.results[call.id];
  const sampled = result?.state === "done" ? result.response : undefined;
  const options = paginatePathOptions(sampled);
  const set = (next: Paginate | null) => setWork((w) => setPaginate(w, call.id, next));
  const toggle = (on: boolean) => set(on ? defaultPaginate(options.next.includes("@header.link") ? "next-link" : "page", options.items[0] ?? "$") : null);
  const run = result?.pageRun;
  return (
    <section className="cd-paginate" aria-label="Pages">
      <label className="check">
        <input type="checkbox" checked={!!p} onChange={(e) => toggle(e.target.checked)} />
        <span>Fetch every page</span>
      </label>
      <p className="small muted">For an API that returns a long list a page at a time. The pages are put together as one response, so blocks, lists and values read it as before.</p>
      {p && (
        <div className="cd-pickrow">
          <label className="field small">
            The next page is asked for with
            <select value={p.kind} onChange={(e) => set(switchPaginateKind(p, e.target.value as Paginate["kind"]))}>
              {(Object.keys(PAGINATE_STYLES) as Paginate["kind"][]).map((k) => (
                <option key={k} value={k}>
                  {PAGINATE_STYLES[k]}
                </option>
              ))}
            </select>
          </label>
          {p.kind === "next-link" && <PathField label="Where the link is" value={p.path} onChange={(path) => set({ ...p, path })} suggestions={options.next} placeholder="@header.link or $.links.next" />}
          {p.kind === "cursor" && (
            <>
              <PathField label="Where the cursor is" value={p.cursorPath} onChange={(cursorPath) => set({ ...p, cursorPath })} suggestions={options.next} placeholder="$.next_cursor" />
              <label className="field small">
                Send it as the query parameter
                <input type="text" className="mono" value={p.param} placeholder="cursor" onChange={(e) => set({ ...p, param: e.target.value })} spellCheck={false} />
              </label>
            </>
          )}
          {p.kind === "page" && (
            <>
              <label className="field small">
                Page number parameter
                <input type="text" className="mono" value={p.param} placeholder="page" onChange={(e) => set({ ...p, param: e.target.value })} spellCheck={false} />
              </label>
              <NumberField label="First page is" value={p.start} min={0} onChange={(n) => n !== undefined && set({ ...p, start: n })} />
              <NumberField
                label="Items on a full page (optional)"
                value={p.size}
                min={1}
                hint="Stops at an empty page"
                onChange={(n) => {
                  const { size: _drop, ...rest } = p;
                  set(n === undefined ? rest : { ...rest, size: n });
                }}
              />
            </>
          )}
          {p.kind === "offset" && (
            <>
              <label className="field small">
                Offset parameter
                <input type="text" className="mono" value={p.param} placeholder="offset" onChange={(e) => set({ ...p, param: e.target.value })} spellCheck={false} />
              </label>
              <NumberField label="Items on a full page" value={p.size} min={1} onChange={(n) => n !== undefined && set({ ...p, size: n })} />
              <label className="field small">
                Page size parameter (optional)
                <input
                  type="text"
                  className="mono"
                  value={p.sizeParam ?? ""}
                  placeholder="limit"
                  onChange={(e) => {
                    const { sizeParam: _drop, ...rest } = p;
                    set(e.target.value === "" ? rest : { ...rest, sizeParam: e.target.value });
                  }}
                  spellCheck={false}
                />
              </label>
            </>
          )}
          <PathField label="Where the list is on each page" value={p.itemsPath} onChange={(itemsPath) => set({ ...p, itemsPath })} suggestions={options.items} placeholder="$.items, or $ when the page is the list" />
          <NumberField label={`Most pages to fetch (up to ${MAX_PAGES_CAP})`} value={p.maxPages} min={1} max={MAX_PAGES_CAP} hint={`${DEFAULT_MAX_PAGES}`} onChange={(n) => set(n === undefined ? (({ maxPages: _drop, ...rest }) => rest)(p) : { ...p, maxPages: n })} />
          {!cleanPaginate(p) && <p className="small tone-warn">Fill in every field above. Until then the request is sent once.</p>}
          {!sampled && (
            <div className="cd-sample-help">
              <p className="small muted">Run with sample to pick the paths from a real response.</p>
              <RunSampleButton type="button" className="secondary" onClick={onRunSample} disabled={state.running}>
                Run with sample
              </RunSampleButton>
            </div>
          )}
          {run && <p className="small muted" role="status">The sample fetched {pagesLabel(run.pages)}{run.stoppedReason ? `. ${run.stoppedReason}` : ""}.</p>}
        </div>
      )}
    </section>
  );
}

/** How long Use mode may show this call's answer again instead of sending it. Off unless a time is typed. */
export function ReuseEditor({ setWork, call }: { setWork: WorkProps["setWork"]; call: ToolCall }) {
  return (
    <section className="cd-paginate" aria-label="Reuse answers">
      <NumberField label={`Reuse an answer for this many seconds (up to ${MAX_CACHE_SECONDS}, one day)`} value={call.cacheSeconds} min={1} max={MAX_CACHE_SECONDS} hint="Off" onChange={(n) => setWork((w) => setCacheSeconds(w, call.id, n))} />
      <p className="small muted">
        Only while using the tool, never while editing. A lookup with the same request and environment within that time shows the answer already fetched, and the block says how old it is. Refresh, Retry and Run with sample always send, and an Action button clears every kept answer. Empty: every lookup sends.
      </p>
    </section>
  );
}

function MappingEditor({ work, setWork, call, placeholder, findRequest, state, onRunSample }: WorkProps & { call: ToolCall; placeholder: string; findRequest: RequestLookup; state: SessionState; onRunSample: () => void }) {
  const m = call.mappings[placeholder];
  const kinds = mappingSources(m);
  const sources = sourceCalls(work, call.id, findRequest);
  const refs = inputRefs(work);
  const [picking, setPicking] = useState(false);
  const patch = (next: ToolCall) => setWork((w) => ({ ...w, calls: w.calls.map((c) => (c.id === call.id ? next : c)) }));
  const setSource = (kind: SourceKind, value: string | { callId: string; path: string } | null) =>
    patch(setMappingSource(call, placeholder, kind, value));

  const newInput = () => {
    const name = uniqueName(placeholder, [...work.inputs.map((i) => i.name), ...(work.derived ?? []).map((d) => d.name)]);
    setWork({
      ...work,
      inputs: [...work.inputs, { name, label: humanize(placeholder), kind: "text" }],
      calls: work.calls.map((c) => (c.id === call.id ? setMappingSource(c, placeholder, "input", name) : c)),
    });
  };
  const addSource = (kind: SourceKind) => {
    if (kind === "input") {
      if (refs.length === 0) newInput();
      else setSource("input", (refs.find((r) => r.ref === placeholder) ?? refs[0]).ref);
    } else if (kind === "call") setSource("call", { callId: sources[0].id, path: "" });
    else setSource("fixed", "");
  };
  const labels: Record<SourceKind, string> = { input: "An input", call: "Another request's field", fixed: "Fixed text" };
  const absent = (["input", "call", "fixed"] as SourceKind[]).filter((k) => !kinds.includes(k));
  const srcCall = m?.call ? work.calls.find((c) => c.id === m.call!.callId) : undefined;
  const srcSample = srcCall ? sampleFor(srcCall, state.results[srcCall.id]) : undefined;

  return (
    <div className="cd-map">
      <div className="cd-map-head">
        <code className="cd-ph">{`{{${placeholder}}}`}</code>
        {kinds.length === 0 && <span className="muted small">Not mapped: uses the environment variable of the same name.</span>}
      </div>
      {kinds.map((k, i) => (
        <div key={k} className="cd-slot">
          <span className="cd-slot-label muted small">{i === 0 ? "Use" : "else use"}</span>
          {k === "input" && (
            <select
              value={m!.input ?? ""}
              aria-label={`Input for ${placeholder}`}
              onChange={(e) => (e.target.value === "__new" ? newInput() : setSource("input", e.target.value))}
            >
              {!refs.some((x) => x.ref === m!.input) && <option value={m!.input}>{m!.input || "(choose an input)"}</option>}
              {refs.map((x) => (
                <option key={x.ref} value={x.ref}>
                  {work.derived?.some((d) => d.name === x.ref) ? "Value" : "Input"}: {x.label}
                </option>
              ))}
              <option value="__new">New input named {placeholder}…</option>
            </select>
          )}
          {k === "call" && (
            <div className="cd-call-slot">
              <select
                value={m!.call!.callId}
                aria-label={`Request to read for ${placeholder}`}
                onChange={(e) => {
                  setSource("call", { callId: e.target.value, path: m!.call!.path });
                  setPicking(false);
                }}
              >
                {!sources.some((c) => c.id === m!.call!.callId) && <option value={m!.call!.callId}>{srcCall?.name ?? "(a removed request)"}</option>}
                {sources.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                className="mono"
                value={m!.call!.path}
                placeholder="$.account.id"
                aria-label={`Field of the other request for ${placeholder}`}
                spellCheck={false}
                onChange={(e) => setSource("call", { callId: m!.call!.callId, path: e.target.value, ...(m!.call!.list ? { list: m!.call!.list } : {}) })}
              />
              <button type="button" className="secondary" onClick={() => setPicking(!picking)} aria-expanded={picking}>
                Pick from sample
              </button>
              {picking && srcCall && (
                <div className="cd-inline-tree">
                  {srcSample !== undefined ? (
                    <JsonTree
                      sample={srcSample}
                      label={`Fields of ${srcCall.name}`}
                      isPicked={(p) => mappingIsPicked(srcCall, m!, srcSample, p)}
                      onPick={(p) => {
                        setWork((w) => pickMappingPath(w, call.id, placeholder, srcCall.id, srcSample, p));
                        setPicking(false);
                      }}
                    />
                  ) : (
                    <SampleStatus call={srcCall} state={state} onRunSample={onRunSample} />
                  )}
                  <ResponseDetails
                    result={state.results[srcCall.id]}
                    label={`Response details of ${srcCall.name}`}
                    isPicked={(p) => m!.call?.path === p && !m!.call.list}
                    onPick={(p) => {
                      setWork((w) => pickMappingPath(w, call.id, placeholder, srcCall.id, srcSample, p));
                      setPicking(false);
                    }}
                  />
                </div>
              )}
              {m!.call!.list && srcCall && (
                <ListChoice work={work} setWork={setWork} source={srcCall} mapping={m!} state={state} placeholder={placeholder} call={call} />
              )}
              <p className="small muted cd-skip-note">If this field has no value, the request is skipped.{srcCall?.pickRow ? " It is read from the row you pick." : ""}</p>
            </div>
          )}
          {k === "fixed" && <input type="text" value={m!.fixed ?? ""} aria-label={`Fixed text for ${placeholder}`} placeholder="Text to send" onChange={(e) => setSource("fixed", e.target.value)} spellCheck={false} />}
          <button type="button" className="icon-btn" aria-label={`Remove ${labels[k].toLowerCase()} for ${placeholder}`} title="Remove" onClick={() => setSource(k, null)}>
            <CloseIcon />
          </button>
        </div>
      ))}
      <div className="cd-add-source">
        {absent.map((k) => (
          <button key={k} type="button" className="link-btn small" disabled={k === "call" && sources.length === 0} title={k === "call" && sources.length === 0 ? "No other request to read from" : undefined} onClick={() => addSource(k)}>
            {kinds.length === 0 ? `Use ${labels[k].toLowerCase()}` : `+ ${kinds.length > 0 ? "Fallback: " : ""}${labels[k].toLowerCase()}`}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ResponseDetails({ result, label, isPicked, onPick }: { result: CallResult | undefined; label: string; isPicked: (path: string) => boolean; onPick: (path: string) => void }) {
  const details = responseDetailPaths(result);
  if (details.length === 0) return null;
  return (
    <div className="json-tree cd-response-details" role="group" aria-label={label}>
      <p className="cd-lead small">Response details</p>
      {details.map((d) => {
        const picked = isPicked(d.path);
        return (
          <div key={d.path} className={`json-line ${picked ? "picked" : ""}`}>
            <span className="json-twisty" aria-hidden="true" />
            <button type="button" className="json-pick" onClick={() => onPick(d.path)} title={`${picked ? "Remove" : "Use"} ${d.path}`} data-path={d.path} aria-pressed={picked}>
              <span className="json-key">{d.path}</span>
              <span className="json-val kind-string">{d.preview}</span>
              {picked && (
                <span className="json-check" aria-hidden="true">
                  <CheckIcon size={11} />
                </span>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** Under a value that reads a list: which item it comes from, the path it takes, and what that reads in the sample. */
function ListChoice({ work, setWork, source, mapping, state, placeholder, call }: WorkProps & { source: ToolCall; mapping: PlaceholderMapping; state: SessionState; placeholder: string; call: ToolCall }) {
  const ref = mapping.call!.list!;
  const list = source.lists?.find((l) => l.id === ref.listId);
  const result = state.results[source.id];
  const items = list ? sampleItemsOf(source, list.id, result, work, state) : [];
  const setItem = (item: ListItemChoice | undefined) =>
    setWork((w) => ({
      ...w,
      calls: w.calls.map((c) => (c.id === call.id ? { ...c, mappings: { ...c.mappings, [placeholder]: { ...c.mappings[placeholder], call: { ...c.mappings[placeholder].call!, list: item ? { listId: ref.listId, item } : { listId: ref.listId } } } } } : c)),
    }));
  return (
    <div className="cd-list-choice">
      <p className="cd-lead small">
        Which {list ? list.name.toLowerCase() : "item"}?
      </p>
      {list ? (
        <ChoiceEditor ctx={{ tool: work, callId: source.id, items: items.slice(0, 1) }} listRule={list.choose} choice={ref.item} onChange={setItem} label={`${placeholder} from ${list.name}`} eachAllowed={!call.write && eachPlaceholders(call).every((p) => p === placeholder)} />
      ) : (
        <p className="small tone-bad">This list was removed. Pick the value again.</p>
      )}
      {ref.item?.kind === "each" && list && (
        <p className="small muted cd-each-note">
          {call.name} runs once for each {itemNoun(list)}, up to {MAX_EACH_ITEMS}, each time with that {itemNoun(list)}'s value. Show its answers as columns in a table of {list.name.toLowerCase()}. Other requests can't read from it yet, and an input or fixed text on this value is not used.
        </p>
      )}
      {ref.item?.kind !== "each" && list && !call.write && eachPlaceholders(call).some((p) => p !== placeholder) && <p className="small muted cd-each-note">Another value of {call.name} already runs it once per item. A request has at most one.</p>}
      <p className="cd-crumb">
        <RefBreadcrumb tool={work} call={source} list={ref} path={mapping.call!.path} />
      </p>
      <p className="cd-sample">
        <RefSample tool={work} call={source} state={state} path={mapping.call!.path} list={ref} />
      </p>
    </div>
  );
}

function sampleItemsOf(source: ToolCall, listId: string, result: CallResult | undefined, work: Tool, state: SessionState): unknown[] {
  if (!result || result.state !== "done") return [];
  const resolve = valueResolver(work, resolveInputs(work, state.inputs), state.results);
  return listItems(listSource(source, result, resolve), listId);
}

function rawSampleItemsOf(source: ToolCall, listId: string, result: CallResult | undefined, work: Tool, state: SessionState): unknown[] {
  if (!result || result.state !== "done") return [];
  const resolve = valueResolver(work, resolveInputs(work, state.inputs), state.results);
  return listItemsBeforeTransforms(listSource(source, result, resolve), listId);
}

// ---- 3. the fields ----

export function StepFields({ work, setWork, block, setBlock, call, state, onRunSample, onStop }: WorkProps & { block: ToolBlock; setBlock: (b: ToolBlock) => void; call: ToolCall; state: SessionState; onRunSample: () => void; onStop: () => void }) {
  const result = state.results[call.id];
  const resolve = valueResolver(work, resolveInputs(work, state.inputs), state.results);
  const sample = blockSample(block, call, result, resolve);
  const body = responseJson(result);
  const [path, setPath] = useState("");
  const [reveal, setReveal] = useState<{ path: string } | undefined>();
  const [addedTable, setAddedTable] = useState<{ blockId: string; title: string } | null>(null);
  const [fullPicker, setFullPicker] = useState(false);
  const secrets = useMemo(() => storedSecrets(), [result]);
  const mask = useMemo(() => (t: string) => maskSecrets(t, secrets), [secrets]);
  const pickingRow = state.pending.some((p) => p.callId === call.id);
  const table = block.type === "table";
  const canFullPicker = !table && result?.state === "done" && !!result.response && body.ok;
  const lists = result?.state === "done" ? listPathOptions(callBody(result)) : [];
  const single = isSingleField(block.type);
  const src = result?.state === "done" ? listSource(call, result, resolve) : null;
  // A list with steps hands on items the response does not hold (`count`, `key`), so they are offered as their own tree.
  const reshaped = src && !table && block.type !== "json" ? reshapedLists(call, src) : [];

  const toggleAskRow = (on: boolean) => {
    const json = result?.state === "done" ? callBody(result) : undefined;
    const list = lists[0] ?? "$";
    const row = Array.isArray(json) ? json[0] : (json as Record<string, unknown> | undefined)?.[list.replace(/^\$\./, "")];
    setWork(setPickRow(work, call.id, on ? { listPath: call.pickRow?.listPath ?? list, labelPath: call.pickRow?.labelPath ?? guessLabelPath(Array.isArray(row) ? row[0] : row) } : null));
  };

  return (
    <div className="cd-pane cd-fields">
      <div className="cd-fields-tree">
        <div className="cd-fields-mode-row">
          <p className="cd-lead">{table ? "Click values to use as columns" : single ? "Click the value to show" : block.type === "json" ? "Click a part of the response, or the top for all of it" : "Click the values to show"}</p>
          {canFullPicker && (
            <button type="button" className="link-btn small" onClick={() => setFullPicker((v) => !v)}>
              {fullPicker ? "Tree view" : "Full JSON"}
            </button>
          )}
        </div>
        {table && <p className="small muted">Columns are read from each row of the list. This is the first row.</p>}
        {fullPicker && canFullPicker && result?.response ? (
          <ValuePicker
            answer={result.response}
            mask={mask}
            use={{
              use: "page",
              add: (picked) => {
                const inList = toggleListEntry(work, block.id, sample, picked.path) ?? toggleListField(work, block.id, sample, picked.path);
                if (inList) setWork(inList);
                else setBlock(togglePath(block, picked.path, sample));
              },
            }}
          />
        ) : sample !== undefined ? (
          <JsonTree
            sample={sample}
            label="Sample response"
            rootLabel={table ? "Row" : "Whole response"}
            rootPickable={block.type === "json"}
            reveal={reveal}
            isPicked={(p) => (table || (block.type === "json" && p === "$") ? isPicked(block, p) : fieldIsPicked(call, block, sample, p))}
            onPick={(p) => {
              setReveal(undefined);
              const inList = table ? null : (toggleListEntry(work, block.id, sample, p) ?? toggleListField(work, block.id, sample, p));
              if (inList) setWork(inList);
              else setBlock(togglePath(block, p, sample));
            }}
          />
        ) : result && result.state !== "done" ? (
          <div className="cd-sample-help">
            <p className="small tone-warn">{result.message ?? result.error ?? "No response."}</p>
            <RunSampleButton className="secondary" onClick={onRunSample} disabled={state.running}>
              Run with sample again
            </RunSampleButton>
          </div>
        ) : state.running ? (
          <div className="cd-sample-help">
            <p className="small muted" role="status">
              {pickingRow ? "Waiting for you to pick a row. Pick one in the block page behind this dialog, or press Stop." : "Running with sample values…"}
            </p>
            <button className="secondary" onClick={onStop}>
              Stop
            </button>
          </div>
        ) : result?.state === "done" && !body.ok ? (
          <p className="small muted">{emptyMessage(body.reason)}. {table ? "A table needs a JSON list to read rows from." : "Only the response details below can be used."}</p>
        ) : result?.state === "done" && table ? (
          <p className="small muted">The response has no list to read rows from.</p>
        ) : (
          <div className="cd-sample-help">
            <p className="small muted">No sample response yet. Run with sample, then click the values you want.</p>
            <RunSampleButton className="secondary" onClick={onRunSample}>
              Run with sample
            </RunSampleButton>
          </div>
        )}
        {reshaped.map(({ list, item }) => (
          <div key={list.id} className="cd-reshaped">
            <p className="cd-lead">{list.name}, after its steps</p>
            <p className="small muted">Its first item. A value picked here is read from an item of {list.name}, as its rule says.</p>
            <JsonTree sample={item} label={`${list.name} after its steps`} rootLabel="First item" isPicked={(p) => reshapedKeyIsPicked(block, list.id, p)} onPick={(p) => setWork(toggleReshapedKey(work, block.id, list.id, p, item))} />
          </div>
        ))}
        {!table && result?.state === "done" && <ResponseDetails result={result} label="Response details" isPicked={(p) => isPicked(block, p)} onPick={(p) => setBlock(togglePath(block, p, sample))} />}
      </div>
      <div className="cd-fields-picked">
        <p className="cd-lead">{single ? "Showing" : `Showing ${block.fields.length === 0 ? "nothing yet" : block.fields.length === 1 ? "1 field" : `${block.fields.length} fields`}`}</p>
        {block.type === "json" && block.fields.length === 0 && <p className="small">The whole response.</p>}
        <ul className="cd-picked">
          {block.fields.map((f, i) => (
            <li key={`${i}:${f.callId ?? ""}:${f.path}`} className={f.list || hasShowAs(call, block, i, sample) ? "cd-picked-list" : undefined}>
              <code className="mono">{hasShowAs(call, block, i, sample) && f.list ? (call.lists?.find((l) => l.id === f.list!.listId)?.path ?? f.path) : f.path}</code>
              {f.callId !== undefined && <span className="muted small cd-picked-val">{work.calls.find((c) => c.id === f.callId)?.name ?? "a removed request"}: {formatFieldValue(sampleValue(perItemSample(state.results[f.callId]), f.path), f.format)}</span>}
              {sample !== undefined && !f.list && f.callId === undefined && <span className="muted small cd-picked-val">{formatFieldValue(sampleValue(sample, f.path), f.format)}</span>}
              <button type="button" className="icon-btn" aria-label={`Remove ${f.path}`} onClick={() => setBlock(removeField(block, i))}>
                <CloseIcon />
              </button>
              {hasShowAs(call, block, i, sample) ? (
                <ListEntryControls
                  work={work}
                  setWork={setWork}
                  block={block}
                  index={i}
                  call={call}
                  state={state}
                  sample={sample}
                  onReveal={(p) => setReveal({ path: p })}
                  onTableAdded={(blockId, title) => setAddedTable({ blockId, title })}
                />
              ) : (
                f.list && <FieldListChoice work={work} setWork={setWork} block={block} index={i} call={call} state={state} />
              )}
            </li>
          ))}
        </ul>
        {addedTable && work.blocks.some((b) => b.id === addedTable.blockId) && (
          <p className="small cd-table-added" role="status">
            Added a Table block{addedTable.title ? ` “${addedTable.title}”` : ""} next to this one.{" "}
            <button
              type="button"
              className="link-btn small"
              onClick={() => {
                setWork({ ...work, blocks: deleteBlock(work.blocks, addedTable.blockId) });
                setAddedTable(null);
              }}
            >
              Undo
            </button>
          </p>
        )}
        {usesFields(block.type) && (
          <form
            className="cd-add-path"
            onSubmit={(e) => {
              e.preventDefault();
              setWork(addTypedField(work, block.id, src, sample, path));
              setPath("");
            }}
          >
            <input type="text" className="mono" placeholder={single ? "$.status" : "Or type a path, e.g. $.account.id"} value={path} onChange={(e) => setPath(e.target.value)} aria-label="Type a path" spellCheck={false} />
            <button type="submit" className="secondary" disabled={!path.trim()}>
              {single ? "Use" : "Add"}
            </button>
          </form>
        )}
        {table && !call.pickRow && <TableList work={work} setWork={setWork} block={block} call={call} state={state} />}
        {table && !call.pickRow && block.listId !== undefined && <PerItemColumns work={work} block={block} setBlock={setBlock} call={call} state={state} onRunSample={onRunSample} />}
        {table && (
          <label className="check small">
            <input
              type="checkbox"
              checked={block.expandable === true}
              onChange={(e) =>
                setWork((w) => ({ ...w, blocks: w.blocks.map((b) => (b.id === block.id ? withExpandable(b, e.target.checked) : b)) }))
              }
            />
            Rows expand
            <span className="muted"> Each row opens to show its other fields and the lists inside it.</span>
          </label>
        )}
        {table && (call.pickRow || !call.lists?.length) && (
          <div className="cd-rows-setting">
            <label className="check">
              <input type="checkbox" checked={!!call.pickRow} onChange={(e) => toggleAskRow(e.target.checked)} />
              <span>Ask me to pick a row</span>
            </label>
            <p className="small muted">The lookup waits for you to choose one row; other requests can read fields from that row.</p>
            {call.pickRow && (
              <div className="cd-pickrow">
                <label className="field small">
                  List
                  <input type="text" className="mono" list="cd-lists" value={call.pickRow.listPath} placeholder="$.items or $" onChange={(e) => setWork(setPickRow(work, call.id, { ...call.pickRow!, listPath: e.target.value }))} spellCheck={false} />
                </label>
                <datalist id="cd-lists">
                  {lists.map((l) => (
                    <option key={l} value={l} />
                  ))}
                </datalist>
                <label className="field small">
                  Shown when choosing
                  <input type="text" className="mono" value={call.pickRow.labelPath} placeholder="$.name" onChange={(e) => setWork(setPickRow(work, call.id, { ...call.pickRow!, labelPath: e.target.value }))} spellCheck={false} />
                </label>
                <button type="button" className="secondary use-lists" onClick={() => setWork(convertPickRow(work, call.id))} title="Turns this into a list set to Ask me to pick. Everything that reads this call keeps giving the same values.">
                  Use lists instead
                </button>
              </div>
            )}
          </div>
        )}
        {result?.state === "done" && (
          <RunSampleButton className="link-btn small" onClick={onRunSample} disabled={state.running}>
            Run with sample again
          </RunSampleButton>
        )}
      </div>
    </div>
  );
}

/** The Fields step of a Chart block: the sample item to click, and the list the chart reads. */
function ChartFields({ work, setWork, block, setBlock, call, state, onRunSample, onStop }: WorkProps & { block: ToolBlock; setBlock: (b: ToolBlock) => void; call: ToolCall; state: SessionState; onRunSample: () => void; onStop: () => void }) {
  const result = state.results[call.id];
  const sample = blockSample(block, call, result, valueResolver(work, resolveInputs(work, state.inputs), state.results));
  const help =
    result && result.state !== "done" ? (
      <div className="cd-sample-help">
        <p className="small tone-warn">{result.message ?? result.error ?? "No response."}</p>
        <RunSampleButton className="secondary" onClick={onRunSample} disabled={state.running}>
          Run with sample again
        </RunSampleButton>
      </div>
    ) : state.running ? (
      <div className="cd-sample-help">
        <p className="small muted" role="status">
          Running with sample values…
        </p>
        <button className="secondary" onClick={onStop}>
          Stop
        </button>
      </div>
    ) : result?.state === "done" ? (
      <p className="small muted">The response has no list to read items from. A chart needs a JSON list.</p>
    ) : (
      <div className="cd-sample-help">
        <p className="small muted">No sample response yet. Run with sample, then click the values you want.</p>
        <RunSampleButton className="secondary" onClick={onRunSample}>
          Run with sample
        </RunSampleButton>
      </div>
    );
  return <StepChartFields block={block} setBlock={setBlock} sample={sample} sampleHelp={help} lists={!call.pickRow ? <TableList work={work} setWork={setWork} block={block} call={call} state={state} /> : null} />;
}

/** A table block's list: which list of the call it shows, and which item that list hands on. */
function TableList({ work, setWork, block, call, state }: WorkProps & { block: ToolBlock; call: ToolCall; state: SessionState }) {
  const result = state.results[call.id];
  const json = result?.state === "done" ? callBody(result) : undefined;
  const outline = listOutline(call, findLists(json));
  const chart = block.type === "chart";
  const listId = chart ? chartListId(block.chart) : block.listId;
  const list = listId !== undefined ? call.lists?.find((l) => l.id === listId) : undefined;
  const items = list ? sampleItemsOf(call, list.id, result, work, state) : [];
  const withList = (b: ToolBlock, id: string | undefined) => (chart ? setChartList(b, id) : withListId(b, id));
  const setBlockList = (id: string | undefined) =>
    setWork((w) => ({ ...w, blocks: w.blocks.map((b) => (b.id === block.id ? withList(b, id) : b)) }));
  const choose = (value: string) => {
    if (value === "") return setBlockList(undefined);
    if (value.startsWith("found:")) {
      const f = outline.suggestions.find((x) => x.path === value.slice(6));
      if (!f) return;
      setWork((w) => {
        const r = addFoundList(w, call.id, f);
        return r.list ? { ...r.tool, blocks: r.tool.blocks.map((b) => (b.id === block.id ? withList(b, r.list!.id) : b)) } : w;
      });
      return;
    }
    setBlockList(value);
  };
  if ((call.lists?.length ?? 0) === 0 && outline.suggestions.length === 0) return null;
  return (
    <div className="cd-table-list">
      <label className="field small">
        List
        <select value={listId !== undefined && list ? listId : ""} aria-label={`List this ${chart ? "chart" : "table"} shows`} onChange={(e) => choose(e.target.value)}>
          <option value="">First list in the response (as before)</option>
          {(call.lists ?? []).map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
          {outline.suggestions.map((f) => (
            <option key={f.path} value={`found:${f.path}`}>
              {f.name} ({f.size}) — add as a list
            </option>
          ))}
        </select>
      </label>
      {listId !== undefined && !list && <p className="small tone-bad">The list this {chart ? "chart" : "table"} showed was removed. Choose another.</p>}
      {list && (
        <div className="cd-list-rule">
          <span className="small muted">Item to use</span>
          <RuleEditor ctx={{ tool: work, callId: call.id, items: items.slice(0, 1) }} rule={list.choose} label={list.name} onChange={(choose) => setWork((w) => updateList(w, call.id, list.id, { choose }))} />
          <p className="small muted">Other values can read from the item this picks. Ask me to pick shows a radio button on each row in Use mode.</p>
        </div>
      )}
      {list && <TransformEditor steps={list.transforms ?? []} items={rawSampleItemsOf(call, list.id, result, work, state)} label={list.name} onChange={(steps) => setWork((w) => setListTransforms(w, call.id, list.id, steps))} />}
    </div>
  );
}

/** Columns of a table on a list that come from a request that runs once per item of that list ("Each item" in its Fill step). */
function PerItemColumns({ work, block, setBlock, call, state, onRunSample }: { work: Tool; block: ToolBlock; setBlock: (b: ToolBlock) => void; call: ToolCall; state: SessionState; onRunSample: () => void }) {
  const list = call.lists?.find((l) => l.id === block.listId);
  const per = perItemCallsFor(work, call.id, block.listId);
  if (!list) return null;
  if (per.length === 0) {
    return (
      <p className="small muted cd-per-item-hint">
        To add a column from another request for every {itemNoun(list)}, set a value of that request to <strong>Each item</strong> in its Fill step.
      </p>
    );
  }
  return (
    <div className="cd-per-item">
      {per.map((c) => {
        const result = state.results[c.id];
        const sample = perItemSample(result);
        return (
          <div key={c.id} className="cd-per-item-call">
            <p className="cd-lead small">
              Columns from <strong>{c.name}</strong>, one request per {itemNoun(list)}
            </p>
            {sample !== undefined ? (
              <JsonTree sample={sample} label={`Sample answer of ${c.name}`} rootLabel="Answer" rootPickable={false} isPicked={(p) => perItemColumnPicked(block, c.id, p)} onPick={(p) => setBlock(togglePerItemColumn(block, c.id, p, sample))} />
            ) : (
              <div className="cd-sample-help">
                <p className="small muted">{state.running ? "Running with sample values…" : result?.each ? "No item got a usable answer yet." : `No sample answer yet. Run with sample to see ${c.name}'s answer for the first item.`}</p>
                <RunSampleButton className="secondary" onClick={onRunSample} disabled={state.running}>
                  Run with sample
                </RunSampleButton>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function withExpandable(b: ToolBlock, on: boolean): ToolBlock {
  const copy = { ...b };
  if (on) copy.expandable = true;
  else delete copy.expandable;
  return copy;
}

function withListId(b: ToolBlock, listId: string | undefined): ToolBlock {
  const copy = { ...b };
  if (listId === undefined) delete copy.listId;
  else copy.listId = listId;
  return copy;
}

/** Under a field that sits in a list: which item it reads, the path it takes, and what that shows in the sample. */
function FieldListChoice({ work, setWork, block, index, call, state }: WorkProps & { block: ToolBlock; index: number; call: ToolCall; state: SessionState }) {
  const f = block.fields[index];
  const ref = f.list!;
  const list = call.lists?.find((l) => l.id === ref.listId);
  const result = state.results[call.id];
  const items = list ? sampleItemsOf(call, list.id, result, work, state) : [];
  const setItem = (item: ListItemChoice | undefined) =>
    setWork((w) => ({
      ...w,
      blocks: w.blocks.map((b) => (b.id === block.id ? updateField(b, index, { list: item ? { listId: ref.listId, item } : { listId: ref.listId } }) : b)),
    }));
  return (
    <div className="cd-list-choice">
      {list ? (
        <ChoiceEditor ctx={{ tool: work, callId: call.id, items: items.slice(0, 1) }} listRule={list.choose} choice={ref.item} onChange={setItem} label={`${f.label || f.path} from ${list.name}`} />
      ) : (
        <p className="small tone-bad">This list was removed. Pick the field again.</p>
      )}
      {list && <TransformEditor steps={list.transforms ?? []} items={rawSampleItemsOf(call, list.id, result, work, state)} label={list.name} onChange={(steps) => setWork((w) => setListTransforms(w, call.id, list.id, steps))} />}
      <p className="cd-crumb">
        <RefBreadcrumb tool={work} call={call} list={ref} path={f.path} />
      </p>
      <p className="cd-sample">
        <RefSample tool={work} call={call} state={state} path={f.path} list={ref} format={f.format} />
      </p>
    </div>
  );
}

// ---- 4. label and format ----

function StepFormat({ work, block, setBlock, call, state }: { work: Tool; block: ToolBlock; setBlock: (b: ToolBlock) => void; call: ToolCall | undefined; state: SessionState }) {
  const resolve = valueResolver(work, resolveInputs(work, state.inputs), state.results);
  const sample = blockSample(block, call, call ? state.results[call.id] : undefined, resolve);
  const valueOf = (f: BlockField) =>
    f.callId !== undefined ? formatFieldValue(sampleValue(perItemSample(state.results[f.callId]), f.path), f.format) : f.list ? (sampleOfRef(work, call, state, f.path, f.list, f.format)?.text ?? "") : formatFieldValue(sampleValue(sample, f.path), f.format);
  const callName = work.calls.find((c) => c.id === block.callId)?.name;
  const action = block.type === "action";
  return (
    <div className="cd-pane">
      <label className="field">
        {action ? "Button text" : "Block title"}
        <input type="text" value={block.title} placeholder={callName ?? ""} onChange={(e) => setBlock({ ...block, title: e.target.value })} />
      </label>
      {action && (
        <label className="field">
          Confirm text (optional)
          <input type="text" value={block.text ?? ""} placeholder="Suspend this subscriber?" onChange={(e) => setBlock({ ...block, text: e.target.value })} />
          <span className="small muted">Asked before the button sends. An environment with a colour, or marked as production, asks even without text. Settings can turn off the production question.</span>
        </label>
      )}
      {block.type === "json" && <p className="small muted">A JSON block shows the response as it came. There is nothing to format.</p>}
      {block.type === "image" && <p className="small muted">An Image block shows the image the request returns (a response whose Content-Type is image/…).</p>}
      {block.type === "text" && <TextPattern block={block} setBlock={setBlock} result={call ? state.results[call.id] : undefined} />}
      {block.type === "number" && (
        <label className="field">
          Unit
          <input type="text" value={block.text ?? ""} placeholder="USD, GB, days…" onChange={(e) => setBlock({ ...block, text: e.target.value })} />
        </label>
      )}
      {usesFields(block.type) && block.type !== "json" && (
        <>
          {block.fields.length === 0 && <p className="muted">No fields picked yet. Go back to Fields and click the values to show.</p>}
          <ul className="cd-format">
            {block.fields.map((f, i) => (
              <FieldRow key={`${i}:${f.callId ?? ""}:${f.path}`} f={f} i={i} count={block.fields.length} sample={f.callId !== undefined ? perItemSample(state.results[f.callId]) : sample} value={valueOf(f)} block={block} setBlock={setBlock} from={f.callId !== undefined ? (work.calls.find((c) => c.id === f.callId)?.name ?? "a removed request") : undefined} />
            ))}
          </ul>
        </>
      )}
      {block.type === "status" && <ColourMapEditor block={block} setBlock={setBlock} sample={sample} />}
      {block.type === "chart" && <StepChartLabels block={block} setBlock={setBlock} sample={sample} />}
    </div>
  );
}

/** How long typing in the pattern has to pause before it is tried on the sample. */
const PATTERN_PREVIEW_DELAY_MS = 300;

function TextPattern({ block, setBlock, result }: { block: ToolBlock; setBlock: (b: ToolBlock) => void; result: CallResult | undefined }) {
  const found = useResponseText(result, block.pattern, PATTERN_PREVIEW_DELAY_MS);
  const shown = result ? found : undefined;
  return (
    <label className="field">
      Pattern (optional)
      <input type="text" className="mono" value={block.pattern ?? ""} placeholder="Order (\d+) shipped" onChange={(e) => setBlock({ ...block, pattern: e.target.value })} spellCheck={false} />
      <span className="small muted">A regular expression; ^ and $ match at each line. The block shows its first match, or the part in its first ( ) when it has one. Empty shows the whole response.</span>
      {shown === null && (
        <span className="small muted" role="status">
          Trying the pattern…
        </span>
      )}
      {shown && (
        <span className={`small ${shown.ok ? "" : "tone-warn"}`} role="status">
          {shown.ok ? `Shows: ${String(shown.value).slice(0, 200)}` : emptyMessage(shown.reason)}
        </span>
      )}
    </label>
  );
}

function FieldRow({ f, i, count, sample, value, block, setBlock, from }: { f: BlockField; i: number; count: number; sample: unknown; value: string; block: ToolBlock; setBlock: (b: ToolBlock) => void; from?: string }) {
  const column = block.type === "table";
  return (
    <li className="cd-format-row">
      <div className="cd-format-main">
        <input type="text" value={f.label} aria-label={`${column ? "Column heading" : "Label"} for ${f.path}`} placeholder={f.path} onChange={(e) => setBlock(updateField(block, i, { label: e.target.value }))} />
        <select value={f.format} aria-label={`Format of ${f.path}`} onChange={(e) => setBlock(updateField(block, i, { format: e.target.value as FieldFormat }))}>
          {FIELD_FORMATS.map((fm) => (
            <option key={fm} value={fm}>
              {FORMAT_LABELS[fm]}
            </option>
          ))}
        </select>
        {count > 1 && (
          <span className="cd-move">
            <button type="button" className="icon-btn" disabled={i === 0} aria-label={`Move ${f.label || f.path} up`} onClick={() => setBlock(moveField(block, i, i - 1))}>
              <ArrowUpIcon />
            </button>
            <button type="button" className="icon-btn" disabled={i === count - 1} aria-label={`Move ${f.label || f.path} down`} onClick={() => setBlock(moveField(block, i, i + 1))}>
              <ArrowDownIcon />
            </button>
          </span>
        )}
      </div>
      <div className="cd-format-hint small muted">
        {from !== undefined && <span>{from}: </span>}
        <code className="mono">{f.path}</code>
        {sample !== undefined && <span> shows {value}</span>}
      </div>
      {column && (
        <label className="check small cd-column-show">
          <input type="checkbox" checked={f.hidden !== true} disabled={f.hidden !== true && block.fields.filter((x) => x.hidden !== true).length <= 1} onChange={(e) => setBlock(setFieldHidden(block, i, !e.target.checked))} />
          Show this column
          <span className="muted"> Hidden columns stay here and are left out of the table. An expanded row still shows the value.</span>
        </label>
      )}
      {f.list?.item?.kind !== "rows" && blockTakesRules(block.type) && <FormatRulesEditor rules={f.rules ?? []} onChange={(next) => setBlock(setFieldRules(block, i, next))} name={f.label || f.path} />}
      {f.list?.item?.kind === "rows" && <RowsColumnFormat f={f} i={i} block={block} setBlock={setBlock} />}
    </li>
  );
}

/** The columns of a field shown as a table: a label and a format for each, like other fields. */
function RowsColumnFormat({ f, i, block, setBlock }: { f: BlockField; i: number; block: ToolBlock; setBlock: (b: ToolBlock) => void }) {
  const item = f.list?.item;
  if (!f.list || item?.kind !== "rows") return null;
  const change = (at: number, patch: Partial<RowsColumn>) => setBlock(updateField(block, i, { list: { listId: f.list!.listId, item: { ...item, columns: item.columns.map((c, j) => (j === at ? { ...c, ...patch } : c)) } } }));
  return (
    <ul className="cd-format cd-format-columns" aria-label={`Columns of ${f.label || f.path}`}>
      {item.columns.map((c, j) => (
        <li key={`${j}:${c.path}`} className="cd-format-row">
          <div className="cd-format-main">
            <input type="text" value={c.label} aria-label={`Column heading for ${c.path}`} placeholder={c.path === "$" ? "Value" : c.path} onChange={(e) => change(j, { label: e.target.value })} />
            <select value={c.format} aria-label={`Format of column ${c.path}`} onChange={(e) => change(j, { format: e.target.value as FieldFormat })}>
              {FIELD_FORMATS.map((fm) => (
                <option key={fm} value={fm}>
                  {FORMAT_LABELS[fm]}
                </option>
              ))}
            </select>
          </div>
          <div className="cd-format-hint small muted">
            <code className="mono">{c.path}</code>
          </div>
        </li>
      ))}
    </ul>
  );
}

function ColourMapEditor({ block, setBlock, sample }: { block: ToolBlock; setBlock: (b: ToolBlock) => void; sample: unknown }) {
  // Rows being typed (still empty) are kept here; the block's text only holds finished lines.
  const [rows, setRows] = useState(() => colourEntries(block.text));
  const commit = (next: typeof rows) => {
    setRows(next);
    setBlock({ ...block, text: colourMapText(next) });
  };
  const current = block.fields[0] ? sampleValue(sample, block.fields[0].path) : undefined;
  const suggestion = current !== undefined && current !== null && typeof current !== "object" ? String(current) : "";
  return (
    <fieldset className="cd-colours">
      <legend>Colours</legend>
      <p className="small muted">Each value the status can have, and the colour of its badge. Anything not listed is grey.</p>
      {rows.map((r, i) => (
        <div key={i} className="cd-colour-row">
          <input type="text" value={r.value} placeholder="active" aria-label="Status value" onChange={(e) => commit(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
          <select value={r.colour} aria-label={`Colour for ${r.value || "value"}`} onChange={(e) => commit(rows.map((x, j) => (j === i ? { ...x, colour: e.target.value as BadgeColour } : x)))}>
            {BADGE_COLOURS.map((c) => (
              <option key={c} value={c}>
                {c[0].toUpperCase() + c.slice(1)}
              </option>
            ))}
          </select>
          <span className={`tool-badge badge-${r.colour}`}>{r.value || "…"}</span>
          <button type="button" className="icon-btn" aria-label={`Remove ${r.value || "value"}`} onClick={() => commit(rows.filter((_, j) => j !== i))}>
            <CloseIcon />
          </button>
        </div>
      ))}
      <div className="cd-colour-add">
        <button type="button" className="secondary" onClick={() => setRows([...rows, { value: "", colour: "green" }])}>
          Add a value
        </button>
        {suggestion && !rows.some((r) => r.value.toLowerCase() === suggestion.toLowerCase()) && (
          <button type="button" className="link-btn small" onClick={() => commit([...rows, { value: suggestion, colour: "green" }])}>
            Add “{suggestion}” from the sample
          </button>
        )}
      </div>
    </fieldset>
  );
}

// ---- input and note blocks ----

function StepInput({ work, setWork, block, setBlock }: WorkProps & { block: ToolBlock; setBlock: (b: ToolBlock) => void }) {
  const createInput = () => {
    const name = uniqueName("input", work.inputs.map((i) => i.name));
    setWork({ ...work, inputs: [...work.inputs, { name, label: name, kind: "text" }], blocks: work.blocks.map((b) => (b.id === block.id ? { ...b, inputName: name } : b)) });
  };
  return (
    <div className="cd-pane">
      <label className="field">
        Which input does this box edit?
        <select value={block.inputName ?? ""} onChange={(e) => (e.target.value === "__new" ? createInput() : setBlock({ ...block, inputName: e.target.value || undefined }))}>
          <option value="">(choose an input)</option>
          {work.inputs.map((i) => (
            <option key={i.name} value={i.name}>
              {i.label || i.name}
            </option>
          ))}
          <option value="__new">New input…</option>
        </select>
      </label>
      <label className="field">
        Heading (optional)
        <input type="text" value={block.title} onChange={(e) => setBlock({ ...block, title: e.target.value })} />
      </label>
      <p className="small muted">Name, label, dropdown choices and default are edited in the tool's Settings.</p>
    </div>
  );
}

function StepNote({ block, setBlock }: { block: ToolBlock; setBlock: (b: ToolBlock) => void }) {
  return (
    <div className="cd-pane">
      <label className="field">
        Heading (optional)
        <input type="text" value={block.title} onChange={(e) => setBlock({ ...block, title: e.target.value })} autoFocus />
      </label>
      <label className="field">
        Text
        <textarea rows={5} value={block.text ?? ""} onChange={(e) => setBlock({ ...block, text: e.target.value })} />
      </label>
    </div>
  );
}
