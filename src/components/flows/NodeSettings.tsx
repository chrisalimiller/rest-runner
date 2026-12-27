import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useExitTransition } from "../useExitTransition";
import "../panelsSidebarMotion.css";
import { checkCsvFile, parseCsv } from "../../lib/csv";
import { CONDITION_SOURCE_LABELS, OPS_FOR_CONDITION } from "../../lib/flows/conditions";
import { formatMs, NODE_TYPE_LABELS, nodeLabel } from "../../lib/flows/flows";
import { NumberField, RetryEditor } from "../testing/RetryEditor";
import type { FlowItems } from "../../lib/flows/items";
import { nextDueAfter, scheduleProblem, WEEKDAY_NAMES, type Schedule, type ScheduleState } from "../../lib/flows/schedule";
import type { ConditionSource, Flow, FlowCondition, FlowNode, LoopNode, RunRequestNode, ScheduleNode } from "../../lib/flows/types";
import { loopRowIndices, withLoopRows } from "../../lib/flows/loopRows";
import { loopCaptureSourceIds } from "../../lib/flows/progress";
import {
  addKeep,
  addPickedKeep,
  addTake,
  checkKeepPath,
  checkValueName,
  flowAvailableVars,
  MAX_FLOW_KEEPS,
  MAX_FLOW_KEEP_PATH,
  MAX_FLOW_TAKES,
  MAX_FLOW_VALUE_NAME,
  removeKeep,
  removeTake,
  takeNameSuggestions,
  updateKeep,
  updateTake,
} from "../../lib/flows/values";
import { CaptureEditor, type CaptureSample } from "../CaptureEditor";
import { parseSample, type CaptureRule } from "../../lib/capture";
import { getFlowRun, listFlowRuns } from "../../lib/flows/flowRunStore";
import { loopColumnUsage } from "../../lib/flows/loopSettings";
import type { Vars } from "../../lib/template";
import { editStep } from "../../lib/flows/flowView";
import { takePick, type RowStatus } from "../../lib/rowSelection";
import { PlaceholderInput } from "../PlaceholderInput";
import { PresetField } from "../PresetField";
import { RowPicker } from "../RowPicker";
import { ValuePicker } from "../picker/ValuePicker";
import type { FlowProblem } from "../../lib/flows/validate";
import { OP_LABELS, opNeedsValue } from "../../lib/testing/assertions";
import type { Assertion } from "../../lib/testing/types";
import { assertionResults, type AssertionResult } from "../../lib/testing/caseStatus";
import type { CaseResult } from "../../lib/testing/types";
import { AssertionEditor } from "../testing/AssertionEditor";
import { useEscape } from "../useEscape";
import { EnvPicker } from "../shell/EnvPicker";
import type { Environment } from "../../lib/environments";
import { scheduleEnvironment, scheduleEnvironmentText } from "../../lib/flows/scheduleEnv";
import { maskSecrets, storedSecrets } from "../../lib/secrets";
import { CloseIcon } from "../shell/Icons";
import { formatDateTime, formatWeekday } from "../../lib/format";

const NO_STATUSES: ReadonlyMap<number, RowStatus> = new Map();

interface Props {
  node: FlowNode;
  /** The flow the step is in, to see which Run request steps sit inside a Loop. */
  flow: Flow;
  envVars: Vars;
  items: FlowItems;
  problems: FlowProblem[];
  /** What the scheduler remembers about this Schedule step, if it is one. */
  scheduleState?: ScheduleState;
  /** Environments to pick from, and the one the Flows top bar shows (what an unpinned schedule follows). */
  environments: Environment[];
  appEnvironmentId: string | null;
  /** Run request steps: the call this step made in the run being shown, for the Last result column. */
  lastCall?: CaseResult | null;
  onChange: (node: FlowNode) => void;
  onDelete: () => void;
  onClose: () => void;
  /** Run suite / Run case steps: open this suite (and case). */
  onOpenSuite?: (suiteId: string, caseId?: string) => void;
  /** Run request steps: open this saved request. */
  onOpenRequest?: (requestId: string) => void;
  /** The flow is running: show the settings but do not let them change. */
  locked?: boolean;
}

const SOURCES = Object.keys(CONDITION_SOURCE_LABELS) as ConditionSource[];

const PROPERTY_HINT: Partial<Record<ConditionSource, string>> = {
  header: "Header name, e.g. Content-Type",
  json: "Path, e.g. $.data[0].id",
  variable: "Variable name, e.g. token",
};

const EXPECTED_HINT: Partial<Record<ConditionSource, string>> = {
  status: "200 or 2xx",
  time: "500",
  size: "1024",
  "last-result": "passed or failed",
};

