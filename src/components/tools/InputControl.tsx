import { joinRange, splitRange } from "../../lib/tools/dates";
import { chosenValue, defaultValue, validateInput, type InputChoice } from "../../lib/tools/inputs";
import type { ToolInput } from "../../lib/tools/types";
import { runsOnEnter } from "../../lib/tools/view";

interface Props {
  input: ToolInput;
  value: string;
  onChange: (value: string) => void;
  /** Enter in a field runs the lookup. */
  onEnter: () => void;
  disabled?: boolean;
  /** For an input filled from a request: its choices once that request has answered (null before). */
  choices?: InputChoice[] | null;
}

/**
 * One input of a tool, as the control its kind needs: a text box, a dropdown, a number field, one date or two, a switch, or a
 * dropdown filled from a request. An empty one shows its default. A value that is not good for the kind is marked invalid; the
 * sentence that says why is the lookup's own message.
 */
export function InputControl({ input, value, onChange, onEnter, disabled, choices }: Props) {
  const label = input.label || input.name;
  const shown = value === "" ? defaultValue(input) : value;
  const invalid = validateInput(input, shown);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (runsOnEnter({ key: e.key, shiftKey: e.shiftKey, altKey: e.altKey, isComposing: e.nativeEvent.isComposing })) {
      e.preventDefault();
      onEnter();
    }
  };
  const marks = { "aria-invalid": invalid !== null, title: invalid ?? undefined };

  switch (input.kind) {
    case "dropdown": {
      const options = input.options;
      return (
        <label className="tool-input">
          <span className="tool-input-label">{label}</span>
          <select value={value || input.default || options[0] || ""} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
            {options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </label>
      );
    }
    case "select-from-call": {
      const none = choices === null || choices === undefined ? "Look up to load the choices" : "No choices came back";
      const has = !!choices && choices.length > 0;
      return (
        <label className="tool-input">
          <span className="tool-input-label">{label}</span>
          <select value={has ? chosenValue(choices, shown) : ""} onChange={(e) => onChange(e.target.value)} disabled={disabled || !has}>
            {has ? (
              choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))
            ) : (
              <option value="">{none}</option>
            )}
          </select>
        </label>
      );
    }
    case "number":
      return (
        <label className="tool-input">
          <span className="tool-input-label">{label}</span>
          <input
            type="number"
            inputMode="decimal"
            value={value}
            placeholder={input.default ?? ""}
            min={input.min}
            max={input.max}
            step={input.step ?? "any"}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={disabled}
            {...marks}
          />
        </label>
      );
    case "date":
      return (
        <label className="tool-input">
          <span className="tool-input-label">{label}</span>
          <input type="date" className="tool-input-date" value={shown} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} disabled={disabled} {...marks} />
        </label>
      );
    case "date-range": {
      const { from, to } = splitRange(shown);
      return (
        <fieldset className="tool-input tool-input-range" disabled={disabled} {...marks}>
          <legend className="tool-input-label">{label}</legend>
          <div className="tool-input-range-row">
            <input type="date" className="tool-input-date" value={from} aria-label={`${label}, from`} onChange={(e) => onChange(joinRange(e.target.value, to))} onKeyDown={onKeyDown} aria-invalid={invalid !== null} />
            <span className="muted" aria-hidden="true">
              to
            </span>
            <input type="date" className="tool-input-date" value={to} aria-label={`${label}, to`} onChange={(e) => onChange(joinRange(from, e.target.value))} onKeyDown={onKeyDown} aria-invalid={invalid !== null} />
          </div>
        </fieldset>
      );
    }
    case "toggle": {
      const on = shown === "true";
      return (
        <label className="tool-input tool-input-toggle">
          <span className="tool-input-label">{label}</span>
          <span className="tool-input-switch">
            <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked ? "true" : "false")} disabled={disabled} />
            <span>{on ? (input.onText ?? "On") : (input.offText ?? "Off")}</span>
          </span>
        </label>
      );
    }
    default:
      return (
        <label className="tool-input">
          <span className="tool-input-label">{label}</span>
          <input type="text" value={value} placeholder={input.default ?? ""} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} disabled={disabled} spellCheck={false} autoComplete="off" />
        </label>
      );
  }
}
