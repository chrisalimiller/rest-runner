import { useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getThemePref, setThemePref, type ThemePref } from "../../lib/theme";
import "./shell.css";

const OPTIONS: { id: ThemePref; label: string }[] = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];

/** Appearance: System, Light or Dark, as a radio group. Arrow keys move and choose, like the environment switch. */
export function AppearanceControl() {
  const [pref, setPref] = useState<ThemePref>(getThemePref);
  const groupRef = useRef<HTMLDivElement>(null);

  const choose = (next: ThemePref) => {
    setPref(next);
    setThemePref(next);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const i = OPTIONS.findIndex((o) => o.id === pref);
    let next = i;
    if (e.key === "Home") next = 0;
    else if (e.key === "End") next = OPTIONS.length - 1;
    else next = (i + (e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1) + OPTIONS.length) % OPTIONS.length;
    choose(OPTIONS[next].id);
    groupRef.current?.querySelectorAll<HTMLButtonElement>("[role=radio]")[next]?.focus();
  };

  return (
    <div className="appearance-control">
      <span className="appearance-label text-xs text-muted-foreground" id="appearance-label">
        Appearance
      </span>
      <div
        className="segmented inline-flex h-[calc(28px*var(--ui-scale,1))] w-fit flex-none items-center gap-0.5 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-0.5 text-muted-foreground"
        role="radiogroup"
        aria-labelledby="appearance-label"
        ref={groupRef}
        onKeyDown={onKeyDown}
      >
        {OPTIONS.map((o) => {
          const on = o.id === pref;
          return (
            <Button
              key={o.id}
              variant="ghost"
              size="xs"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              className={cn(
                "inline-flex h-full flex-none cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[4px] border border-transparent px-2.5 py-0 text-xs font-medium text-muted-foreground shadow-none outline-none transition-[background-color,border-color,color,box-shadow] duration-120 hover:bg-transparent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/65",
                on &&
                  "on border-[var(--border)] bg-[var(--surface-elevated)] text-foreground shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05),0_1px_2px_0_rgba(1,4,9,0.28)] hover:bg-[var(--surface-elevated)]",
              )}
              onClick={() => choose(o.id)}
            >
              {o.label}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
