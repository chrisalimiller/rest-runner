import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Props<T extends string> = {
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
  "aria-label"?: string;
  "aria-describedby"?: string;
  className?: string;
};

/** Accessible dropdown for HTTP methods; each option is drawn in its method color (.m-get etc). */
export function MethodSelect<T extends string>({ value, options, onChange, className, ...rest }: Props<T>) {
  const cls = (m: string) => `m-${m.toLowerCase()}`;

  return (
    <div className={cn("method-dropdown", className)}>
      <Select value={value} onValueChange={(v) => onChange(v as T)}>
        <SelectTrigger
          aria-label={rest["aria-label"]}
          aria-describedby={rest["aria-describedby"]}
          className={cn(
            "method-select method-trigger h-full w-auto min-w-[84px] border-0 bg-transparent font-mono text-[12px] font-semibold tracking-wide shadow-none hover:bg-accent/40 focus-visible:ring-0",
            cls(value),
          )}
        >
          <SelectValue>{value}</SelectValue>
        </SelectTrigger>
        <SelectContent align="start" className="method-list min-w-[116px] border-border bg-popover">
          {options.map((m) => (
            <SelectItem
              key={m}
              value={m}
              className={cn("method-option font-mono text-[12px] font-semibold tracking-wide", cls(m))}
            >
              {m}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
