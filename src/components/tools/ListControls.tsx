import { useId } from "react";
import { CHOICE_KINDS, CHOICE_LABELS, RULE_KINDS, RULE_LABELS, choiceKind, choiceOfKind, itemFieldOptions, rowColumnOptions, ruleKind, ruleOfKind, type ChoiceKind, type RuleKind } from "../../lib/tools/listBuilder";
import { choiceText } from "../../lib/tools/listText";
import { AGGREGATE_LABELS, OP_LABELS, TRANSFORM_KINDS, TRANSFORM_LABELS, changeAggregateFn, changeKind, moveStep, newAggregate, newTransform, removeStep, replaceStep } from "../../lib/tools/transformEdit";
import { traceTransforms, type StepTrace } from "../../lib/tools/transforms";
import { AGGREGATE_FNS, TRANSFORM_OPS, type Aggregate, type AggregateFn, type ItemRule, type ListItemChoice, type ListRef, type PlaceholderMapping, type Tool, type Transform, type TransformOp, type Where } from "../../lib/tools/types";
import { ArrowDownIcon, TrashIcon } from "../shell/Icons";

/**
 * The controls that say which item of a list a value comes from, shared by the Calls column (a list's own rule)
 * and the Connect dialog (one value's choice). Every control edits plain data; the parent keeps the tool.
 */

export interface ListCtx {
  tool: Tool;
  /** The call that owns the list. */
  callId: string;
  /** Items of the list in the sample response, to suggest fields. */
  items: readonly unknown[];
}

type SourceKind = "input" | "call" | "fixed";

function sourceKind(m: PlaceholderMapping): SourceKind {
  return m.input !== undefined ? "input" : m.call ? "call" : "fixed";
}

const SOURCE_LABELS: Record<SourceKind, string> = { input: "An input", call: "Another request's field", fixed: "Fixed text" };

