import { joinRange, splitRange } from "../../lib/tools/dates";
import { chosenValue, defaultValue, validateInput, type InputChoice } from "../../lib/tools/inputs";
import type { ToolInput } from "../../lib/tools/types";
import { runsOnEnter } from "../../lib/tools/view";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

const EMPTY_OPTION = "__empty__";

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
      const current = value || input.default || options[0] || "";
      const selectValue = current === "" ? EMPTY_OPTION : current;
      return (
        <Label className="tool-input flex flex-col items-start gap-1">
          <span className="tool-input-label text-xs font-medium text-muted-foreground">{label}</span>
          <Select
            value={options.length > 0 ? selectValue : undefined}
            onValueChange={(v) => onChange(v === EMPTY_OPTION ? "" : v)}
            disabled={disabled}
          >
            <SelectTrigger className="w-full min-w-[7rem]" aria-label={label}>
              <SelectValue placeholder={label}>{current || label}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={o} value={o === "" ? EMPTY_OPTION : o}>
                  {o}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Label>
      );
    }
    case "select-from-call": {
      const none = choices === null || choices === undefined ? "Look up to load the choices" : "No choices came back";
      const has = !!choices && choices.length > 0;
      const chosen = has ? chosenValue(choices, shown) : EMPTY_OPTION;
      return (
        <Label className="tool-input flex flex-col items-start gap-1">
          <span className="tool-input-label text-xs font-medium text-muted-foreground">{label}</span>
          <Select
            value={has ? (chosen === "" ? EMPTY_OPTION : chosen) : EMPTY_OPTION}
            onValueChange={(v) => onChange(v === EMPTY_OPTION ? "" : v)}
            disabled={disabled || !has}
          >
            <SelectTrigger className="w-full min-w-[10rem]" aria-label={label}>
              <SelectValue placeholder={none}>{has ? (choices.find((c) => c.value === chosen)?.label ?? none) : none}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {has ? (
                choices.map((c) => (
                  <SelectItem key={c.value} value={c.value === "" ? EMPTY_OPTION : c.value}>
                    {c.label}
                  </SelectItem>
                ))
              ) : (
                <SelectItem value={EMPTY_OPTION}>{none}</SelectItem>
              )}
            </SelectContent>
          </Select>
        </Label>
      );
    }
    case "number":
      return (
        <Label className="tool-input flex flex-col items-start gap-1">
          <span className="tool-input-label text-xs font-medium text-muted-foreground">{label}</span>
          <Input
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
        </Label>
      );
    case "date":
      return (
        <Label className="tool-input flex flex-col items-start gap-1">
          <span className="tool-input-label text-xs font-medium text-muted-foreground">{label}</span>
          <Input type="date" className="tool-input-date" value={shown} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} disabled={disabled} {...marks} />
        </Label>
      );
    case "date-range": {
      const { from, to } = splitRange(shown);
      return (
        <fieldset className="tool-input tool-input-range" disabled={disabled} {...marks}>
          <legend className="tool-input-label text-xs font-medium text-muted-foreground">{label}</legend>
          <div className="tool-input-range-row">
            <Input type="date" className="tool-input-date" value={from} aria-label={`${label}, from`} onChange={(e) => onChange(joinRange(e.target.value, to))} onKeyDown={onKeyDown} aria-invalid={invalid !== null} />
            <span className="muted text-xs text-muted-foreground" aria-hidden="true">
              to
            </span>
            <Input type="date" className="tool-input-date" value={to} aria-label={`${label}, to`} onChange={(e) => onChange(joinRange(from, e.target.value))} onKeyDown={onKeyDown} aria-invalid={invalid !== null} />
          </div>
        </fieldset>
      );
    }
    case "toggle": {
      const on = shown === "true";
      return (
        <Label className="tool-input tool-input-toggle flex flex-col items-start gap-1">
          <span className="tool-input-label text-xs font-medium text-muted-foreground">{label}</span>
          <span className="tool-input-switch flex items-center gap-2 text-xs text-foreground">
            <Switch
              checked={on}
              onCheckedChange={(checked) => onChange(checked ? "true" : "false")}
              disabled={disabled}
            />
            <span>{on ? (input.onText ?? "On") : (input.offText ?? "Off")}</span>
          </span>
        </Label>
      );
    }
    default:
      return (
        <Label className="tool-input flex flex-col items-start gap-1">
          <span className="tool-input-label text-xs font-medium text-muted-foreground">{label}</span>
          <Input type="text" value={value} placeholder={input.default ?? ""} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} disabled={disabled} spellCheck={false} autoComplete="off" />
        </Label>
      );
  }
}
