import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface Props {
  label: string;
  value: number;
  onChange: (value: number) => void;
  presets: number[];
  min: number;
  max: number;
  /** How far the − and + buttons move the value. */
  step: number;
  /** Text for a preset button, e.g. "250 ms". */
  format?: (v: number) => string;
  /** Shown after the custom value, e.g. "ms". */
  unit?: string;
  disabled?: boolean;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** A number setting with one-click presets and a last slot that takes any value. */
export function PresetField({ label, value, onChange, presets, min, max, step, format = String, unit, disabled }: Props) {
  // A non-empty text means the custom slot is the active one. It starts that way when the saved value is not a preset.
  const [text, setText] = useState(() => (presets.includes(value) ? "" : String(value)));
  const custom = text !== "";
  // The name of the setting has spaces, which an id must not have.
  const labelId = useId();

  const set = (v: number) => {
    setText(String(v));
    onChange(v);
  };

  return (
    <div className="preset-field">
      <span id={labelId} className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className="seg inline-flex items-center rounded-md border border-border bg-muted p-0.5" role="group" aria-labelledby={labelId}>
        {presets.map((p) => {
          const active = !custom && value === p;
          return (
            <Button
              key={p}
              type="button"
              variant={active ? "secondary" : "ghost"}
              size="xs"
              className={cn("h-6 rounded-[4px] border-0 px-2 text-xs shadow-none", active && "on bg-popover text-foreground shadow-xs")}
              aria-pressed={active}
              disabled={disabled}
              onClick={() => {
                setText("");
                onChange(p);
              }}
            >
              {format(p)}
            </Button>
          );
        })}
        <span className={cn("seg-custom inline-flex items-center gap-0.5 rounded-[4px] px-0.5", custom && "on bg-popover shadow-xs")}>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="seg-step h-6 w-5"
            aria-label={`Decrease ${label.toLowerCase()}`}
            disabled={disabled || value <= min}
            onClick={() => set(clamp(value - step, min, max))}
          >
            −
          </Button>
          <Input
            type="number"
            min={min}
            max={max}
            step={step}
            placeholder="Custom"
            aria-label={`Custom ${label.toLowerCase()}, ${min} to ${max}`}
            value={text}
            disabled={disabled}
            className="h-6 w-16 border-0 bg-transparent px-1 text-center text-xs shadow-none focus-visible:ring-1"
            onChange={(e) => {
              const t = e.target.value;
              setText(t);
              const n = Math.round(Number(t));
              if (t !== "" && Number.isFinite(n)) onChange(clamp(n, min, max));
            }}
            onBlur={() => {
              if (text !== "") setText(String(value));
            }}
          />
          {unit && <span className="seg-unit pr-1 text-[11px] text-muted-foreground">{unit}</span>}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="seg-step h-6 w-5"
            aria-label={`Increase ${label.toLowerCase()}`}
            disabled={disabled || value >= max}
            onClick={() => set(clamp(value + step, min, max))}
          >
            +
          </Button>
        </span>
      </span>
    </div>
  );
}