/** Keep values from a Run request step's JSON answer as flow variables, with the shared value picker. */
function KeepsEditor({
  node,
  lastCall,
  locked,
  onChange,
}: {
  node: RunRequestNode;
  lastCall?: CaseResult | null;
  locked: boolean;
  onChange: (n: RunRequestNode) => void;
}) {
  const keeps = node.keeps ?? [];
  const [pickerOpen, setPickerOpen] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<{ kind: "path" | "remove" | "add"; index: number } | null>(null);

  const secrets = storedSecrets();
  const secretKey = secrets.join("\0");
  const mask = useMemo(() => (text: string) => maskSecrets(text, secrets), [secretKey]);

  const matchingCall = lastCall && (!node.requestId || lastCall.caseId === node.requestId) ? lastCall : null;
  const answer = matchingCall?.outcome?.ok ? matchingCall.outcome.response : null;
  const noAnswerReason = matchingCall && !matchingCall.outcome?.ok
    ? "The last run got no answer for this step, so no value can be picked. Run the flow again or type a path."
    : "No saved answer for this step yet. Run the flow once to choose a value, or type a path.";

  const nameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const k of keeps) {
      const n = k.name.trim();
      if (n) counts.set(n, (counts.get(n) ?? 0) + 1);
    }
    return counts;
  }, [keeps]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if (target.kind === "add") {
      addBtnRef.current?.focus();
      return;
    }
    const items = listRef.current?.querySelectorAll<HTMLLIElement>(":scope > li");
    if (!items || items.length === 0) {
      addBtnRef.current?.focus();
      return;
    }
    const row = items[Math.min(target.index, items.length - 1)];
    const el = row?.querySelector<HTMLElement>(target.kind === "path" ? "[data-keep-path]" : "[data-keep-remove]");
    el?.focus();
  }, [keeps.length]);

  const handleAdd = () => {
    pendingFocus.current = { kind: "path", index: keeps.length };
    onChange(addKeep(node));
  };

  const handleRemove = (id: string, index: number) => {
    pendingFocus.current = keeps.length <= 1 ? { kind: "add", index: 0 } : { kind: "remove", index: Math.min(index, keeps.length - 2) };
    onChange(removeKeep(node, id));
  };

  return (
    <fieldset className="flow-fieldset">
      <legend className="section-title">Keep</legend>
      {keeps.length > 0 && (
        <ul ref={listRef} className="flow-values-list">
          {keeps.map((k, i) => {
            const name = k.name.trim();
            const label = name || String(i + 1);
            const pathInvalid = checkKeepPath(k.path) !== null;
            const nameInvalid = checkValueName(k.name) !== null || (name !== "" && (nameCounts.get(name) ?? 0) > 1);
            return (
              <li key={k.id} className="flow-value-row">
                <div className="flow-value-row-head">
                  <label className="flow-value-field">
                    <span>Path</span>
                    <input
                      className="mono"
                      data-keep-path=""
                      value={k.path}
                      maxLength={MAX_FLOW_KEEP_PATH}
                      placeholder="$.json.city"
                      aria-label={`Path for kept value ${i + 1}`}
                      aria-invalid={pathInvalid}
                      title={k.path || undefined}
                      spellCheck={false}
                      onChange={(e) => onChange(updateKeep(node, k.id, { path: e.target.value }))}
                    />
                  </label>
                  <button
                    type="button"
                    className="icon-btn flow-value-remove"
                    data-keep-remove=""
                    aria-label={`Remove kept value ${label}`}
                    title="Remove"
                    onClick={() => handleRemove(k.id, i)}
                  >
                    <CloseIcon />
                  </button>
                </div>
                <label className="flow-value-field">
                  <span>Variable</span>
                  <input
                    className="mono"
                    value={k.name}
                    maxLength={MAX_FLOW_VALUE_NAME}
                    placeholder="city"
                    aria-label={`Variable name for kept value ${i + 1}`}
                    aria-invalid={nameInvalid}
                    title={k.name || undefined}
                    spellCheck={false}
                    onChange={(e) => onChange(updateKeep(node, k.id, { name: e.target.value }))}
                  />
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flow-values-actions">
        <button ref={addBtnRef} type="button" className="secondary" disabled={locked || keeps.length >= MAX_FLOW_KEEPS} onClick={handleAdd}>
          {keeps.length >= MAX_FLOW_KEEPS ? `At most ${MAX_FLOW_KEEPS} kept values` : "Add kept value"}
        </button>
        {answer && (
          <button type="button" className="secondary" disabled={locked} aria-expanded={pickerOpen} onClick={() => setPickerOpen((o) => !o)}>
            {pickerOpen ? "Hide answer" : "Choose from answer"}
          </button>
        )}
      </div>
      {!answer && (
        <p className="muted small flow-value-reason" role="status">
          {noAnswerReason}
        </p>
      )}
      {answer && pickerOpen && (
        <div className="flow-value-picker">
          <ValuePicker
            key={`${node.id}-${matchingCall?.startedAt ?? ""}`}
            answer={answer}
            use={{
              use: "variable",
              add: (picked, suggestedName) => {
                onChange(addPickedKeep(node, picked.path, suggestedName));
              },
            }}
            mask={mask}
            blocked={(path) => {
              const list = node.keeps ?? [];
              const hasBlank = list.some((k) => k.path.trim() === "" && k.name.trim() === "");
              if (!hasBlank && list.length >= MAX_FLOW_KEEPS) return `At most ${MAX_FLOW_KEEPS} values can be kept on one step.`;
              if (list.some((k) => k.path.trim() === path)) return "Already kept.";
              return null;
            }}
          />
        </div>
      )}
      <p className="muted small">Save values from the JSON answer as flow variables for later steps, read as {"{{name}}"}. A missing value fails the step.</p>
    </fieldset>
  );
}

/** Set placeholder values for this single Run request step only, without leaking to later steps. */
function TakesEditor({
  node,
  flow,
  items,
  envVars,
  locked,
  onChange,
}: {
  node: RunRequestNode;
  flow: Flow;
  items: FlowItems;
  envVars: Vars;
  locked: boolean;
  onChange: (n: RunRequestNode) => void;
}) {
  const takes = node.takes ?? [];
  const uid = useId();
  const nameListId = `${uid}-take-names`;
  const valueListId = `${uid}-take-values`;
  const listRef = useRef<HTMLUListElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<{ kind: "name" | "remove" | "add"; index: number } | null>(null);

  const nameSuggestions = useMemo(() => takeNameSuggestions(node, items), [node.requestId, node.assertions, items]);
  const available = useMemo(() => flowAvailableVars(flow, node.id, items, envVars), [flow, node.id, items, envVars]);
  const valueSuggestions = useMemo(() => available.names.map((n) => `{{${n}}}`), [available.names]);

  const nameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of takes) {
      const n = t.name.trim();
      if (n) counts.set(n, (counts.get(n) ?? 0) + 1);
    }
    return counts;
  }, [takes]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if (target.kind === "add") {
      addBtnRef.current?.focus();
      return;
    }
    const rows = listRef.current?.querySelectorAll<HTMLLIElement>(":scope > li");
    if (!rows || rows.length === 0) {
      addBtnRef.current?.focus();
      return;
    }
    const row = rows[Math.min(target.index, rows.length - 1)];
    const el = row?.querySelector<HTMLElement>(target.kind === "name" ? "[data-take-name]" : "[data-take-remove]");
    el?.focus();
  }, [takes.length]);

  const handleAdd = () => {
    pendingFocus.current = { kind: "name", index: takes.length };
    onChange(addTake(node));
  };

  const handleRemove = (index: number) => {
    pendingFocus.current = takes.length <= 1 ? { kind: "add", index: 0 } : { kind: "remove", index: Math.min(index, takes.length - 2) };
    onChange(removeTake(node, index));
  };

  return (
    <fieldset className="flow-fieldset">
      <legend className="section-title">Set for this step</legend>
      {takes.length > 0 && (
        <ul ref={listRef} className="flow-values-list">
          {takes.map((t, i) => {
            const name = t.name.trim();
            const label = name || String(i + 1);
            const nameInvalid = checkValueName(t.name) !== null || (name !== "" && (nameCounts.get(name) ?? 0) > 1);
            return (
              <li key={i} className="flow-value-row">
                <div className="flow-value-row-head">
                  <label className="flow-value-field">
                    <span>Name</span>
                    <input
                      className="mono"
                      data-take-name=""
                      list={nameListId}
                      value={t.name}
                      maxLength={MAX_FLOW_VALUE_NAME}
                      placeholder={nameSuggestions[0] ?? "name"}
                      aria-label={`Variable name for step value ${i + 1}`}
                      aria-invalid={nameInvalid}
                      title={t.name || undefined}
                      spellCheck={false}
                      onChange={(e) => onChange(updateTake(node, i, { name: e.target.value }))}
                    />
                  </label>
                  <button
                    type="button"
                    className="icon-btn flow-value-remove"
                    data-take-remove=""
                    aria-label={`Remove step value ${label}`}
                    title="Remove"
                    onClick={() => handleRemove(i)}
                  >
                    <CloseIcon />
                  </button>
                </div>
                <label className="flow-value-field">
                  <span>Value</span>
                  <PlaceholderInput
                    className="mono"
                    list={valueListId}
                    value={t.value}
                    vars={available.vars}
                    placeholder={valueSuggestions[0] ?? "Value or {{variable}}"}
                    aria-label={`Value for ${name || `step value ${i + 1}`}`}
                    title={t.value || undefined}
                    spellCheck={false}
                    onChange={(value) => onChange(updateTake(node, i, { value }))}
                  />
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flow-values-actions">
        <button ref={addBtnRef} type="button" className="secondary" disabled={locked || takes.length >= MAX_FLOW_TAKES} onClick={handleAdd}>
          {takes.length >= MAX_FLOW_TAKES ? `At most ${MAX_FLOW_TAKES} step values` : "Add step value"}
        </button>
      </div>
      <datalist id={nameListId}>
        {nameSuggestions.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <datalist id={valueListId}>
        {valueSuggestions.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
      <p className="muted small">Fills {"{{placeholders}}"} for this step only. Values can use {"{{variables}}"} and do not carry to later steps.</p>
    </fieldset>
  );
}

/** No-code checks on a Run request step, with the value each one saw in the latest run. */
function ChecksEditor({ assertions, lastCall, onChange }: { assertions: Assertion[]; lastCall?: CaseResult | null; onChange: (a: Assertion[]) => void }) {
  const [results, setResults] = useState<Map<string, AssertionResult>>(new Map());
  useEffect(() => {
    const controller = new AbortController();
    setResults(new Map());
    void assertionResults(assertions, lastCall ?? null, controller.signal).then((next) => {
      if (!controller.signal.aborted) setResults(next);
    });
    return () => controller.abort();
  }, [assertions, lastCall]);
  return (
    <fieldset className="flow-fieldset">
      <legend className="section-title">Checks</legend>
      <AssertionEditor unit="step" assertions={assertions} onChange={onChange} results={results} />
      <p className="muted small">The step fails when an enabled check does. A status code check replaces the 4xx/5xx checkbox.</p>
    </fieldset>
  );
}

function ConditionEditor({ condition, onChange }: { condition: FlowCondition; onChange: (c: FlowCondition) => void }) {
  const set = (patch: Partial<FlowCondition>) => {
    const next = { ...condition, ...patch };
    if (patch.source && !OPS_FOR_CONDITION[patch.source].includes(next.op)) next.op = OPS_FOR_CONDITION[patch.source][0];
    if (patch.source === "last-result") next.expected = "passed";
    onChange(next);
  };
  return (
    <fieldset className="flow-fieldset">
      <legend className="section-title">Condition</legend>
      <label className="flow-field">
        <span>Check</span>
        <select value={condition.source} onChange={(e) => set({ source: e.target.value as ConditionSource })}>
          {SOURCES.map((s) => (
            <option key={s} value={s}>
              {CONDITION_SOURCE_LABELS[s]}
            </option>
          ))}
        </select>
      </label>
      {PROPERTY_HINT[condition.source] && (
        <label className="flow-field">
          <span>{condition.source === "variable" ? "Variable" : condition.source === "header" ? "Header" : "Path"}</span>
          <input value={condition.property} onChange={(e) => set({ property: e.target.value })} placeholder={PROPERTY_HINT[condition.source]} spellCheck={false} />
        </label>
      )}
      <label className="flow-field">
        <span>Condition</span>
        <select value={condition.op} onChange={(e) => set({ op: e.target.value as FlowCondition["op"] })}>
          {OPS_FOR_CONDITION[condition.source].map((op) => (
            <option key={op} value={op}>
              {OP_LABELS[op]}
            </option>
          ))}
        </select>
      </label>
      {opNeedsValue(condition.op) &&
        (condition.source === "last-result" ? (
          <label className="flow-field">
            <span>Value</span>
            <select value={condition.expected === "failed" ? "failed" : "passed"} onChange={(e) => set({ expected: e.target.value })}>
              <option value="passed">passed</option>
              <option value="failed">failed</option>
            </select>
          </label>
        ) : (
          <label className="flow-field">
            <span>Value</span>
            <input value={condition.expected} onChange={(e) => set({ expected: e.target.value })} placeholder={EXPECTED_HINT[condition.source] ?? "Value or {{variable}}"} spellCheck={false} />
          </label>
        ))}
      <p className="muted small">
        {condition.source === "variable"
          ? "Reads a flow variable, or an environment variable with that name."
          : condition.source === "last-result"
            ? "Whether the last Run step before this one passed or failed."
            : "Reads the response of the last Run step that got one. With nothing to check yet, the condition is false."}
      </p>
    </fieldset>
  );
}

/** A select over saved requests, with a search box when there are many. */
function RequestSelect({ items, value, onChange }: { items: FlowItems; value: string; onChange: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () => items.requests.filter((r) => r.id === value || !q || `${r.path.join(" ")} ${r.request.method} ${r.request.url}`.toLowerCase().includes(q)),
    [items.requests, q, value],
  );
  if (items.requests.length === 0) return <p className="muted small">No saved requests yet. Save one in the Library first.</p>;
  return (
    <>
      {items.requests.length > 8 && <input type="search" className="search" placeholder="Search name, folder or URL" value={query} onChange={(e) => setQuery(e.target.value)} />}
      <label className="flow-field">
        <span>Request</span>
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Pick a saved request…</option>
          {shown.map((r) => (
            <option key={r.id} value={r.id}>
              {r.isExample ? "Example: " : ""}
              {r.path.join(" › ")} ({r.request.method})
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

/** Loop over CSV: load a file; the rows and columns are shown. */
function LoopEditor({ node, flow, items, envVars, locked, onChange }: { node: LoopNode; flow: Flow; items: FlowItems; envVars: Vars; locked: boolean; onChange: (n: LoopNode) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const csv = useMemo(() => (node.data ? parseCsv(node.data.text) : null), [node.data?.text]);
  const selected = useMemo(() => new Set(node.data && csv ? loopRowIndices(node.data, csv.rows.length) : []), [node.data, csv]);
  const usage = useMemo(() => (node.data ? loopColumnUsage(flow, node, items, envVars) : null), [flow, node, items, envVars]);
  const captureSources = useMemo(() => loopCaptureSourceIds(flow, node.id).map((id) => ({ id, label: nodeLabel(flow.nodes.find((n) => n.id === id)!, items.suites, items.findRequest) })), [flow, node.id, items]);
  const loadCaptureSample = async (rule: CaptureRule): Promise<CaptureSample> => {
    const source = flow.nodes.find((step) => step.id === rule.sourceNodeId);
    if (source?.type === "run-request") {
      const summaries = (await listFlowRuns()).filter((run) => run.flowId === flow.id);
      for (const summary of summaries.slice(0, 3)) {
        const run = await getFlowRun(summary.id);
        if (!run?.flow.nodes.some((step) => step.id === source.id && step.type === "run-request" && step.requestId === source.requestId)) continue;
        for (const step of run.stepList) {
          if (step.nodeId !== source.id) continue;
          const outcome = step.child?.results.find((result) => result.outcome?.ok)?.outcome;
          if (!outcome?.ok) continue;
          const sample = parseSample(outcome.response);
          if (sample.ok) return { ...sample, from: `Saved response from ${step.label}.` };
        }
      }
    }
    return { ok: false, reason: "No usable saved response for this step yet. Type the path or run the flow once." };
  };
  const setData = (patch: Partial<NonNullable<LoopNode["data"]>>) => node.data && onChange({ ...node, data: { ...node.data, ...patch } });
  const pick = () => takePick(`loop-data:${flow.id}:${node.id}`);
  const load = async (file: File) => {
    setError(null);
    const isLatest = pick();
    const text = await file.text();
    if (!isLatest()) return;
    const problem = checkCsvFile(file.name, text);
    if (problem) {
      setError(problem);
      return;
    }
    if (parseCsv(text).headers.length === 0) {
      setError(`${file.name} has no header row.`);
      return;
    }
    if (text.length > MAX_LOOP_CSV) setError(`${file.name} is large and may not fit in local storage with your other flows.`);
    // A new file starts with every row selected, but keeps the delay and stop settings.
    // The step can have changed while the file was read, or its settings can be closed.
    editStep(flow.id, node.id, (now) => (now.type === "loop" ? { ...now, data: { name: file.name, text, ...(now.data?.delayMs ? { delayMs: now.data.delayMs } : {}), ...(now.data?.stopOnFail ? { stopOnFail: true } : {}) } } : now));
  };
  return (
    <fieldset className="flow-fieldset">
      <legend className="section-title">CSV data</legend>
      {csv && node.data ? (
        <p className="small">
          <strong>{node.data.name}</strong>: {csv.rows.length} row{csv.rows.length === 1 ? "" : "s"}, columns{" "}
          <span className="mono">{csv.headers.map((h) => `{{${h}}}`).join(" ")}</span>
        </p>
      ) : (
        <p className="muted small">No CSV loaded yet.</p>
      )}
      {csv && csv.warnings.length > 0 && <p className="small warning">{csv.warnings.join(" ")}</p>}
      {error && <p className="small warning">{error}</p>}
      <span className="flow-field-row">
        <button className="secondary" onClick={() => inputRef.current?.click()}>
          {node.data ? "Replace CSV…" : "Load CSV…"}
        </button>
        {node.data && (
          <button className="link-btn" onClick={() => (pick(), onChange({ ...node, data: null }))}>
            Remove
          </button>
        )}
      </span>
      <input
        ref={inputRef}
        type="file"
        accept=".csv,.tsv,.txt,text/csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void load(f);
          e.target.value = "";
        }}
      />
      {csv && node.data && csv.rows.length > 0 && (
        <RowPicker
          key={node.data.name}
          csv={csv}
          selected={selected}
          onChange={(next) => node.data && onChange({ ...node, data: withLoopRows(node.data, next, csv.rows.length) })}
          statuses={NO_STATUSES}
          hasHistory={false}
          disabled={locked}
        />
      )}
      {usage && node.data && (
        <div className="placeholder-check small">
          {usage.requestSteps === 0 && <span className="muted">No Run request step is wired to "each row" yet, so no column is used.</span>}
          {usage.requestSteps > 0 && usage.placeholders.length === 0 && <span className="warning">The requests inside the loop have no {"{{placeholders}}"}, so every row sends the same request.</span>}
          {usage.fromColumns.length > 0 && (
            <span>
              Filled from CSV:{" "}
              {usage.fromColumns.map((p) => (
                <code key={p} className="chip ok">
                  {p}
                </code>
              ))}
            </span>
          )}
          {usage.fromEnvOrFlow.length > 0 && (
            <span>
              From the environment or a flow variable:{" "}
              {usage.fromEnvOrFlow.map((p) => (
                <code key={p} className="chip env">
                  {p}
                </code>
              ))}
            </span>
          )}
          {usage.unresolved.length > 0 && (
            <span className="warning">
              No column, environment or flow variable (sent as written):{" "}
              {usage.unresolved.map((p) => (
                <code key={p} className="chip bad">
                  {p}
                </code>
              ))}
            </span>
          )}
          {usage.unusedColumns.length > 0 && usage.requestSteps > 0 && (
            <span className="muted">
              Unused columns:{" "}
              {usage.unusedColumns.map((p) => (
                <code key={p} className="chip">
                  {p}
                </code>
              ))}
            </span>
          )}
        </div>
      )}
      {node.data && (
        <div className="batch-options">
          <PresetField
            label="Delay between rows"
            value={node.data.delayMs ?? 0}
            presets={[0, 100, 250, 500, 1000]}
            min={0}
            max={600000}
            step={100}
            unit="ms"
            format={(v) => (v === 1000 ? "1 s" : `${v} ms`)}
            disabled={locked}
            onChange={(v) => setData({ delayMs: v > 0 ? v : undefined })}
          />
          <label className="check">
            <input type="checkbox" checked={node.data.stopOnFail === true} disabled={locked} onChange={(e) => setData({ stopOnFail: e.target.checked ? true : undefined })} />
            Stop at the first failed row
          </label>
        </div>
      )}
      {node.data && (
        <details className="batch-capture" open={(node.captures?.length ?? 0) > 0}>
          <summary className="capture-summary small">Capture response values{node.captures?.length ? ` (${node.captures.length})` : ""}</summary>
          <CaptureEditor
            rules={node.captures ?? []}
            onChange={(captures) => onChange({ ...node, captures: captures.length ? captures : undefined })}
            disabled={locked}
            sources={captureSources}
            loadSample={loadCaptureSample}
            hint={captureSources.length === 0 ? "Wire a Run request step to \"each row\" first. Its response can then be captured into the run report and exports." : "Save a value from a Run request step's response for every row, such as $.data.account.status. It appears in Rows, the HTML report and the captured values CSV."}
          />
        </details>
      )}
      <p className="muted small">
        The steps wired to "each row" run once per row, one row at a time. Their requests, scripts and Set variable steps can use the columns as {"{{column}}"} and rr.data. Flow variables carry from one row to the next. When every row has run, the flow continues from "done"; if a row failed with nothing wired to handle it, the flow stops as failed instead.
      </p>
    </fieldset>
  );
}

function when(iso: string): string {
  return `${formatWeekday(iso)}, ${formatDateTime(iso)}`;
}

/** Monday first, as most calendars show it. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

function ScheduleEditor({ node, state, environments, appEnvironmentId, onChange }: { node: ScheduleNode; state?: ScheduleState; environments: Environment[]; appEnvironmentId: string | null; onChange: (n: FlowNode) => void }) {
  const resolved = scheduleEnvironment(node, environments, appEnvironmentId);
  const s = node.schedule;
  const set = (schedule: Schedule) => onChange({ ...node, schedule });
  const time = s.kind === "interval" ? "09:00" : s.time;
  const problem = scheduleProblem(s);
  const next = node.enabled && !problem ? nextDueAfter(s, new Date()) : null;
  return (
    <fieldset className="flow-fieldset">
      <legend className="section-title">When</legend>
      <label className="check small">
        <input type="checkbox" checked={node.enabled} onChange={(e) => onChange({ ...node, enabled: e.target.checked })} />
        Run on this schedule
      </label>
      <label className="flow-field">
        <span>Repeat</span>
        <select
          value={s.kind}
          onChange={(e) => {
            const kind = e.target.value as Schedule["kind"];
            if (kind === "interval") set({ kind, minutes: 60 });
            else if (kind === "daily") set({ kind, time });
            else set({ kind, time, days: [1, 2, 3, 4, 5] });
          }}
        >
          <option value="interval">Every N minutes</option>
          <option value="daily">Every day</option>
          <option value="weekdays">On chosen days</option>
        </select>
      </label>
      <div className="flow-field">
        <span>Environment</span>
        <EnvPicker environments={environments} activeId={resolved.env?.id ?? null} onChange={(id) => onChange({ ...node, environmentId: id })} />
      </div>
      {resolved.follows && <p className="muted small">Uses the app's environment ({scheduleEnvironmentText({ ...resolved, follows: false })}). Pick an environment to pin this schedule to it.</p>}
      {!resolved.follows && !resolved.missing && (
        <p className="muted small">
          Always runs in this environment, whatever the app's environment is.{" "}
          <button type="button" className="link-btn" onClick={() => onChange({ ...node, environmentId: undefined })}>
            Use the app's environment
          </button>
        </p>
      )}
      {s.kind === "interval" && <NumberField label="Every" value={s.minutes} min={1} onChange={(minutes) => set({ ...s, minutes })} suffix="minutes" />}
      {s.kind !== "interval" && (
        <label className="flow-field">
          <span>At</span>
          <input type="time" value={s.time} onChange={(e) => set({ ...s, time: e.target.value })} />
        </label>
      )}
      {s.kind === "weekdays" && (
        <div className="flow-weekdays" role="group" aria-label="Days">
          {WEEK_ORDER.map((d) => (
            <label key={d} className="check small">
              <input
                type="checkbox"
                checked={s.days.includes(d)}
                onChange={(e) => set({ ...s, days: e.target.checked ? [...s.days, d].sort() : s.days.filter((x) => x !== d) })}
              />
              {WEEKDAY_NAMES[d]}
            </label>
          ))}
        </div>
      )}
      {problem && <p className="small flow-problem error">{problem}</p>}
      {next && <p className="small">Next run: {when(next.toISOString())}</p>}
      {state?.ranDue && <p className="muted small">Last ran: {when(state.ranDue)}</p>}
      {state?.skipped && (
        <p className="small tone-warn">
          Skipped the {when(state.skipped.due)} run: {state.skipped.reason}.
        </p>
      )}
      <p className="muted small">
        {s.kind === "interval" ? "Counts from midnight, so every 15 minutes means :00, :15, :30 and :45. " : ""}
        Uses this computer's time. Runs only while REST Runner is open; a run missed while it was closed, or one that comes due while the flow is still running, is skipped and noted here.
      </p>
    </fieldset>
  );
}

/** CSV files above this size may not fit in local storage. */
const MAX_LOOP_CSV = 2 * 1024 * 1024;

/** Settings for the selected node, in the right-hand panel. The outer drawer stays mounted across node switches so it only slides on open/close. */
export function NodeSettings(props: Props) {
  useEscape(props.onClose);
  const panelRef = useRef<HTMLElement>(null);
  useExitTransition(panelRef);
  return (
    <aside ref={panelRef} className="flow-panel rr-overlay-panel" data-state="open" aria-label="Step settings">
      <NodeSettingsBody key={props.node.id} {...props} />
    </aside>
  );
}

function NodeSettingsBody({ node, flow, envVars, items, problems, scheduleState, environments, appEnvironmentId, lastCall, onChange, onDelete, onClose, onOpenSuite, onOpenRequest, locked = false }: Props) {
  const mine = problems.filter((p) => p.nodeId === node.id);
  const autoLabel = nodeLabel({ ...node, label: "" }, items.suites, items.findRequest);
  const suite = "suiteId" in node ? items.suites.find((s) => s.id === node.suiteId) : undefined;

  return (
    <>
      <div className="flow-panel-head">
        <span className="section-title">{NODE_TYPE_LABELS[node.type]}</span>
        <button className="icon-btn" onClick={onClose} aria-label="Close settings" title="Close">
          <CloseIcon />
        </button>
      </div>

      {locked && (
        <p className="small flow-locked" role="status">
          Running, settings are read-only
        </p>
      )}

      {mine.map((p, i) => (
        <p key={i} className={`small flow-problem ${p.level}`}>
          {p.message}
        </p>
      ))}

      <fieldset className="flow-lock" disabled={locked}>

      {node.type !== "note" && (
        <label className="flow-field">
          <span>Name</span>
          <input value={node.label ?? ""} placeholder={autoLabel} onChange={(e) => onChange({ ...node, label: e.target.value })} />
        </label>
      )}

      {node.type === "start" && <p className="muted small">A run begins here when you press Run. A flow has one Start.</p>}
      {node.type === "schedule" && <ScheduleEditor node={node} state={scheduleState} environments={environments} appEnvironmentId={appEnvironmentId} onChange={onChange} />}

      {(node.type === "run-case" || node.type === "run-suite") && (
        <label className="flow-field">
          <span>Suite</span>
          <select value={node.suiteId} onChange={(e) => onChange(node.type === "run-case" ? { ...node, suiteId: e.target.value, caseId: "" } : { ...node, suiteId: e.target.value })}>
            <option value="">Pick a suite…</option>
            {node.suiteId && !suite && <option value={node.suiteId}>(deleted suite)</option>}
            {items.suites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name || "(unnamed)"}
              </option>
            ))}
          </select>
        </label>
      )}
      {(node.type === "run-case" || node.type === "run-suite") && items.suites.length === 0 && <p className="muted small">No suites yet. Create one in the Library first.</p>}

      {node.type === "run-case" && suite && (
        <label className="flow-field">
          <span>Case</span>
          <select value={node.caseId} onChange={(e) => onChange({ ...node, caseId: e.target.value })}>
            <option value="">Pick a case…</option>
            {node.caseId && !suite.cases.some((c) => c.id === node.caseId) && <option value={node.caseId}>(deleted case)</option>}
            {suite.cases.map((c, i) => (
              <option key={c.id} value={c.id}>
                {i + 1}. {c.name}
                {c.enabled ? "" : " (off)"}
              </option>
            ))}
          </select>
        </label>
      )}
      {(node.type === "run-case" || node.type === "run-suite") && suite && onOpenSuite && (
        <button className="link-btn small open-link" onClick={() => onOpenSuite?.(suite.id, node.type === "run-case" && suite.cases.some((c) => c.id === node.caseId) ? node.caseId : undefined)}>
          Open the suite
        </button>
      )}
      {node.type === "run-case" && <p className="muted small">Runs once with its scripts and assertions, using the suite's run settings. Edits to the case in its suite apply here too.</p>}
      {node.type === "run-suite" && <p className="muted small">Runs the whole suite as Run suite does: its run order, repeat and CSV data. Passes when every case passes.</p>}

      {node.type === "run-request" && (
        <>
          <RequestSelect items={items} value={node.requestId} onChange={(requestId) => onChange({ ...node, requestId })} />
          <label className="check">
            <input type="checkbox" checked={node.httpErrorsFail !== false} onChange={(e) => onChange({ ...node, httpErrorsFail: e.target.checked })} />
            4xx/5xx counts as failed
          </label>
          <p className="muted small">
            Runs with the request's own scripts. Passes when a response comes back and every rr.test passes
            {node.httpErrorsFail !== false ? ", and the status is below 400." : ". With this unchecked, a 4xx/5xx alone does not fail it."}
          </p>
        </>
      )}

      {node.type === "run-request" && node.requestId && onOpenRequest && items.requests.some((r) => r.id === node.requestId) && (
        <button className="link-btn small open-link" onClick={() => onOpenRequest?.(node.requestId)}>
          Open the request
        </button>
      )}

      {node.type === "run-request" && <KeepsEditor node={node} lastCall={lastCall} locked={locked} onChange={onChange} />}

      {node.type === "run-request" && <TakesEditor node={node} flow={flow} items={items} envVars={envVars} locked={locked} onChange={onChange} />}

      {node.type === "run-request" && <ChecksEditor assertions={node.assertions ?? []} lastCall={lastCall} onChange={(assertions) => onChange({ ...node, assertions })} />}

      {(node.type === "run-case" || node.type === "run-suite" || node.type === "run-request") && <RetryEditor retry={node.retry} onChange={(retry) => onChange({ ...node, retry })} />}

      {node.type === "if" && <ConditionEditor condition={node.condition} onChange={(condition) => onChange({ ...node, condition })} />}

      {node.type === "parallel" && (
        <p className="muted small">
          Wire two or more steps from "branches". They all start at once, each with its own copy of the flow variables. Wire the end of every branch into one Join to wait for them and carry on.
        </p>
      )}
      {node.type === "join" && (
        <p className="muted small">
          Waits until every branch of the Parallel before it has finished, then continues from "passed", or from "failed" if any branch failed. Variables set in the branches are merged; when two branches set the same one, the branch that finished last wins.
        </p>
      )}
      {node.type === "loop" && <LoopEditor node={node} flow={flow} items={items} envVars={envVars} locked={locked} onChange={onChange} />}

      {node.type === "wait" && <NumberField label="Wait" value={node.ms} onChange={(ms) => onChange({ ...node, ms })} suffix={`ms (${formatMs(node.ms)})`} />}

      {node.type === "set-var" && (
        <>
          <label className="flow-field">
            <span>Variable</span>
            <input value={node.name} onChange={(e) => onChange({ ...node, name: e.target.value })} placeholder="e.g. userId" spellCheck={false} />
          </label>
          <label className="flow-field">
            <span>Value</span>
            <input className="mono" value={node.value} onChange={(e) => onChange({ ...node, value: e.target.value })} placeholder="Text or {{placeholders}}" spellCheck={false} />
          </label>
          <p className="muted small">Later steps read it as {"{{name}}"} or rr.vars.get("name").</p>
        </>
      )}

      {node.type === "end-row" && (
        <>
          <label className="flow-field">
            <span>Mark the row as</span>
            <select value={node.result} onChange={(e) => onChange({ ...node, result: e.target.value as typeof node.result })}>
              <option value="skipped">Skipped</option>
              <option value="passed">Passed</option>
              <option value="failed">Failed</option>
            </select>
          </label>
          <label className="flow-field">
            <span>Reason</span>
            <input className="mono" value={node.reason} onChange={(e) => onChange({ ...node, reason: e.target.value })} placeholder="e.g. status is {{status}}" spellCheck={false} />
          </label>
          <p className="muted small">
            Stops the steps for this CSV row and records the result and reason in the Rows view and the reports. Skipped rows are not failures. Failed rows fail the loop once every row has run. Outside a loop it ends the whole flow.
          </p>
        </>
      )}

      {node.type === "note" && (
        <>
          <label className="flow-field">
            <span>Text</span>
            <textarea rows={6} value={node.text} onChange={(e) => onChange({ ...node, text: e.target.value })} />
          </label>
          <p className="muted small">Sticky notes explain a flow. They are never run. Drag the top edge to move one, and the corners to resize it.</p>
        </>
      )}

      </fieldset>

      <div className="flow-panel-foot">
        <button className="secondary danger" onClick={onDelete} disabled={locked}>
          Delete {node.type === "note" ? "note" : "step"}
        </button>
      </div>
    </>
  );
}
