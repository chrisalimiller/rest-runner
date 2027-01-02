import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { checkCsvFile, parseCsv } from "../../../lib/csv";
import { CONDITION_SOURCE_LABELS, OPS_FOR_CONDITION } from "../../../lib/flows/conditions";
import { formatMs } from "../../../lib/flows/flows";
import { editFlow, editStep, findFlow, flowViews, revertTo, setInlineEditorFieldsSilent, type StepsInlineDraft } from "../../../lib/flows/flowView";
import type { FlowItems } from "../../../lib/flows/items";
import { parseDurationMs, stepTakeSuggestions, validateNodeUpdate } from "../../../lib/flows/steps";
import type { ConditionSource, Flow, FlowNode, RunRequestNode } from "../../../lib/flows/types";
import {
  addKeep,
  addTake,
  checkKeepPath,
  checkValueName,
  displayKeepPath,
  removeKeep,
  removeTake,
  updateKeep,
  updateTake,
} from "../../../lib/flows/values";
import { flowItem } from "../../../lib/runs/jobs/flow";
import { watch } from "../../../lib/runs/registry";
import type { Vars } from "../../../lib/template";
import { OP_LABELS, OPS_FOR_SOURCE, opNeedsValue, SOURCE_LABELS } from "../../../lib/testing/assertions";
import type { AssertionOp, AssertionSource } from "../../../lib/testing/types";
import { CsvTextBox } from "./CsvTextBox";
import { newId } from "../../../lib/ids";

export interface InlineEditTarget {
  nodeId: string;
  field: string;
  itemId?: string;
  fields: Record<string, string>;
  error?: string | null;
  opened?: NonNullable<StepsInlineDraft["editor"]>["opened"];
  asked?: number;
}

interface Props {
  flowId: string;
  flow: Flow;
  node: FlowNode;
  target: InlineEditTarget;
  items: FlowItems;
  envVars: Vars;
  environmentIds: string[];
  onCommitFlow: (next: Flow, group?: string) => void;
  onClose: () => void;
  onOpenSettings: () => void;
}

const CONDITION_SOURCES = Object.keys(CONDITION_SOURCE_LABELS) as ConditionSource[];
const ASSERTION_SOURCES = Object.keys(SOURCE_LABELS) as AssertionSource[];

/** A step without a retry yet starts from 5 s, up to 3 times, as the mockup reads. */
function retryFields(retry: { times: number; delayMs: number }) {
  return { delay: formatMs(retry.times ? retry.delayMs : 5000), times: String(retry.times || 3) };
}

/** Builds the initial draft fields for opening an inline editor on a chip or value. */
export function initialInlineFields(node: FlowNode, field: string, itemId?: string): Record<string, string> {
  switch (node.type) {
    case "run-request": {
      if (field === "requestId") return { requestId: node.requestId };
      if (field === "take") {
        const idx = itemId !== undefined ? Number(itemId) : -1;
        const existing = idx >= 0 ? node.takes?.[idx] : undefined;
        return { name: existing?.name ?? "", value: existing?.value ?? "" };
      }
      if (field === "keep") {
        const existing = itemId ? node.keeps?.find((k) => k.id === itemId) : undefined;
        return { path: existing ? displayKeepPath(existing.path) : "", name: existing?.name ?? "" };
      }
      if (field === "assertion") {
        const existing = itemId ? node.assertions?.find((a) => a.id === itemId) : undefined;
        return {
          source: existing?.source ?? "json",
          property: existing?.property ?? "",
          op: existing?.op ?? "eq",
          expected: existing?.expected ?? "",
          enabled: existing ? (existing.enabled ? "true" : "false") : "true",
        };
      }
      if (field === "retry.delayMs" || field === "retry.times" || field === "retry") {
        return retryFields(node.retry);
      }
      return {};
    }
    case "run-suite":
      if (field === "retry.delayMs" || field === "retry.times" || field === "retry") {
        return retryFields(node.retry);
      }
      return { suiteId: node.suiteId };
    case "run-case":
      if (field === "retry.delayMs" || field === "retry.times" || field === "retry") {
        return retryFields(node.retry);
      }
      return { suiteId: node.suiteId, caseId: node.caseId };
    case "if":
      return {
        source: node.condition.source,
        property: node.condition.property,
        op: node.condition.op,
        expected: node.condition.expected,
      };
    case "wait":
      return { ms: formatMs(node.ms) };
    case "set-var":
      return { name: node.name, value: node.value };
    case "loop":
      return { name: node.data?.name ?? "rows.csv", text: node.data?.text ?? "" };
    case "end-row":
      return { result: node.result, reason: node.reason };
    case "schedule":
      return {
        enabled: node.enabled ? "true" : "false",
        kind: node.schedule.kind,
        minutes: node.schedule.kind === "interval" ? String(node.schedule.minutes) : "60",
        time: node.schedule.kind === "interval" ? "09:00" : node.schedule.time,
      };
    default:
      return {};
  }
}