/** What a "where" compares with: an input, fixed text, or a field of a request (optionally from one of its lists). */
export function ValueSourceEditor({ ctx, value, onChange, label, depth = 0 }: { ctx: ListCtx; value: PlaceholderMapping; onChange: (m: PlaceholderMapping) => void; label: string; depth?: number }) {
  const kind = sourceKind(value);
  const { tool } = ctx;
  const setKind = (k: SourceKind) => {
    if (k === kind) return;
    if (k === "input") onChange({ input: tool.inputs[0]?.name ?? "" });
    else if (k === "call") onChange({ call: { callId: tool.calls.find((c) => c.id !== ctx.callId)?.id ?? ctx.callId, path: "" } });
    else onChange({ fixed: "" });
  };
  const srcCall = value.call ? tool.calls.find((c) => c.id === value.call!.callId) : undefined;
  const srcLists = srcCall && !srcCall.pickRow ? (srcCall.lists ?? []) : [];
  return (
    <span className="lc-value">
      <select value={kind} aria-label={`${label}: where it comes from`} onChange={(e) => setKind(e.target.value as SourceKind)}>
        {(Object.keys(SOURCE_LABELS) as SourceKind[]).map((k) => (
          <option key={k} value={k} disabled={k === "input" && tool.inputs.length === 0}>
            {SOURCE_LABELS[k]}
          </option>
        ))}
      </select>
      {kind === "input" && (
        <select value={value.input ?? ""} aria-label={`${label}: input`} onChange={(e) => onChange({ input: e.target.value })}>
          {!tool.inputs.some((i) => i.name === value.input) && <option value={value.input}>{value.input || "(choose an input)"}</option>}
          {tool.inputs.map((i) => (
            <option key={i.name} value={i.name}>
              {i.label || i.name}
            </option>
          ))}
        </select>
      )}
      {kind === "fixed" && <input type="text" value={value.fixed ?? ""} aria-label={`${label}: text`} placeholder="Text to compare with" spellCheck={false} onChange={(e) => onChange({ fixed: e.target.value })} />}
      {kind === "call" && value.call && (
        <>
          <select value={value.call.callId} aria-label={`${label}: request`} onChange={(e) => onChange({ call: { callId: e.target.value, path: value.call!.path } })}>
            {!srcCall && <option value={value.call.callId}>(a removed request)</option>}
            {tool.calls.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {srcLists.length > 0 && (
            <select
              value={value.call.list?.listId ?? ""}
              aria-label={`${label}: list`}
              onChange={(e) => onChange({ call: { callId: value.call!.callId, path: value.call!.path, ...(e.target.value ? { list: { listId: e.target.value, item: { kind: "ask" } as ItemRule } } : {}) } })}
            >
              <option value="">Whole response</option>
              {srcLists.map((l) => (
                <option key={l.id} value={l.id}>
                  List: {l.name}
                </option>
              ))}
            </select>
          )}
          <input type="text" className="mono" value={value.call.path} aria-label={`${label}: field`} placeholder="$.id" spellCheck={false} onChange={(e) => onChange({ call: { ...value.call!, path: e.target.value } })} />
          {value.call.list && depth < 1 && (
            <ChoiceEditor ctx={{ ...ctx, callId: value.call.callId, items: [] }} listRule={srcLists.find((l) => l.id === value.call!.list!.listId)?.choose} choice={value.call.list.item} onChange={(item) => onChange({ call: { ...value.call!, list: withItem(value.call!.list!, item) } })} label={`${label}: item`} depth={depth + 1} />
          )}
        </>
      )}
    </span>
  );
}

function withItem(ref: ListRef, item: ListItemChoice | undefined): ListRef {
  return item ? { listId: ref.listId, item } : { listId: ref.listId };
}

/** "Where field = value": the field is a path inside an item. */
export function WhereEditor({ ctx, where, onChange, label, depth = 0 }: { ctx: ListCtx; where: Where; onChange: (w: Where) => void; label: string; depth?: number }) {
  const listId = useId();
  const options = itemFieldOptions(ctx.items[0]);
  return (
    <span className="lc-where">
      <input type="text" className="mono" list={listId} value={where.field} placeholder="$.status" aria-label={`${label}: field of the item`} spellCheck={false} onChange={(e) => onChange({ ...where, field: e.target.value })} />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
      <select value={where.op} aria-label={`${label}: equals or not`} onChange={(e) => onChange({ ...where, op: e.target.value as "eq" | "ne" })}>
        <option value="eq">is</option>
        <option value="ne">is not</option>
      </select>
      <ValueSourceEditor ctx={ctx} value={where.value} label={label} depth={depth} onChange={(value) => onChange({ ...where, value })} />
    </span>
  );
}

function RowNumber({ index, onChange, label }: { index: number; onChange: (i: number) => void; label: string }) {
  // Shown from 1; stored from 0, with negative numbers counting from the end.
  const shown = index >= 0 ? index + 1 : index;
  return (
    <input
      type="number"
      className="lc-row-number"
      value={shown}
      aria-label={`${label}: row number`}
      title="1 is the first row. -1 is the last."
      onChange={(e) => {
        const n = Math.trunc(Number(e.target.value));
        if (!Number.isFinite(n) || n === 0) return;
        onChange(n > 0 ? n - 1 : n);
      }}
    />
  );
}

/** A list's own rule: which item it hands on by default. */
export function RuleEditor({ ctx, rule, onChange, label }: { ctx: ListCtx; rule: ItemRule; onChange: (r: ItemRule) => void; label: string }) {
  const kind = ruleKind(rule);
  const field = itemFieldOptions(ctx.items[0])[0] ?? "";
  return (
    <span className="lc-rule">
      <select value={kind} aria-label={`${label}: which item`} onChange={(e) => onChange(ruleOfKind(e.target.value as RuleKind, rule, field))}>
        {RULE_KINDS.map((k) => (
          <option key={k} value={k}>
            {RULE_LABELS[k]}
          </option>
        ))}
      </select>
      {kind === "index" && rule.kind === "index" && <RowNumber index={rule.index} label={label} onChange={(index) => onChange({ kind: "index", index })} />}
      {rule.kind === "where" && <WhereEditor ctx={ctx} where={rule} label={label} onChange={(w) => onChange({ kind: "where", ...w })} />}
    </span>
  );
}

/** One value's choice of item: the list's own rule, a different rule, all items joined, or how many. */
export function ChoiceEditor({ ctx, listRule, choice, onChange, label, depth = 0, eachAllowed }: { ctx: ListCtx; listRule: ItemRule | undefined; choice: ListItemChoice | undefined; onChange: (c: ListItemChoice | undefined) => void; label: string; depth?: number; eachAllowed?: boolean }) {
  const kind = choiceKind(choice);
  const field = itemFieldOptions(ctx.items[0])[0] ?? "";
  // "Each item" is offered only for a request's own value, and only where no other value of that request already runs it once per item.
  const kinds = CHOICE_KINDS.filter((k) => (k !== "each" || eachAllowed || choice?.kind === "each") && ((k !== "where" && k !== "all" && k !== "count") || depth < 1 || k === "where"));
  const inList = listRule ? `Same as the list (${choiceText(listRule, ctx.tool)})` : CHOICE_LABELS.list;
  const where = choice?.kind === "where" ? choice : (choice?.kind === "all" || choice?.kind === "count") && choice.where ? choice.where : null;
  return (
    <span className="lc-choice">
      <select value={kind} aria-label={`${label}: which item`} onChange={(e) => onChange(choiceOfKind(e.target.value as ChoiceKind, choice, field))}>
        {kinds.map((k) => (
          <option key={k} value={k}>
            {k === "list" ? inList : CHOICE_LABELS[k]}
          </option>
        ))}
      </select>
      {choice?.kind === "index" && kind === "index" && <RowNumber index={choice.index} label={label} onChange={(index) => onChange({ kind: "index", index })} />}
      {choice?.kind === "where" && <WhereEditor ctx={ctx} where={choice} label={label} depth={depth} onChange={(w) => onChange({ kind: "where", ...w })} />}
      {choice?.kind === "all" && <input type="text" className="lc-join" value={choice.join} aria-label={`${label}: join with`} title="Put this between the values" spellCheck={false} onChange={(e) => onChange({ ...choice, join: e.target.value })} />}
      {(choice?.kind === "all" || choice?.kind === "count") && (
        <label className="check small lc-filter">
          <input
            type="checkbox"
            checked={!!choice.where}
            onChange={(e) => onChange(e.target.checked ? { ...choice, where: { field, op: "eq", value: { fixed: "" } } } : withoutWhere(choice))}
          />
          <span>Only where…</span>
        </label>
      )}
      {(choice?.kind === "all" || choice?.kind === "count") && where && <WhereEditor ctx={ctx} where={where} label={`${label} filter`} depth={depth} onChange={(w) => onChange({ ...choice, where: w })} />}
    </span>
  );
}

function withoutWhere(c: Extract<ListItemChoice, { kind: "all" | "count" }>): ListItemChoice {
  if (c.kind === "all") return { kind: "all", join: c.join };
  return { kind: "count" };
}

// ---- Transform: the steps that reshape a list before anything reads it ----

const itemsText = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;

/** "42 → 7 items": the sample before the steps and after them. Null while a step cannot run. */
export function transformSummary(before: number, trace: readonly StepTrace[]): string | null {
  if (trace.length === 0) return null;
  const after = trace[trace.length - 1].after;
  return after === null ? null : `${before} → ${itemsText(after)}`;
}

/**
 * The Transform section of a list: filter, sort, limit, group and add-a-field steps, run in order before any block, value or pick reads the list.
 * `items` is the sample list as the response has it; each step's paths are suggested from what the step before it leaves.
 */
export function TransformEditor({ steps, items, onChange, label }: { steps: readonly Transform[]; items: readonly unknown[]; onChange: (steps: Transform[]) => void; label: string }) {
  const trace = traceTransforms(items, steps);
  const summary = transformSummary(items.length, trace);
  const failing = trace.some((t) => t.error !== null);
  return (
    <details className="cd-transform" open={steps.length > 0 ? true : undefined}>
      <summary>
        Transform
        {steps.length > 0 && (
          <span className="muted small cd-transform-count">
            {" "}
            · {steps.length} {steps.length === 1 ? "step" : "steps"}
            {summary ? ` · ${summary}` : ""}
          </span>
        )}
      </summary>
      <p className="small muted">Filter, sort, cut, group or add fields to {label} before anything reads it. Steps run in the order shown.</p>
      {steps.length > 0 && (
        <p className={failing ? "small tone-bad cd-transform-result" : "small cd-transform-result"} role="status" aria-label={`Sample of ${label} after the steps`}>
          {failing ? "A step below cannot run, so this list reads as empty until it is fixed." : items.length === 0 ? "Run with sample to see how many items are left." : summary}
        </p>
      )}
      {steps.length > 0 && (
        <ol className="cd-transform-steps" aria-label={`Transform steps of ${label}`}>
          {steps.map((step, i) => (
            <TransformStep
              key={i}
              index={i}
              count={steps.length}
              step={step}
              before={i === 0 ? items : trace[i - 1].items}
              beforeCount={i === 0 ? items.length : trace[i - 1].after}
              trace={trace[i]}
              onChange={(next) => onChange(replaceStep(steps, i, next))}
              onMove={(to) => onChange(moveStep(steps, i, to))}
              onRemove={() => onChange(removeStep(steps, i))}
            />
          ))}
        </ol>
      )}
      <div className="cd-transform-add" role="group" aria-label={`Add a step to ${label}`}>
        {TRANSFORM_KINDS.map((k) => (
          <button key={k} type="button" className="secondary" onClick={() => onChange([...steps, newTransform(k, trace.length > 0 ? trace[trace.length - 1].items : items)])}>
            + {TRANSFORM_LABELS[k]}
          </button>
        ))}
      </div>
    </details>
  );
}

function StepPath({ value, options, onChange, label, placeholder = "$.status" }: { value: string; options: readonly string[]; onChange: (v: string) => void; label: string; placeholder?: string }) {
  const id = useId();
  return (
    <>
      <input type="text" className="mono" list={id} value={value} placeholder={placeholder} aria-label={label} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
      <datalist id={id}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </>
  );
}

function TransformStep({ index, count, step, before, beforeCount, trace, onChange, onMove, onRemove }: { index: number; count: number; step: Transform; before: readonly unknown[]; beforeCount: number | null; trace: StepTrace; onChange: (s: Transform) => void; onMove: (to: number) => void; onRemove: () => void }) {
  const n = index + 1;
  const options = rowColumnOptions(before);
  const name = `Step ${n}`;
  return (
    <li className="cd-transform-step">
      <div className="cd-transform-head">
        <span className="cd-transform-num">{n}</span>
        <select value={step.kind} aria-label={`${name}: kind`} onChange={(e) => onChange(changeKind(step, e.target.value as Transform["kind"], before))}>
          {TRANSFORM_KINDS.map((k) => (
            <option key={k} value={k}>
              {TRANSFORM_LABELS[k]}
            </option>
          ))}
        </select>
        {trace.after !== null && beforeCount !== null && (
          <span className="muted small cd-transform-count">
            {beforeCount} → {trace.after}
          </span>
        )}
        <span className="cd-transform-tools">
          <button type="button" className="icon-btn" aria-label={`Move ${name} up`} title="Run this step earlier" disabled={index === 0} onClick={() => onMove(index - 1)}>
            <span className="cd-flip">
              <ArrowDownIcon />
            </span>
          </button>
          <button type="button" className="icon-btn" aria-label={`Move ${name} down`} title="Run this step later" disabled={index === count - 1} onClick={() => onMove(index + 1)}>
            <ArrowDownIcon />
          </button>
          <button type="button" className="icon-btn" aria-label={`Remove ${name}`} title="Remove this step" onClick={onRemove}>
            <TrashIcon />
          </button>
        </span>
      </div>
      <div className="cd-transform-body">
        {step.kind === "where" && (
          <>
            <StepPath value={step.path} options={options} label={`${name}: field`} onChange={(path) => onChange({ ...step, path })} />
            <select value={step.op} aria-label={`${name}: comparison`} onChange={(e) => onChange({ ...step, op: e.target.value as TransformOp })}>
              {TRANSFORM_OPS.map((op) => (
                <option key={op} value={op}>
                  {OP_LABELS[op]}
                </option>
              ))}
            </select>
            {step.op !== "exists" && <input type="text" value={step.value} placeholder="value" aria-label={`${name}: value`} spellCheck={false} onChange={(e) => onChange({ ...step, value: e.target.value })} />}
          </>
        )}
        {step.kind === "sort" && (
          <>
            <StepPath value={step.path} options={options} label={`${name}: field`} onChange={(path) => onChange({ ...step, path })} />
            <select value={step.dir} aria-label={`${name}: direction`} onChange={(e) => onChange({ ...step, dir: e.target.value === "desc" ? "desc" : "asc" })}>
              <option value="asc">Smallest first</option>
              <option value="desc">Largest first</option>
            </select>
          </>
        )}
        {step.kind === "limit" && (
          <label className="small">
            Keep the first
            <input type="number" min={0} step={1} value={Number.isFinite(step.count) ? step.count : 0} aria-label={`${name}: how many`} onChange={(e) => onChange({ ...step, count: Math.max(0, Math.floor(Number(e.target.value)) || 0) })} />
          </label>
        )}
        {step.kind === "group" && <GroupStep name={name} step={step} options={options} before={before} onChange={onChange} />}
        {step.kind === "compute" && (
          <>
            <input type="text" className="lc-compute-name" value={step.name} placeholder="new field" aria-label={`${name}: name of the new field`} spellCheck={false} onChange={(e) => onChange({ ...step, name: e.target.value })} />
            <span className="muted">=</span>
            <input type="text" className="mono lc-compute-expr" value={step.expr} placeholder="$.price * $.qty" aria-label={`${name}: expression`} spellCheck={false} onChange={(e) => onChange({ ...step, expr: e.target.value })} />
          </>
        )}
      </div>
      {step.kind === "compute" && !trace.error && <p className="small muted cd-transform-note">Numbers, "text", field paths, + - * / and brackets. + joins text. An item that has no value for a field gets no new field.</p>}
      {step.kind === "group" && !trace.error && <p className="small muted cd-transform-note">{step.by.trim() === "" ? "One item for the whole list. A Number block can read each number from it." : "One item per value, with the value in key."}</p>}
      {trace.error && (
        <p className="small tone-bad cd-transform-error" role="alert">
          {trace.error}
        </p>
      )}
    </li>
  );
}

function GroupStep({ name, step, options, before, onChange }: { name: string; step: Extract<Transform, { kind: "group" }>; options: readonly string[]; before: readonly unknown[]; onChange: (s: Transform) => void }) {
  const setAggregate = (i: number, a: Aggregate) => onChange({ ...step, aggregates: step.aggregates.map((x, j) => (j === i ? a : x)) });
  return (
    <div className="cd-transform-group">
      <label className="small">
        Group by
        <StepPath value={step.by} options={options} label={`${name}: group by`} placeholder="(the whole list)" onChange={(by) => onChange({ ...step, by })} />
      </label>
      {step.aggregates.map((a, i) => (
        <div key={i} className="cd-transform-aggregate">
          <input type="text" value={a.name} placeholder="name" aria-label={`${name}: number ${i + 1} name`} spellCheck={false} onChange={(e) => setAggregate(i, { ...a, name: e.target.value })} />
          <select value={a.fn} aria-label={`${name}: number ${i + 1} adds up by`} onChange={(e) => setAggregate(i, changeAggregateFn(a, e.target.value as AggregateFn, before))}>
            {AGGREGATE_FNS.map((fn) => (
              <option key={fn} value={fn}>
                {AGGREGATE_LABELS[fn]}
              </option>
            ))}
          </select>
          {(a.fn !== "count" || a.path !== undefined) && (
            <StepPath value={a.path ?? ""} options={options} label={`${name}: number ${i + 1} field`} onChange={(path) => setAggregate(i, a.fn === "count" ? (path === "" ? { name: a.name, fn: "count" } : { ...a, path }) : { ...a, path })} />
          )}
          <button type="button" className="icon-btn" aria-label={`Remove number ${i + 1} from ${name}`} title="Remove this number" onClick={() => onChange({ ...step, aggregates: step.aggregates.filter((_, j) => j !== i) })}>
            <TrashIcon />
          </button>
        </div>
      ))}
      <button type="button" className="link-btn small" onClick={() => onChange({ ...step, aggregates: [...step.aggregates, newAggregate(step.aggregates, before)] })}>
        + Add a number
      </button>
    </div>
  );
}
