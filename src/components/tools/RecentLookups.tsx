import { useState } from "react";
import { whenLabel } from "../../lib/earlierSends";
import { formatDateTime } from "../../lib/format";
import type { LookupRecord } from "../../lib/tools/types";
import { inputsSummary } from "../../lib/tools/view";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

interface Props {
  /** The tool's saved lookups, newest first. */
  recents: LookupRecord[];
  /** The one on screen. */
  activeId: string | null;
  onOpen: (record: LookupRecord) => void;
  onClear: () => void;
  keeps: boolean;
  onKeep: (keep: boolean) => void;
}

/** A tool's saved lookups, and whether it keeps them. */
export function RecentLookups({ recents, activeId, onOpen, onClear, keeps, onKeep }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <div className="popover-host">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="link" size="xs" className="link-btn recent-toggle">
            Recent lookups{recents.length > 0 ? ` (${recents.length})` : ""}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={6}
          collisionPadding={8}
          className="w-72 max-h-[min(360px,calc(100vh-120px))] overflow-y-auto rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-xl shadow-black/50"
          aria-label="Recent lookups"
        >
          {recents.length === 0 && <p className="muted small nav-empty text-muted-foreground">{keeps ? "Lookups you run show up here." : "This tool keeps no history."}</p>}
          <div className="popover-rows flex flex-col gap-0.5">
            {recents.map((r) => (
              <Button
                key={r.id}
                type="button"
                variant="ghost"
                size="sm"
                className={cn(
                  "nav-row run-row h-auto w-full justify-between rounded-md px-2 py-1.5 font-normal transition-colors duration-100 hover:bg-accent hover:text-accent-foreground",
                  activeId === r.id && "active bg-primary/10 text-foreground",
                )}
                aria-current={activeId === r.id ? "true" : undefined}
                onClick={() => {
                  setOpen(false);
                  onOpen(r);
                }}
                title={`${formatDateTime(r.startedAt)}${r.environmentName ? ` · ${r.environmentName}` : ""}${r.broken ? `\n${r.broken}` : ""}`}
              >
                <span className="nav-row-name truncate">{r.sample ? "Sample from the file" : inputsSummary(r.inputs) || "(no inputs)"}</span>
                <span className="muted shrink-0 text-xs text-muted-foreground">{whenLabel(r.startedAt)}</span>
              </Button>
            ))}
          </div>
          <Separator className="my-2" />
          <div className="popover-foot flex flex-col gap-1.5 px-1">
            <Label className="tool-keep small muted flex items-center gap-2 font-normal text-muted-foreground">
              <Checkbox
                checked={keeps}
                onCheckedChange={(checked) => onKeep(checked === true)}
                aria-describedby="tool-keep-hint"
              />
              Keep recent lookups
            </Label>
            <p className="tool-keep-hint small muted text-muted-foreground" id="tool-keep-hint">
              {keeps ? "Lookups are kept for 30 days. The newest 20 are listed." : "Off: lookups aren't kept."}
            </p>
            {recents.length > 0 && (
              <Button
                type="button"
                variant="link"
                size="xs"
                className="link-btn self-start px-0"
                onClick={() => {
                  setOpen(false);
                  onClear();
                }}
              >
                Clear history
              </Button>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