/**
 * Settles what was typed in the open editor and not yet put in the flow, when the person goes elsewhere.
 * A complete new Keep, Value or Check, retry or CSV is added as one Undo step, and an empty new form is closed.
 * With `ask`, as Run does, a new form that is not complete says what is missing, takes the focus and gives false.
 */
export function settleEditor(flowId: string, items: FlowItems, environmentIds: string[], ask = false): boolean {
  const draft = flowViews.get(flowId).stepsDraft;
  const open = draft.editor;
  const flow = findFlow(flowId);
  if (!open || !flow) return true;
  const node = flow.nodes.find((n) => n.id === open.nodeId);
  if (!node) return true;
  const adding = open.itemId === undefined && (open.field === "keep" || open.field === "take" || open.field === "assertion");
  // These are put in the flow by Done. An error on one, such as a CSV read during a run, waits for the person.
  const held = !open.error && (open.field.startsWith("retry") || node.type === "loop");
  if (!adding && !held) return true;
  const close = () => flowViews.set(flowId, { stepsDraft: { ...draft, editor: null } });
  const then = open.opened?.flow.nodes.find((n) => n.id === node.id) ?? node;
  const typed = Object.entries(initialInlineFields(then, open.field, open.itemId)).some(([key, value]) => open.fields[key] !== value);
  if (!typed) {
    if (adding) close();
    return true;
  }
  const built = buildUpdatedNode(node, open.field, open.itemId, open.fields);
  const valid = built.ok ? validateNodeUpdate(flow, built.node, items, environmentIds) : built;
  if (!built.ok || !valid.ok) {
    if (!adding || !ask) return true;
    const why = valid.ok ? null : valid.why;
    flowViews.set(flowId, { stepsDraft: { ...draft, editor: { ...open, error: why, asked: (open.asked ?? 0) + 1 } } });
    return false;
  }
  close();
  if (JSON.stringify(built.node) !== JSON.stringify(node)) editFlow(valid.flow);
  return true;
}

/**
 * In-place editor for a single chip or value in a step sentence.
 * Holds half-finished text without losing it; commits to the flow only when valid;
 * names what is missing when empty or invalid.
 */
