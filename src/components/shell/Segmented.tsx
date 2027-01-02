import { useRef, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  title?: string;
}

interface Props<T extends string> {
  options: readonly SegmentedOption<T>[];
  /** The chosen option, or null when nothing is chosen yet. */
  value: T | null;
  onChange: (value: T) => void;
  label: string;
}

/** A radio group drawn as joined buttons with shadcn/Linear polish. Arrow keys move and choose; Tab leaves the group. */
export function Segmented<T extends string>({ options, value, onChange, label }: Props<T>) {
  const root = useRef<HTMLDivElement>(null);
  const focusable = value !== null && options.some((o) => o.value === value) ? value : options[0]?.value;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    const step = keys[e.key];
    if (!step) return;
    e.preventDefault();
    const at = Math.max(0, options.findIndex((o) => o.value === (value ?? focusable)));
    const next = options[(at + step + options.length) % options.length];
    onChange(next.value);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-value="${next.value}"]`)?.focus());
  };

  return (
    <div
      className="dlg-seg inline-flex w-fit items-center gap-0.5 rounded-md border border-border/80 bg-muted p-0.5"
      role="radiogroup"
      aria-label={label}
      ref={root}
      onKeyDown={onKeyDown}
    >
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Button
            key={o.value}
            variant="ghost"
            size="xs"
            role="radio"
            data-value={o.value}
            aria-checked={selected}
            tabIndex={o.value === focusable ? 0 : -1}
            className={cn(
              "h-auto cursor-pointer rounded-[4px] border border-transparent px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors duration-100 outline-none hover:bg-transparent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70",
              selected && "on border-border/80 bg-popover text-foreground shadow-xs hover:bg-popover",
            )}
            title={o.title}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </Button>
        );
      })}
    </div>
  );
}
