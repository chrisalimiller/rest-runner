import { useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { earlierSendLabel, earlierSendTone, sendTooltip, whenLabel, type EarlierSend } from "../../lib/earlierSends";
import type { HistoryEntry } from "../../lib/types";

interface Props {
  items: EarlierSend[];
  /** Id of the send on screen (a history entry), or null when the response is the live one. */
  currentId: string | null;
  /** The environment selected now; sends from another one name theirs. */
  envName?: string;
  /** The whole history, for the "what changed since the previous send" tooltips. */
  history: HistoryEntry[];
  /** More sends exist in the 30-day window than are loaded so far. */
  hasMore?: boolean;
  onShowMore?: () => void;
  onOpen: (item: EarlierSend) => void;
}

const idOf = (item: EarlierSend) => (item.kind === "send" ? item.entry.id : item.run.id);

/**
 * The pill at the end of the response status field: "Latest ▾" or "11m ago ▾". Opens a popover listbox of this request's
 * earlier sends and runs of its rows.
 */
export function EarlierSendsSelect({ items, currentId, envName, history, hasMore, onShowMore, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const command = useRef<HTMLDivElement>(null);
  const now = new Date();

  if (items.length === 0) return null;

  const showsMore = !!hasMore && !!onShowMore;
  const current = items.findIndex((it) => it.kind === "send" && it.entry.id === currentId);
  const text = current === 0 ? "Latest" : current > 0 ? whenLabel(items[current].at, now, true) : `${items.length}${hasMore ? "+" : ""} earlier`;
  const dotTone = current >= 0 ? earlierSendTone(items[current]) : earlierSendTone(items[0]);

  const prevSendById = new Map<string, HistoryEntry>();
  if (open) {
    const seen = new Map<string, HistoryEntry>();
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i];
      const reqId = h.def?.id;
      if (!reqId) continue;
      const prev = seen.get(reqId);
      if (prev) prevSendById.set(h.id, prev);
      seen.set(reqId, h);
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="xs"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-label="Earlier sends of this request"
          title="Earlier sends of this request"
          className="earlier-trigger px-2 text-foreground tabular-nums"
        >
          <i className={`send-dot tone-${dotTone}`} aria-hidden />
          <span>{text}</span>
          <ChevronDown className="size-3 text-muted-foreground" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={4}
        // There is no search field: the list itself takes the keyboard.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          command.current?.focus();
        }}
        className="w-[min(320px,calc(100vw-24px))] max-h-[340px] p-0 overflow-hidden"
      >
        <Command ref={command} shouldFilter={false}>
          <CommandList id={`${id}-list`} className="max-h-[320px]" aria-label="Earlier sends of this request">
            <CommandGroup heading="Sends of this request">
              {items.map((item, i) => (
                <CommandItem
                  key={idOf(item)}
                  value={idOf(item)}
                  className={`flex items-center gap-2 text-xs ${i === current ? "font-medium" : ""}`}
                  title={
                    item.kind === "send"
                      ? sendTooltip(item.entry, prevSendById.has(item.entry.id) ? [item.entry, prevSendById.get(item.entry.id)!] : [item.entry])
                      : `Open the run of the rows from ${item.run.csvName}`
                  }
                  onSelect={() => {
                    setOpen(false);
                    onOpen(item);
                  }}
                >
                  <i className={`send-dot tone-${earlierSendTone(item)}`} aria-hidden />
                  <span className="flex-1 min-w-0 truncate">{earlierSendLabel(item, now, envName)}</span>
                  {i === 0 && (
                    <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                      Latest
                    </Badge>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
            {showsMore && (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem
                    value="__more__"
                    className="justify-center text-xs text-muted-foreground"
                    onSelect={() => onShowMore?.()}
                  >
                    Show older sends
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