export function InlineFieldEditor({
  flowId,
  flow,
  node,
  target,
  items,
  envVars,
  environmentIds,
  onCommitFlow,
  onClose,
  onOpenSettings,
}: Props) {
  const uid = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fields, setFields] = useState<Record<string, string>>(() => target.fields);
  const [error, setError] = useState<string | null>(() => target.error ?? null);

  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!target.asked) return;
    target.asked = undefined;
    setError(target.error ?? null);
    // A kept value with a good path lacks its name; the others lack their first box.
    const second = target.field === "keep" && !checkKeepPath((target.fields.path ?? "").trim());
    rootRef.current?.querySelectorAll("input")[second ? 1 : 0]?.focus();
  }, [target, target.asked]);

  const takeHints = useMemo(
    () => (node.type === "run-request" ? stepTakeSuggestions(flow, node, items, envVars) : { names: [], values: [] }),
    [flow, node, items, envVars],
  );

  /** Makes an edit and notes it as this editor's, so Escape can take it back. */
  const edit = (make: () => void) => {
    const opened = target.opened;
    if (opened && findFlow(flowId) !== opened.last) opened.mixed = true;
    const before = findFlow(flowId);
    make();
    const after = findFlow(flowId);
    if (opened && after && after !== before) {
      opened.last = after;
      opened.changed = true;
    }
  };
  const commit = (next: Flow, group?: string) => edit(() => onCommitFlow(next, group));

  /** Escape: the step goes back to how it was when the editor opened. */
  const revert = () => {
    const opened = target.opened;
    if (opened) opened.left = true;
    const now = findFlow(flowId);
    if (opened?.changed && now) {
      if (!opened.mixed && now === opened.last) revertTo(opened.flow, opened.stack);
      else {
        const find = (f: Flow) => f.nodes.find((n) => n.id === node.id);
        const [current, last, then] = [find(now), find(opened.last), find(opened.flow)];
        const back = current && last && then ? putBack(current, last, then, target.field, target.itemId) : current;
        if (back !== current) onCommitFlow({ ...now, nodes: now.nodes.map((n) => (n.id === node.id ? back! : n)) });
      }
    }
    onClose();
  };

  const tryCommit = (nextFields: Record<string, string>, closeOnSuccess = false, key = ""): boolean => {
    setFields(nextFields);
    const built = buildUpdatedNode(node, target.field, target.itemId, nextFields);
    if (!built.ok) {
      setError(built.why);
      setInlineEditorFieldsSilent(flowId, nextFields, built.why);
      return false;
    }
    const validated = validateNodeUpdate(flow, built.node, items, environmentIds);
    if (!validated.ok) {
      setError(validated.why);
      setInlineEditorFieldsSilent(flowId, nextFields, validated.why);
      return false;
    }
    setError(null);
    setInlineEditorFieldsSilent(flowId, nextFields, null);
    // Done without a change is no edit: it would add an empty Undo step and clear Redo.
    if (JSON.stringify(built.node) !== JSON.stringify(node)) commit(validated.flow, `inline:${node.id}:${target.field}:${target.itemId ?? ""}:${key}`);
    if (closeOnSuccess) onClose();
    return true;
  };

  /** The flow can have changed, or started, while the file was read. */
  const loadCsv = async (file: File) => {
    const next = { name: file.name, text: await file.text() };
    if (target.opened?.left) return;
    const built = buildUpdatedNode(node, target.field, target.itemId, next);
    const running = watch(flowItem(flowId))?.running;
    const why = !built.ok ? built.why : running ? "The flow was running when the file was read. Press Done to use it." : null;
    setFields(next);
    setError(why);
    if (flowViews.get(flowId).stepsDraft.editor?.nodeId === node.id) setInlineEditorFieldsSilent(flowId, next, why);
    if (why) return;
    edit(() =>
      editStep(flowId, node.id, (now) => {
        const late = buildUpdatedNode(now, target.field, target.itemId, next);
        return late.ok ? late.node : now;
      }),
    );
  };

  const update = (key: string, value: string, immediate = true) => {
    const next = { ...fields, [key]: value };
    if (immediate) {
      tryCommit(next, false, key);
    } else {
      setFields(next);
      setError(null);
      setInlineEditorFieldsSilent(flowId, next, null);
    }
  };

  const removeCurrentItem = () => {
    if (node.type === "run-request" && target.field === "keep" && target.itemId) {
      const updated = removeKeep(node, target.itemId);
      const res = validateNodeUpdate(flow, updated, items, environmentIds);
      if (res.ok) onCommitFlow(res.flow);
      onClose();
      return;
    }
    if (node.type === "run-request" && target.field === "take" && target.itemId !== undefined) {
      const idx = Number(target.itemId);
      if (Number.isInteger(idx) && idx >= 0) {
        const updated = removeTake(node, idx);
        const res = validateNodeUpdate(flow, updated, items, environmentIds);
        if (res.ok) onCommitFlow(res.flow);
      }
      onClose();
      return;
    }
    if (node.type === "run-request" && target.field === "assertion" && target.itemId) {
      const nextAssertions = (node.assertions ?? []).filter((a) => a.id !== target.itemId);
      const updated: RunRequestNode = { ...node, assertions: nextAssertions.length ? nextAssertions : undefined };
      const res = validateNodeUpdate(flow, updated, items, environmentIds);
      if (res.ok) onCommitFlow(res.flow);
      onClose();
      return;
    }
    if ("retry" in node && (target.field === "retry" || target.field === "retry.delayMs" || target.field === "retry.times")) {
      const updated = { ...node, retry: { times: 0, delayMs: 0 } };
      const res = validateNodeUpdate(flow, updated, items, environmentIds);
      if (res.ok) onCommitFlow(res.flow);
      onClose();
    }
  };

  const isAddingSubItem = (target.field === "keep" || target.field === "take" || target.field === "assertion") && target.itemId === undefined;
  const canRemove = !isAddingSubItem && (
    target.field === "keep" ||
    target.field === "take" ||
    target.field === "assertion" ||
    target.field === "retry" ||
    target.field === "retry.delayMs" ||
    target.field === "retry.times"
  );

  return (
    <div
      ref={rootRef}
      className="step-inline-editor"
      role="group"
      aria-label={`Edit ${target.field}`}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          revert();
        } else if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "TEXTAREA") {
          e.preventDefault();
          e.stopPropagation();
          tryCommit(fields, true);
        }
      }}
    >
      {node.type === "run-request" && target.field === "requestId" && (
        <div className="step-inline-field">
          <Label className="text-[11px] text-muted-foreground">Saved request</Label>
          <Select
            value={fields.requestId || "__none__"}
            onValueChange={(v) => tryCommit({ requestId: v === "__none__" ? "" : v }, true)}
          >
            <SelectTrigger size="sm" className="text-xs">
              <SelectValue placeholder="Pick a saved request..." />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">Pick a saved request...</SelectItem>
              {items.requests.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.request.method} {r.path.join(" › ")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {node.type === "run-request" && target.field === "take" && (
        <>
          <div className="step-inline-editor-row">
            <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
              <span>Placeholder name</span>
              <Input
                autoFocus
                className="mono h-7 text-xs"
                list={`${uid}-take-names`}
                value={fields.name ?? ""}
                placeholder={takeHints.names[0] ?? "name"}
                aria-invalid={Boolean(error)}
                spellCheck={false}
                onChange={(e) => update("name", e.target.value, !isAddingSubItem)}
              />
            </Label>
            <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
              <span>Value</span>
              <Input
                className="mono h-7 text-xs"
                list={`${uid}-take-values`}
                value={fields.value ?? ""}
                placeholder={takeHints.values[0] ?? "{{name}}"}
                spellCheck={false}
                onChange={(e) => update("value", e.target.value, !isAddingSubItem)}
              />
            </Label>
          </div>
          <datalist id={`${uid}-take-names`}>
            {takeHints.names.map((n) => <option key={n} value={n} />)}
          </datalist>
          <datalist id={`${uid}-take-values`}>
            {takeHints.values.map((v) => <option key={v} value={v} />)}
          </datalist>
        </>
      )}

      {node.type === "run-request" && target.field === "keep" && (
        <div className="step-inline-editor-row">
          <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
            <span>JSON path</span>
            <Input
              autoFocus
              className="mono h-7 text-xs"
              value={fields.path ?? ""}
              placeholder="json.city"
              aria-invalid={Boolean(error)}
              spellCheck={false}
              onChange={(e) => update("path", e.target.value, !isAddingSubItem)}
            />
          </Label>
          <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
            <span>Variable name</span>
            <Input
              className="mono h-7 text-xs"
              value={fields.name ?? ""}
              placeholder="name"
              aria-invalid={Boolean(error)}
              spellCheck={false}
              onChange={(e) => update("name", e.target.value, !isAddingSubItem)}
            />
          </Label>
        </div>
      )}

      {node.type === "run-request" && target.field === "assertion" && (
        <div className="step-inline-editor-row">
          <div className="step-inline-field">
            <Label className="text-[11px] text-muted-foreground">Check</Label>
            <Select
              value={fields.source ?? "json"}
              onValueChange={(v) => {
                const source = v as AssertionSource;
                const ops = OPS_FOR_SOURCE[source];
                const op = ops.includes(fields.op as AssertionOp) ? fields.op : ops[0];
                const next = { ...fields, source, op };
                if (isAddingSubItem) {
                  setFields(next);
                  setError(null);
                  setInlineEditorFieldsSilent(flowId, next, null);
                } else tryCommit(next, false);
              }}
            >
              <SelectTrigger size="sm" className="text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ASSERTION_SOURCES.map((s) => (
                  <SelectItem key={s} value={s}>{SOURCE_LABELS[s]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {(fields.source === "json" || fields.source === "header") && (
            <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
              <span>{fields.source === "json" ? "JSON path" : "Header"}</span>
              <Input
                autoFocus
                className="mono h-7 text-xs"
                value={fields.property ?? ""}
                placeholder={fields.source === "json" ? "args.name" : "Content-Type"}
                spellCheck={false}
                onChange={(e) => update("property", e.target.value, !isAddingSubItem)}
              />
            </Label>
          )}
          <div className="step-inline-field">
            <Label className="text-[11px] text-muted-foreground">Condition</Label>
            <Select
              value={fields.op ?? "eq"}
              onValueChange={(v) => update("op", v, !isAddingSubItem)}
            >
              <SelectTrigger size="sm" className="text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OPS_FOR_SOURCE[(fields.source as AssertionSource) || "json"].map((op) => (
                  <SelectItem key={op} value={op}>{OP_LABELS[op]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {opNeedsValue((fields.op as AssertionOp) || "eq") && (
            <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
              <span>Expected</span>
              <Input
                autoFocus={fields.source !== "json" && fields.source !== "header"}
                className="mono h-7 text-xs"
                value={fields.expected ?? ""}
                placeholder="{{name}}"
                spellCheck={false}
                onChange={(e) => update("expected", e.target.value, !isAddingSubItem)}
              />
            </Label>
          )}
        </div>
      )}

      {"retry" in node && (target.field === "retry" || target.field === "retry.delayMs" || target.field === "retry.times") && (
        <div className="step-inline-editor-row">
          <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
            <span>Wait before retry</span>
            <Input
              autoFocus={target.field !== "retry.times"}
              className="mono h-7 text-xs"
              value={fields.delay ?? "5 s"}
              placeholder="5 s"
              aria-invalid={Boolean(error)}
              spellCheck={false}
              onChange={(e) => update("delay", e.target.value, false)}
            />
          </Label>
          <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
            <span>Up to (times)</span>
            <Input
              autoFocus={target.field === "retry.times"}
              type="number"
              min={0}
              max={100}
              className="h-7 text-xs"
              value={fields.times ?? "3"}
              aria-invalid={Boolean(error)}
              onChange={(e) => update("times", e.target.value, false)}
            />
          </Label>
        </div>
      )}

      {node.type === "run-suite" && target.field === "suiteId" && (
        <div className="step-inline-field">
          <Label className="text-[11px] text-muted-foreground">Suite</Label>
          <Select value={fields.suiteId || "__none__"} onValueChange={(v) => tryCommit({ suiteId: v === "__none__" ? "" : v }, true)}>
            <SelectTrigger size="sm" className="text-xs">
              <SelectValue placeholder="Pick a suite..." />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">Pick a suite...</SelectItem>
              {items.suites.map((s) => (
                <SelectItem key={s.id} value={s.id}>{s.name || "(unnamed)"}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {node.type === "run-case" && target.field === "caseId" && (
        <div className="step-inline-editor-row">
          <div className="step-inline-field">
            <Label className="text-[11px] text-muted-foreground">Suite</Label>
            <Select
              value={fields.suiteId || "__none__"}
              onValueChange={(v) => {
                const suiteId = v === "__none__" ? "" : v;
                const firstCase = items.suites.find((s) => s.id === suiteId)?.cases[0]?.id ?? "";
                tryCommit({ suiteId, caseId: firstCase }, false);
              }}
            >
              <SelectTrigger size="sm" className="text-xs">
                <SelectValue placeholder="Pick a suite..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Pick a suite...</SelectItem>
                {items.suites.map((s) => (
                  <SelectItem key={s.id} value={s.id}>{s.name || "(unnamed)"}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="step-inline-field">
            <Label className="text-[11px] text-muted-foreground">Case</Label>
            <Select value={fields.caseId || "__none__"} onValueChange={(v) => tryCommit({ ...fields, caseId: v === "__none__" ? "" : v }, true)}>
              <SelectTrigger size="sm" className="text-xs">
                <SelectValue placeholder="Pick a case..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Pick a case...</SelectItem>
                {(items.suites.find((s) => s.id === fields.suiteId)?.cases ?? []).map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name || "(unnamed)"}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      {node.type === "if" && (
        <div className="step-inline-editor-row">
          <div className="step-inline-field">
            <Label className="text-[11px] text-muted-foreground">Check</Label>
            <Select
              value={fields.source ?? "last-result"}
              onValueChange={(v) => {
                const source = v as ConditionSource;
                const ops = OPS_FOR_CONDITION[source];
                const op = ops.includes(fields.op as AssertionOp) ? fields.op : ops[0];
                const expected = source === "last-result" ? "passed" : fields.expected ?? "";
                tryCommit({ ...fields, source, op, expected }, false);
              }}
            >
              <SelectTrigger size="sm" className="text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CONDITION_SOURCES.map((s) => (
                  <SelectItem key={s} value={s}>{CONDITION_SOURCE_LABELS[s]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {(fields.source === "variable" || fields.source === "header" || fields.source === "json") && (
            <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
              <span>{fields.source === "variable" ? "Variable" : fields.source === "header" ? "Header" : "JSON path"}</span>
              <Input
                autoFocus
                className="mono h-7 text-xs"
                value={fields.property ?? ""}
                aria-invalid={Boolean(error)}
                placeholder={fields.source === "variable" ? "token" : fields.source === "header" ? "Content-Type" : "$.data.id"}
                spellCheck={false}
                onChange={(e) => update("property", e.target.value)}
              />
            </Label>
          )}
          <div className="step-inline-field">
            <Label className="text-[11px] text-muted-foreground">Condition</Label>
            <Select value={fields.op ?? "eq"} onValueChange={(v) => update("op", v)}>
              <SelectTrigger size="sm" className="text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OPS_FOR_CONDITION[(fields.source as ConditionSource) || "last-result"].map((op) => (
                  <SelectItem key={op} value={op}>{OP_LABELS[op]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {opNeedsValue((fields.op as AssertionOp) || "eq") && (
            <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
              <span>Value</span>
              {fields.source === "last-result" ? (
                <Select value={fields.expected === "failed" ? "failed" : "passed"} onValueChange={(v) => update("expected", v)}>
                  <SelectTrigger size="sm" className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="passed">passed</SelectItem>
                    <SelectItem value="failed">failed</SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  autoFocus={fields.source !== "variable" && fields.source !== "header" && fields.source !== "json"}
                  className="mono h-7 text-xs"
                  value={fields.expected ?? ""}
                  spellCheck={false}
                  onChange={(e) => update("expected", e.target.value)}
                />
              )}
            </Label>
          )}
        </div>
      )}

      {node.type === "wait" && (
        <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
          <span>Duration (for example 5 s or 500 ms)</span>
          <Input
            autoFocus
            className="mono h-7 text-xs"
            value={fields.ms ?? ""}
            aria-invalid={Boolean(error)}
            spellCheck={false}
            onChange={(e) => update("ms", e.target.value)}
          />
        </Label>
      )}

      {node.type === "set-var" && (
        <div className="step-inline-editor-row">
          <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
            <span>Variable name</span>
            <Input
              autoFocus={target.field !== "value"}
              className="mono h-7 text-xs"
              value={fields.name ?? ""}
              aria-invalid={Boolean(error)}
              placeholder="e.g. token"
              spellCheck={false}
              onChange={(e) => update("name", e.target.value)}
            />
          </Label>
          <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
            <span>Value</span>
            <Input
              autoFocus={target.field === "value"}
              className="mono h-7 text-xs"
              value={fields.value ?? ""}
              placeholder="Value or {{variable}}"
              spellCheck={false}
              onChange={(e) => update("value", e.target.value)}
            />
          </Label>
        </div>
      )}

      {node.type === "end-row" && (
        <div className="step-inline-editor-row">
          <div className="step-inline-field">
            <Label className="text-[11px] text-muted-foreground">Row result</Label>
            <Select value={fields.result ?? "skipped"} onValueChange={(v) => update("result", v)}>
              <SelectTrigger size="sm" className="text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="skipped">skipped</SelectItem>
                <SelectItem value="passed">passed</SelectItem>
                <SelectItem value="failed">failed</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
            <span>Reason</span>
            <Input
              autoFocus={target.field !== "result"}
              className="mono h-7 text-xs"
              value={fields.reason ?? ""}
              placeholder="Optional reason"
              spellCheck={false}
              onChange={(e) => update("reason", e.target.value)}
            />
          </Label>
        </div>
      )}

      {node.type === "loop" && (
        <>
          <div className="step-inline-editor-row">
            <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
              <span>CSV name</span>
              <Input className="h-7 text-xs" value={fields.name ?? ""} onChange={(e) => update("name", e.target.value, false)} />
            </Label>
            <Button type="button" variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
              Load CSV file...
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.tsv,.txt,text/csv"
              hidden
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                e.target.value = "";
                await loadCsv(file);
              }}
            />
          </div>
          <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
            <span>CSV data</span>
            <CsvTextBox value={fields.text ?? ""} invalid={Boolean(error)} onChange={(text) => update("text", text, false)} />
          </Label>
        </>
      )}

      {node.type === "schedule" && (
        <div className="step-inline-editor-row">
          <Label className="check small flex cursor-pointer items-center gap-1.5 text-xs font-normal text-foreground">
            <Checkbox
              checked={fields.enabled === "true"}
              onCheckedChange={(c) => update("enabled", c === true ? "true" : "false")}
            />
            Enabled
          </Label>
          <div className="step-inline-field">
            <Label className="text-[11px] text-muted-foreground">Repeat</Label>
            <Select value={fields.kind ?? "daily"} onValueChange={(v) => update("kind", v)}>
              <SelectTrigger size="sm" className="text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="interval">Every N minutes</SelectItem>
                <SelectItem value="daily">Every day</SelectItem>
                <SelectItem value="weekdays">On chosen days</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {fields.kind === "interval" ? (
            <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
              <span>Minutes</span>
              <Input type="number" min={1} className="h-7 text-xs" value={fields.minutes ?? "60"} onChange={(e) => update("minutes", e.target.value)} />
            </Label>
          ) : (
            <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
              <span>At</span>
              <Input type="time" className="h-7 text-xs" value={fields.time ?? "09:00"} onChange={(e) => update("time", e.target.value)} />
            </Label>
          )}
        </div>
      )}

      {error && <p className="step-inline-error" role="status">{error}</p>}

      <div className="step-inline-actions flex items-center gap-1.5">
        <Button type="button" variant="link" size="xs" className="link-btn small h-auto p-0" onClick={() => { onClose(); onOpenSettings(); }}>
          All settings
        </Button>
        <span className="flex-gap" />
        {canRemove && (
          <Button type="button" variant="destructive" size="sm" onClick={removeCurrentItem}>
            Remove
          </Button>
        )}
        <Button type="button" variant="secondary" size="sm" onClick={() => tryCommit(fields, true)}>
          Done
        </Button>
      </div>
    </div>
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What the editor of a field can change. A loop's other settings are not in it. */
function ownedKeys(node: FlowNode, field: string): string[] {
  if (field.startsWith("retry")) return ["retry"];
  if (field === "take") return ["takes"];
  if (field === "keep") return ["keeps"];
  if (field === "assertion") return ["assertions"];
  switch (node.type) {
    case "run-request": return ["requestId"];
    case "run-suite": return ["suiteId"];
    case "run-case": return ["suiteId", "caseId"];
    case "if": return ["condition"];
    case "wait": return ["ms"];
    case "set-var": return ["name", "value"];
    case "end-row": return ["result", "reason"];
    case "schedule": return ["enabled", "schedule"];
    default: return [];
  }
}

/**
 * `now` with this editor's part as it was in `then`. A part that is no longer as the editor left it (`last`) was
 * changed elsewhere since, and stays. Whole values are copied, because the text of a field does not hold everything.
 */
export function putBack(now: FlowNode, last: FlowNode, then: FlowNode, field: string, itemId?: string): FlowNode {
  if (now.type === "loop" && last.type === "loop" && then.type === "loop") {
    if (!now.data || !last.data || now.data.text !== last.data.text || now.data.name !== last.data.name) return now;
    if (!then.data) return { ...now, data: then.data };
    const { rows: _, ...settings } = now.data;
    const { name, text, rows } = then.data;
    return { ...now, data: { ...settings, name, text, ...(rows ? { rows } : {}) } };
  }
  const [a, b, c] = [now, last, then] as unknown as Record<string, unknown>[];
  const out = { ...a };
  for (const key of ownedKeys(now, field)) {
    if (itemId !== undefined) {
      const at = (list: unknown) => (Array.isArray(list) ? list.findIndex((item, i) => (item.id ?? String(i)) === itemId) : -1);
      const [i, j, k] = [at(a[key]), at(b[key]), at(c[key])];
      if (i < 0 || j < 0 || k < 0) continue;
      const items = a[key] as unknown[];
      if (same(items[i], (b[key] as unknown[])[j])) out[key] = items.map((item, n) => (n === i ? (c[key] as unknown[])[k] : item));
    } else if (same(a[key], b[key])) out[key] = c[key];
  }
  return same(out, a) ? now : (out as unknown as FlowNode);
}

export function buildUpdatedNode(
  node: FlowNode,
  field: string,
  itemId: string | undefined,
  fields: Record<string, string>,
): { ok: true; node: FlowNode } | { ok: false; why: string } {
  if ("retry" in node && (field === "retry" || field === "retry.delayMs" || field === "retry.times")) {
    const times = Number(fields.times);
    if (!Number.isInteger(times) || times < 0 || times > 100) {
      return { ok: false, why: "Enter a whole number of retries from 0 to 100." };
    }
    const delayMs = parseDurationMs(fields.delay ?? "0 ms");
    if (delayMs === null) {
      return { ok: false, why: "Enter a valid wait duration with its unit, such as 5 s or 500 ms." };
    }
    return { ok: true, node: { ...node, retry: { times, delayMs } } };
  }

  switch (node.type) {
    case "run-request": {
      if (field === "requestId") {
        if (!fields.requestId) return { ok: false, why: "Pick a saved request to run." };
        return { ok: true, node: { ...node, requestId: fields.requestId } };
      }
      if (field === "keep") {
        const path = (fields.path ?? "").trim();
        const name = (fields.name ?? "").trim();
        const pathProblem = checkKeepPath(path);
        if (pathProblem) return { ok: false, why: pathProblem };
        const nameProblem = checkValueName(name);
        if (nameProblem) return { ok: false, why: nameProblem };
        const normalizedPath = path.startsWith("$") ? path : `$.${path}`;
        const updated = itemId
          ? updateKeep(node, itemId, { path: normalizedPath, name })
          : addKeep(node, { path: normalizedPath, name });
        return { ok: true, node: updated };
      }
      if (field === "take") {
        const name = (fields.name ?? "").trim();
        const nameProblem = checkValueName(name);
        if (nameProblem) return { ok: false, why: nameProblem };
        const value = fields.value ?? "";
        const idx = itemId !== undefined ? Number(itemId) : -1;
        const updated = idx >= 0
          ? updateTake(node, idx, { name, value })
          : addTake(node, { name, value });
        return { ok: true, node: updated };
      }
      if (field === "assertion") {
        const source = (fields.source as AssertionSource) || "json";
        const property = (fields.property ?? "").trim();
        if ((source === "json" || source === "header") && !property) {
          return { ok: false, why: source === "json" ? "Enter a JSON path such as args.name." : "Enter a header name." };
        }
        const op = (fields.op as AssertionOp) || "eq";
        const expected = fields.expected ?? "";
        const enabled = fields.enabled !== "false";
        const current = node.assertions ?? [];
        const nextAssertions = itemId
          ? current.map((a) => (a.id === itemId ? { ...a, source, property, op, expected, enabled } : a))
          : [...current, { id: newId(), source, property, op, expected, enabled }];
        return { ok: true, node: { ...node, assertions: nextAssertions } };
      }
      return { ok: true, node };
    }
    case "run-suite":
      if (!fields.suiteId) return { ok: false, why: "Pick a suite to run." };
      return { ok: true, node: { ...node, suiteId: fields.suiteId } };
    case "run-case":
      if (!fields.suiteId || !fields.caseId) return { ok: false, why: "Pick a test case to run." };
      return { ok: true, node: { ...node, suiteId: fields.suiteId, caseId: fields.caseId } };
    case "if": {
      const source = (fields.source as ConditionSource) || "last-result";
      const property = fields.property ?? "";
      if (source === "variable" && !property.trim()) return { ok: false, why: "Enter the variable name to check." };
      if (source === "header" && !property.trim()) return { ok: false, why: "Enter the header name to check." };
      const op = (fields.op as AssertionOp) || "eq";
      const expected = fields.expected ?? "";
      return { ok: true, node: { ...node, condition: { source, property, op, expected } } };
    }
    case "wait": {
      const ms = parseDurationMs(fields.ms ?? "");
      if (ms === null) return { ok: false, why: "Enter a valid duration with its unit, such as 5 s or 500 ms." };
      return { ok: true, node: { ...node, ms } };
    }
    case "set-var": {
      const name = (fields.name ?? "").trim();
      if (!name) return { ok: false, why: "Enter a variable name." };
      return { ok: true, node: { ...node, name, value: fields.value ?? "" } };
    }
    case "end-row": {
      const result = fields.result === "passed" || fields.result === "failed" ? fields.result : "skipped";
      return { ok: true, node: { ...node, result, reason: fields.reason ?? "" } };
    }
    case "loop": {
      const name = (fields.name ?? "").trim() || "rows.csv";
      const text = fields.text ?? "";
      if (!text.trim()) return { ok: false, why: "Load a CSV file for the loop to go through." };
      const problem = checkCsvFile(name, text);
      if (problem) return { ok: false, why: problem };
      if (parseCsv(text).headers.length === 0) return { ok: false, why: `${name} has no header row.` };
      const { rows, ...settings } = node.data ?? {};
      // The chosen rows belong to the CSV they were chosen in.
      return { ok: true, node: { ...node, data: { ...settings, name, text, ...(rows && text === node.data?.text ? { rows } : {}) } } };
    }
    case "schedule": {
      const enabled = fields.enabled === "true";
      const kind = fields.kind;
      if (kind === "interval") {
        const minutes = Number(fields.minutes);
        if (!Number.isInteger(minutes) || minutes < 1) return { ok: false, why: "Enter at least 1 minute." };
        return { ok: true, node: { ...node, enabled, schedule: { kind: "interval", minutes } } };
      }
      const time = fields.time;
      if (!time) return { ok: false, why: "Enter a time." };
      if (kind === "weekdays") {
        const days = node.schedule.kind === "weekdays" ? node.schedule.days : [1, 2, 3, 4, 5];
        return { ok: true, node: { ...node, enabled, schedule: { kind: "weekdays", time, days } } };
      }
      return { ok: true, node: { ...node, enabled, schedule: { kind: "daily", time } } };
    }
    default:
      return { ok: true, node };
  }
}
