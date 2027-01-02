import { useId } from "react";
import { CHOICE_KINDS, CHOICE_LABELS, RULE_KINDS, RULE_LABELS, choiceKind, choiceOfKind, itemFieldOptions, rowColumnOptions, ruleKind, ruleOfKind, type ChoiceKind, type RuleKind } from "../../lib/tools/listBuilder";
import { choiceText } from "../../lib/tools/listText";
import { AGGREGATE_LABELS, OP_LABELS, TRANSFORM_KINDS, TRANSFORM_LABELS, changeAggregateFn, changeKind, moveStep, newAggregate, newTransform, removeStep, replaceStep } from "../../lib/tools/transformEdit";
import { inputRefs, isInputRef } from "../../lib/tools/inputs";
import { countAfter, traceTransforms, type StepTrace } from "../../lib/tools/transforms";
import { AGGREGATE_FNS, TRANSFORM_OPS, type Aggregate, type AggregateFn, type ItemRule, type ListItemChoice, type ListRef, type PlaceholderMapping, type Tool, type Transform, type TransformOp, type Where } from "../../lib/tools/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowDownIcon, TrashIcon } from "../shell/Icons";

const NONE_VALUE = "__none__";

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
    if (k === "input") onChange({ input: inputRefs(tool)[0]?.ref ?? "" });
    else if (k === "call") onChange({ call: { callId: tool.calls.find((c) => c.id !== ctx.callId)?.id ?? ctx.callId, path: "" } });
    else onChange({ fixed: "" });
  };
  const srcCall = value.call ? tool.calls.find((c) => c.id === value.call!.callId) : undefined;
  const srcLists = srcCall && !srcCall.pickRow ? (srcCall.lists ?? []) : [];
  return (
    <span className="lc-value">
      <Select value={kind} onValueChange={(v) => setKind(v as SourceKind)}>
        <SelectTrigger size="sm" className="w-auto min-w-[7rem]" aria-label={`${label}: where it comes from`}>
          <SelectValue>{SOURCE_LABELS[kind]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(SOURCE_LABELS) as SourceKind[]).map((k) => (
            <SelectItem key={k} value={k} disabled={k === "input" && inputRefs(tool).length === 0}>
              {SOURCE_LABELS[k]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {kind === "input" && (
        <Select value={value.input || NONE_VALUE} onValueChange={(v) => onChange({ input: v === NONE_VALUE ? "" : v })}>
          <SelectTrigger size="sm" className="w-auto min-w-[7rem]" aria-label={`${label}: input`}>
            <SelectValue>{inputRefs(tool).find((r) => r.ref === value.input)?.label ?? (value.input || "(choose an input)")}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {!isInputRef(tool, value.input ?? "") && <SelectItem value={value.input || NONE_VALUE}>{value.input || "(choose an input)"}</SelectItem>}
            {inputRefs(tool).map((r) => (
              <SelectItem key={r.ref} value={r.ref}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {kind === "fixed" && <Input type="text" className="h-7 px-2 text-xs" value={value.fixed ?? ""} aria-label={`${label}: text`} placeholder="Text to compare with" spellCheck={false} onChange={(e) => onChange({ fixed: e.target.value })} />}
      {kind === "call" && value.call && (
        <>
          <Select value={value.call.callId} onValueChange={(v) => onChange({ call: { callId: v, path: value.call!.path } })}>
            <SelectTrigger size="sm" className="w-auto min-w-[7rem]" aria-label={`${label}: request`}>
              <SelectValue>{srcCall?.name ?? "(a removed request)"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {!srcCall && <SelectItem value={value.call.callId}>(a removed request)</SelectItem>}
              {tool.calls.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {srcLists.length > 0 && (
            <Select
              value={value.call.list?.listId || NONE_VALUE}
              onValueChange={(v) => {
                const listId = v === NONE_VALUE ? "" : v;
                onChange({ call: { callId: value.call!.callId, path: value.call!.path, ...(listId ? { list: { listId, item: { kind: "ask" } as ItemRule } } : {}) } });
              }}
            >
              <SelectTrigger size="sm" className="w-auto min-w-[7rem]" aria-label={`${label}: list`}>
                <SelectValue>
                  {value.call.list?.listId
                    ? `List: ${srcLists.find((l) => l.id === value.call!.list!.listId)?.name ?? value.call.list.listId}`
                    : "Whole response"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Whole response</SelectItem>
                {srcLists.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    List: {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Input type="text" className="mono h-7 px-2 text-xs" value={value.call.path} aria-label={`${label}: field`} placeholder="$.id" spellCheck={false} onChange={(e) => onChange({ call: { ...value.call!, path: e.target.value } })} />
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
      <Input type="text" className="mono h-7 px-2 text-xs" list={listId} value={where.field} placeholder="$.status" aria-label={`${label}: field of the item`} spellCheck={false} onChange={(e) => onChange({ ...where, field: e.target.value })} />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
      <Select value={where.op} onValueChange={(v) => onChange({ ...where, op: v as "eq" | "ne" })}>
        <SelectTrigger size="sm" className="w-auto min-w-[4.5rem]" aria-label={`${label}: equals or not`}>
          <SelectValue>{where.op === "eq" ? "is" : "is not"}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="eq">is</SelectItem>
          <SelectItem value="ne">is not</SelectItem>
        </SelectContent>
      </Select>
      <ValueSourceEditor ctx={ctx} value={where.value} label={label} depth={depth} onChange={(value) => onChange({ ...where, value })} />
    </span>
  );
}

function RowNumber({ index, onChange, label }: { index: number; onChange: (i: number) => void; label: string }) {
  // Shown from 1; stored from 0, with negative numbers counting from the end.
  const shown = index >= 0 ? index + 1 : index;
  return (
    <Input
      type="number"
      className="lc-row-number h-7 px-2 text-xs"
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
      <Select value={kind} onValueChange={(v) => onChange(ruleOfKind(v as RuleKind, rule, field))}>
        <SelectTrigger size="sm" className="w-auto min-w-[7rem]" aria-label={`${label}: which item`}>
          <SelectValue>{RULE_LABELS[kind]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {RULE_KINDS.map((k) => (
            <SelectItem key={k} value={k}>
              {RULE_LABELS[k]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
      <Select value={kind} onValueChange={(v) => onChange(choiceOfKind(v as ChoiceKind, choice, field))}>
        <SelectTrigger size="sm" className="w-auto min-w-[7rem]" aria-label={`${label}: which item`}>
          <SelectValue>{kind === "list" ? inList : CHOICE_LABELS[kind]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {kinds.map((k) => (
            <SelectItem key={k} value={k}>
              {k === "list" ? inList : CHOICE_LABELS[k]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {choice?.kind === "index" && kind === "index" && <RowNumber index={choice.index} label={label} onChange={(index) => onChange({ kind: "index", index })} />}
      {choice?.kind === "where" && <WhereEditor ctx={ctx} where={choice} label={label} depth={depth} onChange={(w) => onChange({ kind: "where", ...w })} />}
      {choice?.kind === "all" && <Input type="text" className="lc-join h-7 px-2 text-xs" value={choice.join} aria-label={`${label}: join with`} title="Put this between the values" spellCheck={false} onChange={(e) => onChange({ ...choice, join: e.target.value })} />}
      {(choice?.kind === "all" || choice?.kind === "count") && (
        <Label className="check small lc-filter flex items-center gap-2">
          <Checkbox
            checked={!!choice.where}
            onCheckedChange={(checked) => onChange(checked === true ? { ...choice, where: { field, op: "eq", value: { fixed: "" } } } : withoutWhere(choice))}
          />
          <span>Only where…</span>
        </Label>
      )}
      {(choice?.kind === "all" || choice?.kind === "count") && where && <WhereEditor ctx={ctx} where={where} label={`${label} filter`} depth={depth} onChange={(w) => onChange({ ...choice, where: w })} />}
    </span>
  );
}

function withoutWhere(c: Extract<ListItemChoice, { kind: "all" | "count" }>): ListItemChoice {
  if (c.kind === "all") return { kind: "all", join: c.join };
  return { kind: "count" };
}

const itemsText = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;

export function transformSummary(before: number, trace: readonly StepTrace[]): string | null {
  if (trace.length === 0) return null;
  const after = countAfter(trace[trace.length - 1]);
  return after === null ? null : `${before} → ${itemsText(after)}`;
}

export function TransformEditor({ steps, items, onChange, label }: { steps: readonly Transform[]; items: readonly unknown[]; onChange: (steps: Transform[]) => void; label: string }) {
  const trace = traceTransforms(items, steps);
  const summary = transformSummary(items.length, trace);
  const failing = trace.some((t) => t.status === "failed");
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
        <p className={failing ? "small tone-bad cd-transform-result" : "small cd-transform-result"} role="status" aria-label={`${label} after the steps`}>
          {failing ? "A step below cannot run, so this list reads as empty until it is fixed." : items.length === 0 ? "Look up to see how many items are left." : summary}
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
              beforeCount={i === 0 ? items.length : countAfter(trace[i - 1])}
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
          <Button key={k} type="button" variant="secondary" size="xs" className="secondary" onClick={() => onChange([...steps, newTransform(k, trace.length > 0 ? trace[trace.length - 1].items : items)])}>
            + {TRANSFORM_LABELS[k]}
          </Button>
        ))}
      </div>
    </details>
  );
}

function StepPath({ value, options, onChange, label, placeholder = "$.status" }: { value: string; options: readonly string[]; onChange: (v: string) => void; label: string; placeholder?: string }) {
  const id = useId();
  return (
    <>
      <Input type="text" className="mono h-7 px-2 text-xs" list={id} value={value} placeholder={placeholder} aria-label={label} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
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
    <li className="cd-transform-step rounded-md border border-border/80 bg-card/50">
      <div className="cd-transform-head">
        <span className="cd-transform-num">{n}</span>
        <Select value={step.kind} onValueChange={(v) => onChange(changeKind(step, v as Transform["kind"], before))}>
          <SelectTrigger size="sm" className="w-auto min-w-[6.5rem]" aria-label={`${name}: kind`}>
            <SelectValue>{TRANSFORM_LABELS[step.kind]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {TRANSFORM_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {TRANSFORM_LABELS[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {trace.status === "ok" && beforeCount !== null && (
          <span className="muted small cd-transform-count">
            {beforeCount} → {trace.after}
          </span>
        )}
        <span className="cd-transform-tools">
          <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" aria-label={`Move ${name} up`} title="Run this step earlier" disabled={index === 0} onClick={() => onMove(index - 1)}>
            <span className="cd-flip">
              <ArrowDownIcon />
            </span>
          </Button>
          <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" aria-label={`Move ${name} down`} title="Run this step later" disabled={index === count - 1} onClick={() => onMove(index + 1)}>
            <ArrowDownIcon />
          </Button>
          <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" aria-label={`Remove ${name}`} title="Remove this step" onClick={onRemove}>
            <TrashIcon />
          </Button>
        </span>
      </div>
      <div className="cd-transform-body">
        {step.kind === "where" && (
          <>
            <StepPath value={step.path} options={options} label={`${name}: field`} onChange={(path) => onChange({ ...step, path })} />
            <Select value={step.op} onValueChange={(v) => onChange({ ...step, op: v as TransformOp })}>
              <SelectTrigger size="sm" className="w-auto min-w-[6.5rem]" aria-label={`${name}: comparison`}>
                <SelectValue>{OP_LABELS[step.op]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {TRANSFORM_OPS.map((op) => (
                  <SelectItem key={op} value={op}>
                    {OP_LABELS[op]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {step.op !== "exists" && <Input type="text" className="h-7 px-2 text-xs" value={step.value} placeholder="value" aria-label={`${name}: value`} spellCheck={false} onChange={(e) => onChange({ ...step, value: e.target.value })} />}
          </>
        )}
        {step.kind === "sort" && (
          <>
            <StepPath value={step.path} options={options} label={`${name}: field`} onChange={(path) => onChange({ ...step, path })} />
            <Select value={step.dir} onValueChange={(v) => onChange({ ...step, dir: v === "desc" ? "desc" : "asc" })}>
              <SelectTrigger size="sm" className="w-auto min-w-[7rem]" aria-label={`${name}: direction`}>
                <SelectValue>{step.dir === "desc" ? "Largest first" : "Smallest first"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="asc">Smallest first</SelectItem>
                <SelectItem value="desc">Largest first</SelectItem>
              </SelectContent>
            </Select>
          </>
        )}
        {step.kind === "limit" && (
          <Label className="small flex items-center gap-2">
            Keep the first
            <Input type="number" className="h-7 px-2 text-xs" min={0} step={1} value={Number.isFinite(step.count) ? step.count : 0} aria-label={`${name}: how many`} onChange={(e) => onChange({ ...step, count: Math.max(0, Math.floor(Number(e.target.value)) || 0) })} />
          </Label>
        )}
        {step.kind === "group" && <GroupStep name={name} step={step} options={options} before={before} onChange={onChange} />}
        {step.kind === "compute" && (
          <>
            <Input type="text" className="lc-compute-name h-7 px-2 text-xs" value={step.name} placeholder="new field" aria-label={`${name}: name of the new field`} spellCheck={false} onChange={(e) => onChange({ ...step, name: e.target.value })} />
            <span className="muted">=</span>
            <Input type="text" className="mono lc-compute-expr h-7 px-2 text-xs" value={step.expr} placeholder="$.price * $.qty" aria-label={`${name}: expression`} spellCheck={false} onChange={(e) => onChange({ ...step, expr: e.target.value })} />
          </>
        )}
      </div>
      {step.kind === "compute" && trace.status !== "failed" && <p className="small muted cd-transform-note">Numbers, "text", field paths, + - * / and brackets. + joins text. An item that has no value for a field gets no new field.</p>}
      {step.kind === "group" && trace.status !== "failed" && <p className="small muted cd-transform-note">{step.by.trim() === "" ? "One item for the whole list. A Number block can read each number from it." : "One item per value, with the value in key."}</p>}
      {trace.status === "failed" && (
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
      <Label className="small flex items-center gap-2">
        Group by
        <StepPath value={step.by} options={options} label={`${name}: group by`} placeholder="(the whole list)" onChange={(by) => onChange({ ...step, by })} />
      </Label>
      {step.aggregates.map((a, i) => (
        <div key={i} className="cd-transform-aggregate">
          <Input type="text" className="h-7 px-2 text-xs" value={a.name} placeholder="name" aria-label={`${name}: number ${i + 1} name`} spellCheck={false} onChange={(e) => setAggregate(i, { ...a, name: e.target.value })} />
          <Select value={a.fn} onValueChange={(v) => setAggregate(i, changeAggregateFn(a, v as AggregateFn, before))}>
            <SelectTrigger size="sm" className="w-auto min-w-[6.5rem]" aria-label={`${name}: number ${i + 1} adds up by`}>
              <SelectValue>{AGGREGATE_LABELS[a.fn]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {AGGREGATE_FNS.map((fn) => (
                <SelectItem key={fn} value={fn}>
                  {AGGREGATE_LABELS[fn]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {(a.fn !== "count" || a.path !== undefined) && (
            <StepPath value={a.path ?? ""} options={options} label={`${name}: number ${i + 1} field`} onChange={(path) => setAggregate(i, a.fn === "count" ? (path === "" ? { name: a.name, fn: "count" } : { ...a, path }) : { ...a, path })} />
          )}
          <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" aria-label={`Remove number ${i + 1} from ${name}`} title="Remove this number" onClick={() => onChange({ ...step, aggregates: step.aggregates.filter((_, j) => j !== i) })}>
            <TrashIcon />
          </Button>
        </div>
      ))}
      <Button type="button" variant="link" size="xs" className="link-btn small" onClick={() => onChange({ ...step, aggregates: [...step.aggregates, newAggregate(step.aggregates, before)] })}>
        + Add a number
      </Button>
    </div>
  );
}
