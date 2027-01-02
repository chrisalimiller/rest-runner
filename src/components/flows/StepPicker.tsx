import { useEffect, useRef, useState } from "react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { canFollow, filterStepGroups, NODE_TYPE_LABELS } from "../../lib/flows/flows";
import type { FlowNodeType } from "../../lib/flows/types";

interface Props {
  /** Screen position of the "+" the picker opened from. */
  anchor: { x: number; y: number };
  onPick: (type: FlowNodeType) => void;
  onClose: () => void;
}

const WIDTH = 236;

/** A small grouped list of the steps that can follow, with type-to-filter. */
export function StepPicker({ anchor, onPick, onClose }: Props) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  const groups = filterStepGroups(query)
    .map((g) => ({ ...g, types: g.types.filter(canFollow) }))
    .filter((g) => g.types.length > 0);
  const left = Math.max(8, Math.min(anchor.x + 12, window.innerWidth - WIDTH - 8));
  const top = Math.max(8, Math.min(anchor.y - 12, window.innerHeight - 360));

  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverAnchor
        className="pointer-events-none fixed size-px"
        style={{ left, top }}
      />
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={0}
        className="step-picker w-[236px] overflow-hidden border-border bg-popover p-0 shadow-xl shadow-black/35"
        aria-label="Add a step"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <Command shouldFilter={false} className="bg-popover">
          <CommandInput
            ref={inputRef}
            className="step-picker-search h-8 text-[12px]"
            value={query}
            onValueChange={setQuery}
            placeholder="Find a step…"
            aria-label="Find a step"
          />
          <CommandList className="step-picker-list max-h-[300px] p-1">
            {groups.length === 0 ? (
              <CommandEmpty className="step-picker-empty py-5 text-xs text-muted-foreground">
                No step matches.
              </CommandEmpty>
            ) : (
              groups.map((g) => (
                <CommandGroup key={g.label} heading={g.label} className="p-0.5">
                  {g.types.map((t) => (
                    <CommandItem
                      key={t}
                      value={`${g.label} ${NODE_TYPE_LABELS[t]}`}
                      onSelect={() => onPick(t)}
                      className={cn(
                        "step-picker-item flex items-center gap-2 rounded-[4px] px-2 py-1.5 text-[12px] text-foreground transition-colors",
                        `type-${t}`,
                      )}
                    >
                      <span className="palette-swatch" aria-hidden />
                      <span>{NODE_TYPE_LABELS[t]}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
