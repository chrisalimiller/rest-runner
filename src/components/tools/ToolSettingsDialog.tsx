import { useState } from "react";
import { addDerived, addInput, parseOptions, removeDerived, removeInput, updateDerived, updateInput, type InputPatch } from "../../lib/tools/builder";
import { derivedError, evaluateDerived, INPUT_KIND_LABELS, resolveInputs } from "../../lib/tools/inputs";
import { joinRange, splitRange } from "../../lib/tools/dates";
import { setSectionsAsTabs } from "../../lib/tools/layout";
import { refreshFromValue, refreshLabel, withRefresh } from "../../lib/tools/refresh";
import { INPUT_KINDS, REFRESH_SECONDS, type Tool, type ToolInput } from "../../lib/tools/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { TrashIcon, CloseIcon } from "../shell/Icons";
import { Modal } from "../shell/Modal";

const NONE_VALUE = "__none__";

interface Props {
  tool: Tool;
  onChange: (tool: Tool) => void;
  onClose: () => void;
  /** Which part to start at. */
  focus?: "inputs" | "settings";
}

/** Tool-level settings in Build mode: name, description, inputs, and how lookups run. Edits go to the draft at once. */
export function ToolSettingsDialog({ tool, onChange, onClose, focus = "settings" }: Props) {
  const names = tool.inputs.map((i) => i.name);
  const dupes = new Set(names.filter((n, i) => names.indexOf(n) !== i));
  return (
    <Modal label="Tool settings" onClose={onClose} className="tool-settings-dialog rounded-lg border border-border bg-popover text-popover-foreground shadow-[0_16px_40px_-8px_rgba(1,4,9,0.72),0_4px_14px_-4px_rgba(1,4,9,0.48),inset_0_1px_0_0_rgba(255,255,255,0.05)]">
      <div className="modal-head border-b border-border/80">
        <h3>Tool settings</h3>
        <Button type="button" variant="ghost" size="icon-sm" className="icon-btn" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </Button>
      </div>
      <div className="cd-body ts-body">
        <section className="ts-section" aria-label="About">
          <Label className="field flex-col items-stretch gap-1">
            Name
            <Input type="text" value={tool.name} onChange={(e) => onChange({ ...tool, name: e.target.value })} autoFocus={focus === "settings"} />
          </Label>
          <Label className="field flex-col items-stretch gap-1">
            Description
            <Input type="text" value={tool.description} placeholder="What this tool is for" onChange={(e) => onChange({ ...tool, description: e.target.value })} />
          </Label>
        </section>
        <Separator />
        <section className="ts-section" aria-label="Inputs">
          <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Inputs</h4>
          <p className="small muted text-muted-foreground">What the person types or picks before pressing Look up. Requests can use an input wherever they have a placeholder; a date range gives {"{{name.from}}"} and {"{{name.to}}"}.</p>
          {tool.inputs.length === 0 && <p className="muted small text-muted-foreground">No inputs yet.</p>}
          <ul className="ts-inputs">
            {tool.inputs.map((i, idx) => (
              <InputRow key={idx} input={i} tool={tool} duplicate={dupes.has(i.name)} autoFocus={focus === "inputs" && idx === 0} onChange={(patch) => onChange(updateInput(tool, i.name, patch))} onRemove={() => onChange(removeInput(tool, i.name))} />
            ))}
          </ul>
          <Button type="button" variant="secondary" size="sm" className="secondary" onClick={() => onChange(addInput(tool).tool)}>
            Add input
          </Button>
        </section>
        <Separator />
        <DerivedSection tool={tool} onChange={onChange} />
        <Separator />
        <section className="ts-section" aria-label="Lookups">
          <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Lookups</h4>
          <Label className="check flex items-center gap-2 font-normal">
            <Checkbox checked={tool.settings.runOnOpen} onCheckedChange={(checked) => onChange({ ...tool, settings: { ...tool.settings, runOnOpen: checked === true } })} />
            <span>Look up when the tool is opened</span>
          </Label>
          <Label className="field flex-col items-stretch gap-1">
            Refresh by itself
            <Select
              value={tool.refresh?.everySeconds !== undefined ? String(tool.refresh.everySeconds) : NONE_VALUE}
              onValueChange={(v) => onChange(withRefresh(tool, refreshFromValue(v === NONE_VALUE ? "" : v)))}
            >
              <SelectTrigger>
                <SelectValue>
                  {tool.refresh?.everySeconds !== undefined ? `Every ${refreshLabel(tool.refresh.everySeconds)}` : refreshLabel(undefined)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>{refreshLabel(undefined)}</SelectItem>
                {REFRESH_SECONDS.map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    Every {refreshLabel(n)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Label>
          <p className="small muted text-muted-foreground">Looks up again while the tool is open and you are not editing, and keeps the answers on screen if a call fails. It never presses an Action button. It starts after the first Look up; turn on "Look up when the tool is opened" to start with the tool.</p>
          <Label className="check flex items-center gap-2 font-normal">
            <Checkbox checked={tool.settings.keepHistory} onCheckedChange={(checked) => onChange({ ...tool, settings: { ...tool.settings, keepHistory: checked === true } })} />
            <span>Keep recent lookups. Turning this off and saving removes the ones kept.</span>
          </Label>
        </section>
        <Separator />
        <section className="ts-section" aria-label="Layout">
          <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Layout</h4>
          <Label className="check flex items-center gap-2 font-normal">
            <Checkbox
              checked={tool.layout?.tabs === true}
              disabled={(tool.layout?.sections.length ?? 0) === 0}
              onCheckedChange={(checked) => onChange(setSectionsAsTabs(tool, checked === true))}
            />
            <span>Show sections as tabs</span>
          </Label>
          <p className="small muted text-muted-foreground">
            {(tool.layout?.sections.length ?? 0) === 0
              ? "Press Edit, then Add section, to group blocks into collapsible sections or tabs."
              : "When off, each section stacks on the page and can be collapsed. Blocks outside any section stay pinned above."}
          </p>
        </section>
      </div>
      <div className="modal-foot border-t border-border/80">
        <span className="muted small text-muted-foreground">Edits join your unsaved changes. Save the tool to keep them.</span>
        <Button type="button" variant="secondary" size="sm" className="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  );
}

function numberPatch(text: string): number | undefined {
  const n = Number(text);
  return text.trim() === "" || Number.isNaN(n) ? undefined : n;
}

function InputRow({ input, tool, duplicate, autoFocus, onChange, onRemove }: { input: ToolInput; tool: Tool; duplicate: boolean; autoFocus: boolean; onChange: (patch: InputPatch) => void; onRemove: () => void }) {
  // The choices are typed one per line; the text is kept here so a half-typed line is not tidied away.
  const [options, setOptions] = useState(input.kind === "dropdown" ? input.options.join("\n") : "");
  const range = splitRange(input.default ?? "");
  return (
    <li className="ts-input rounded-md border border-border/80 bg-card/50 p-3">
      <div className="ts-input-main">
        <Label className="field small flex-col items-stretch gap-1">
          Name
          <Input type="text" className="mono h-7 text-xs" value={input.name} aria-invalid={duplicate || input.name.trim() === ""} onChange={(e) => onChange({ name: e.target.value })} spellCheck={false} autoFocus={autoFocus} />
        </Label>
        <Label className="field small flex-col items-stretch gap-1">
          Label
          <Input type="text" className="h-7 text-xs" value={input.label} onChange={(e) => onChange({ label: e.target.value })} />
        </Label>
        <Label className="field small flex-col items-stretch gap-1">
          Type
          <Select value={input.kind} onValueChange={(v) => onChange({ kind: v as ToolInput["kind"], ...(v === "dropdown" ? { options: parseOptions(options) } : {}) })}>
            <SelectTrigger size="sm">
              <SelectValue>{INPUT_KIND_LABELS[input.kind]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {INPUT_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {INPUT_KIND_LABELS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Label>
        {input.kind !== "date-range" && (
          <Label className="field small flex-col items-stretch gap-1">
            Default
            {input.kind === "toggle" ? (
              <Select value={input.default ?? "false"} onValueChange={(v) => onChange({ default: v })}>
                <SelectTrigger size="sm">
                  <SelectValue>{(input.default ?? "false") === "true" ? "On" : "Off"}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="false">Off</SelectItem>
                  <SelectItem value="true">On</SelectItem>
                </SelectContent>
              </Select>
            ) : (
              <Input type={input.kind === "number" ? "number" : input.kind === "date" ? "date" : "text"} className="h-7 text-xs" value={input.default ?? ""} step={input.kind === "number" ? (input.step ?? "any") : undefined} onChange={(e) => onChange({ default: e.target.value })} />
            )}
          </Label>
        )}
        <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" aria-label={`Remove input ${input.name}`} title="Remove" onClick={onRemove}>
          <TrashIcon />
        </Button>
      </div>
      {duplicate && <p className="small tone-bad">Another input has this name. Names must be different.</p>}
      {input.kind === "dropdown" && (
        <Label className="field small flex-col items-stretch gap-1">
          Choices, one per line
          <Textarea
            rows={3}
            className="text-xs"
            value={options}
            onChange={(e) => {
              setOptions(e.target.value);
              onChange({ options: parseOptions(e.target.value) });
            }}
          />
        </Label>
      )}
      {input.kind === "number" && (
        <div className="ts-input-extra">
          <Label className="field small flex-col items-stretch gap-1">
            Smallest
            <Input type="number" step="any" className="h-7 text-xs" value={input.min ?? ""} onChange={(e) => onChange({ min: numberPatch(e.target.value) })} />
          </Label>
          <Label className="field small flex-col items-stretch gap-1">
            Largest
            <Input type="number" step="any" className="h-7 text-xs" value={input.max ?? ""} onChange={(e) => onChange({ max: numberPatch(e.target.value) })} />
          </Label>
          <Label className="field small flex-col items-stretch gap-1">
            Step of the arrows
            <Input type="number" step="any" min="0" className="h-7 text-xs" value={input.step ?? ""} onChange={(e) => onChange({ step: numberPatch(e.target.value) })} />
          </Label>
        </div>
      )}
      {input.kind === "date-range" && (
        <div className="ts-input-extra">
          <Label className="field small flex-col items-stretch gap-1">
            Default from
            <Input type="date" className="h-7 text-xs" value={range.from} onChange={(e) => onChange({ default: joinRange(e.target.value, range.to) })} />
          </Label>
          <Label className="field small flex-col items-stretch gap-1">
            Default to
            <Input type="date" className="h-7 text-xs" value={range.to} onChange={(e) => onChange({ default: joinRange(range.from, e.target.value) })} />
          </Label>
          <p className="small muted text-muted-foreground">Requests use {`{{${input.name}.from}}`} and {`{{${input.name}.to}}`}, as 2026-12-15.</p>
        </div>
      )}
      {input.kind === "toggle" && (
        <div className="ts-input-extra">
          <Label className="field small flex-col items-stretch gap-1">
            Request gets, when on
            <Input type="text" className="h-7 text-xs" value={input.onText ?? ""} placeholder="true" onChange={(e) => onChange({ onText: e.target.value })} />
          </Label>
          <Label className="field small flex-col items-stretch gap-1">
            Request gets, when off
            <Input type="text" className="h-7 text-xs" value={input.offText ?? ""} placeholder="false" onChange={(e) => onChange({ offText: e.target.value })} />
          </Label>
        </div>
      )}
      {input.kind === "select-from-call" && (
        <div className="ts-input-extra">
          <Label className="field small flex-col items-stretch gap-1">
            Request that gives the choices
            <Select value={input.source.callId || NONE_VALUE} onValueChange={(v) => onChange({ source: { callId: v === NONE_VALUE ? "" : v } })}>
              <SelectTrigger size="sm">
                <SelectValue>{tool.calls.find((c) => c.id === input.source.callId)?.name ?? "(choose a request)"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>(choose a request)</SelectItem>
                {tool.calls
                  .filter((c) => !c.write)
                  .map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Label>
          <Label className="field small flex-col items-stretch gap-1">
            List in its answer
            <Input type="text" className="mono h-7 text-xs" value={input.source.listPath} placeholder="$.items" spellCheck={false} onChange={(e) => onChange({ source: { listPath: e.target.value } })} />
          </Label>
          <Label className="field small flex-col items-stretch gap-1">
            Text shown
            <Input type="text" className="mono h-7 text-xs" value={input.source.labelPath} placeholder="name" spellCheck={false} onChange={(e) => onChange({ source: { labelPath: e.target.value } })} />
          </Label>
          <Label className="field small flex-col items-stretch gap-1">
            Value sent
            <Input type="text" className="mono h-7 text-xs" value={input.source.valuePath} placeholder="id" spellCheck={false} onChange={(e) => onChange({ source: { valuePath: e.target.value } })} />
          </Label>
          <p className="small muted text-muted-foreground">That request runs first. The choices appear after a lookup; until the person picks one, the first is used.</p>
        </div>
      )}
    </li>
  );
}

/** Values worked out before the calls run, from the inputs and today's date: "7 days ago", "the first of this month". */
function DerivedSection({ tool, onChange }: { tool: Tool; onChange: (tool: Tool) => void }) {
  const derived = tool.derived ?? [];
  // What each would be with the inputs' defaults, so a typo shows at once.
  const now = evaluateDerived(tool, resolveInputs(tool, {}));
  return (
    <section className="ts-section" aria-label="Derived values">
      <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Derived values</h4>
      <p className="small muted text-muted-foreground">
        Worked out when Look up is pressed, before any request is sent, and used like an input: {"{{name}}"}. An expression can use inputs by name (a date range as
        {" name.from"} and {" name.to"}), earlier derived values, + - * /, and today(), daysAgo(7), startOfMonth(), format(date, "yyyy-MM-dd").
      </p>
      {derived.length === 0 && <p className="muted small text-muted-foreground">No derived values yet.</p>}
      <ul className="ts-inputs">
        {derived.map((d, index) => {
          const error = derivedError(tool, index) ?? now.errors.find((e) => e.name === d.name)?.message;
          return (
            <li key={index} className="ts-input rounded-md border border-border/80 bg-card/50 p-3">
              <div className="ts-input-main ts-derived-main">
                <Label className="field small flex-col items-stretch gap-1">
                  Name
                  <Input type="text" className="mono h-7 text-xs" value={d.name} aria-invalid={error !== undefined} onChange={(e) => onChange(updateDerived(tool, index, { name: e.target.value }))} spellCheck={false} />
                </Label>
                <Label className="field small flex-col items-stretch gap-1">
                  Expression
                  <Input type="text" className="mono h-7 text-xs" value={d.expr} placeholder={'format(daysAgo(7), "yyyy-MM-dd")'} aria-invalid={error !== undefined} onChange={(e) => onChange(updateDerived(tool, index, { expr: e.target.value }))} spellCheck={false} />
                </Label>
                <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" aria-label={`Remove derived value ${d.name}`} title="Remove" onClick={() => onChange(removeDerived(tool, index))}>
                  <TrashIcon />
                </Button>
              </div>
              {error ? (
                <p className="small tone-bad" role="status">
                  {error}
                </p>
              ) : (
                <p className="small muted text-muted-foreground" role="status">
                  With the defaults: {now.values[d.name]}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <Button type="button" variant="secondary" size="sm" className="secondary" onClick={() => onChange(addDerived(tool))}>
        Add derived value
      </Button>
    </section>
  );
}
