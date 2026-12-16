import { useState } from "react";
import type { Environment } from "../../lib/environments";
import { addDerived, addInput, parseOptions, removeDerived, removeInput, updateDerived, updateInput, type InputPatch } from "../../lib/tools/builder";
import { derivedError, evaluateDerived, INPUT_KIND_LABELS, resolveInputs } from "../../lib/tools/inputs";
import { joinRange, splitRange } from "../../lib/tools/dates";
import { setSectionsAsTabs } from "../../lib/tools/layout";
import { refreshFromValue, refreshLabel, withRefresh } from "../../lib/tools/refresh";
import { INPUT_KINDS, REFRESH_SECONDS, type Tool, type ToolInput } from "../../lib/tools/types";
import { TrashIcon } from "../shell/Icons";
import { Modal } from "../shell/Modal";

interface Props {
  tool: Tool;
  environments: Environment[];
  onChange: (tool: Tool) => void;
  onClose: () => void;
  /** Which part to start at. */
  focus?: "inputs" | "settings";
}

/** Tool-level settings in Build mode: name, description, inputs, and how lookups run. Edits go to the draft at once. */
export function ToolSettingsDialog({ tool, environments, onChange, onClose, focus = "settings" }: Props) {
  const names = tool.inputs.map((i) => i.name);
  const dupes = new Set(names.filter((n, i) => names.indexOf(n) !== i));
  return (
    <Modal label="Tool settings" onClose={onClose} className="tool-settings-dialog">
      <div className="modal-head">
        <h3>Tool settings</h3>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      <div className="cd-body ts-body">
        <section className="ts-section" aria-label="About">
          <label className="field">
            Name
            <input type="text" value={tool.name} onChange={(e) => onChange({ ...tool, name: e.target.value })} autoFocus={focus === "settings"} />
          </label>
          <label className="field">
            Description
            <input type="text" value={tool.description} placeholder="What this tool is for" onChange={(e) => onChange({ ...tool, description: e.target.value })} />
          </label>
        </section>
        <section className="ts-section" aria-label="Inputs">
          <h4>Inputs</h4>
          <p className="small muted">What the person types or picks before pressing Look up. Requests can use an input wherever they have a placeholder; a date range gives {"{{name.from}}"} and {"{{name.to}}"}.</p>
          {tool.inputs.length === 0 && <p className="muted small">No inputs yet.</p>}
          <ul className="ts-inputs">
            {tool.inputs.map((i, idx) => (
              <InputRow key={idx} input={i} tool={tool} duplicate={dupes.has(i.name)} autoFocus={focus === "inputs" && idx === 0} onChange={(patch) => onChange(updateInput(tool, i.name, patch))} onRemove={() => onChange(removeInput(tool, i.name))} />
            ))}
          </ul>
          <button type="button" className="secondary" onClick={() => onChange(addInput(tool).tool)}>
            Add input
          </button>
        </section>
        <DerivedSection tool={tool} onChange={onChange} />
        <section className="ts-section" aria-label="Lookups">
          <h4>Lookups</h4>
          <label className="field">
            Environment
            <select value={tool.settings.environmentId ?? ""} onChange={(e) => onChange({ ...tool, settings: { ...tool.settings, environmentId: e.target.value || null } })}>
              <option value="">No environment</option>
              {environments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={tool.settings.runOnOpen} onChange={(e) => onChange({ ...tool, settings: { ...tool.settings, runOnOpen: e.target.checked } })} />
            <span>Look up when the tool is opened</span>
          </label>
          <label className="field">
            Refresh by itself
            <select value={tool.refresh?.everySeconds ?? ""} onChange={(e) => onChange(withRefresh(tool, refreshFromValue(e.target.value)))}>
              <option value="">{refreshLabel(undefined)}</option>
              {REFRESH_SECONDS.map((n) => (
                <option key={n} value={n}>
                  Every {refreshLabel(n)}
                </option>
              ))}
            </select>
          </label>
          <p className="small muted">Looks up again while the tool is open in Use mode, and keeps the answers on screen if a call fails. It never presses an Action button. It starts after the first Look up; turn on "Look up when the tool is opened" to start with the tool.</p>
          <label className="check">
            <input type="checkbox" checked={tool.settings.keepHistory} onChange={(e) => onChange({ ...tool, settings: { ...tool.settings, keepHistory: e.target.checked } })} />
            <span>Keep recent lookups. Turning this off and saving removes the ones kept.</span>
          </label>
        </section>
        <section className="ts-section" aria-label="Layout">
          <h4>Layout</h4>
          <label className="check">
            <input
              type="checkbox"
              checked={tool.layout?.tabs === true}
              disabled={(tool.layout?.sections.length ?? 0) === 0}
              onChange={(e) => onChange(setSectionsAsTabs(tool, e.target.checked))}
            />
            <span>Show sections as tabs in Use mode</span>
          </label>
          <p className="small muted">
            {(tool.layout?.sections.length ?? 0) === 0
              ? "Add a section on the Build page to group blocks into collapsible sections or tabs."
              : "When off, each section stacks on the page and can be collapsed. Blocks outside any section stay pinned above."}
          </p>
        </section>
      </div>
      <div className="modal-foot">
        <span className="muted small">Edits join your unsaved changes. Save the tool to keep them.</span>
        <button className="secondary" onClick={onClose}>
          Close
        </button>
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
    <li className="ts-input">
      <div className="ts-input-main">
        <label className="field small">
          Name
          <input type="text" className="mono" value={input.name} aria-invalid={duplicate || input.name.trim() === ""} onChange={(e) => onChange({ name: e.target.value })} spellCheck={false} autoFocus={autoFocus} />
        </label>
        <label className="field small">
          Label
          <input type="text" value={input.label} onChange={(e) => onChange({ label: e.target.value })} />
        </label>
        <label className="field small">
          Type
          <select value={input.kind} onChange={(e) => onChange({ kind: e.target.value as ToolInput["kind"], ...(e.target.value === "dropdown" ? { options: parseOptions(options) } : {}) })}>
            {INPUT_KINDS.map((k) => (
              <option key={k} value={k}>
                {INPUT_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        {input.kind !== "date-range" && (
          <label className="field small">
            Default
            {input.kind === "toggle" ? (
              <select value={input.default ?? "false"} onChange={(e) => onChange({ default: e.target.value })}>
                <option value="false">Off</option>
                <option value="true">On</option>
              </select>
            ) : (
              <input type={input.kind === "number" ? "number" : input.kind === "date" ? "date" : "text"} value={input.default ?? ""} step={input.kind === "number" ? (input.step ?? "any") : undefined} onChange={(e) => onChange({ default: e.target.value })} />
            )}
          </label>
        )}
        <button type="button" className="icon-btn" aria-label={`Remove input ${input.name}`} title="Remove" onClick={onRemove}>
          <TrashIcon />
        </button>
      </div>
      {duplicate && <p className="small tone-bad">Another input has this name. Names must be different.</p>}
      {input.kind === "dropdown" && (
        <label className="field small">
          Choices, one per line
          <textarea
            rows={3}
            value={options}
            onChange={(e) => {
              setOptions(e.target.value);
              onChange({ options: parseOptions(e.target.value) });
            }}
          />
        </label>
      )}
      {input.kind === "number" && (
        <div className="ts-input-extra">
          <label className="field small">
            Smallest
            <input type="number" step="any" value={input.min ?? ""} onChange={(e) => onChange({ min: numberPatch(e.target.value) })} />
          </label>
          <label className="field small">
            Largest
            <input type="number" step="any" value={input.max ?? ""} onChange={(e) => onChange({ max: numberPatch(e.target.value) })} />
          </label>
          <label className="field small">
            Step of the arrows
            <input type="number" step="any" min="0" value={input.step ?? ""} onChange={(e) => onChange({ step: numberPatch(e.target.value) })} />
          </label>
        </div>
      )}
      {input.kind === "date-range" && (
        <div className="ts-input-extra">
          <label className="field small">
            Default from
            <input type="date" value={range.from} onChange={(e) => onChange({ default: joinRange(e.target.value, range.to) })} />
          </label>
          <label className="field small">
            Default to
            <input type="date" value={range.to} onChange={(e) => onChange({ default: joinRange(range.from, e.target.value) })} />
          </label>
          <p className="small muted">Requests use {`{{${input.name}.from}}`} and {`{{${input.name}.to}}`}, as 2026-12-15.</p>
        </div>
      )}
      {input.kind === "toggle" && (
        <div className="ts-input-extra">
          <label className="field small">
            Request gets, when on
            <input type="text" value={input.onText ?? ""} placeholder="true" onChange={(e) => onChange({ onText: e.target.value })} />
          </label>
          <label className="field small">
            Request gets, when off
            <input type="text" value={input.offText ?? ""} placeholder="false" onChange={(e) => onChange({ offText: e.target.value })} />
          </label>
        </div>
      )}
      {input.kind === "select-from-call" && (
        <div className="ts-input-extra">
          <label className="field small">
            Request that gives the choices
            <select value={input.source.callId} onChange={(e) => onChange({ source: { callId: e.target.value } })}>
              <option value="">(choose a request)</option>
              {tool.calls
                .filter((c) => !c.write)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field small">
            List in its answer
            <input type="text" className="mono" value={input.source.listPath} placeholder="$.items" spellCheck={false} onChange={(e) => onChange({ source: { listPath: e.target.value } })} />
          </label>
          <label className="field small">
            Text shown
            <input type="text" className="mono" value={input.source.labelPath} placeholder="name" spellCheck={false} onChange={(e) => onChange({ source: { labelPath: e.target.value } })} />
          </label>
          <label className="field small">
            Value sent
            <input type="text" className="mono" value={input.source.valuePath} placeholder="id" spellCheck={false} onChange={(e) => onChange({ source: { valuePath: e.target.value } })} />
          </label>
          <p className="small muted">That request runs first. The choices appear after a lookup; until the person picks one, the first is used.</p>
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
      <h4>Derived values</h4>
      <p className="small muted">
        Worked out when Look up is pressed, before any request is sent, and used like an input: {"{{name}}"}. An expression can use inputs by name (a date range as
        {" name.from"} and {" name.to"}), earlier derived values, + - * /, and today(), daysAgo(7), startOfMonth(), format(date, "yyyy-MM-dd").
      </p>
      {derived.length === 0 && <p className="muted small">No derived values yet.</p>}
      <ul className="ts-inputs">
        {derived.map((d, index) => {
          const error = derivedError(tool, index) ?? now.errors.find((e) => e.name === d.name)?.message;
          return (
            <li key={index} className="ts-input">
              <div className="ts-input-main ts-derived-main">
                <label className="field small">
                  Name
                  <input type="text" className="mono" value={d.name} aria-invalid={error !== undefined} onChange={(e) => onChange(updateDerived(tool, index, { name: e.target.value }))} spellCheck={false} />
                </label>
                <label className="field small">
                  Expression
                  <input type="text" className="mono" value={d.expr} placeholder={'format(daysAgo(7), "yyyy-MM-dd")'} aria-invalid={error !== undefined} onChange={(e) => onChange(updateDerived(tool, index, { expr: e.target.value }))} spellCheck={false} />
                </label>
                <button type="button" className="icon-btn" aria-label={`Remove derived value ${d.name}`} title="Remove" onClick={() => onChange(removeDerived(tool, index))}>
                  <TrashIcon />
                </button>
              </div>
              {error ? (
                <p className="small tone-bad" role="status">
                  {error}
                </p>
              ) : (
                <p className="small muted" role="status">
                  With the defaults: {now.values[d.name]}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <button type="button" className="secondary" onClick={() => onChange(addDerived(tool))}>
        Add derived value
      </button>
    </section>
  );
}
