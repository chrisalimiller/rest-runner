import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { ENV_COLOR_VARS, type Environment } from "../../lib/environments";
import { filterEnvs, loadRecentEnvs, pushRecent, recentEnvs, saveRecentEnvs } from "../../lib/envPicker";
import { CheckIcon, ChevronDownIcon } from "./Icons";
import { nameFromVisible } from "./accessibleName";

interface Props {
  environments: Environment[];
  activeId: string | null;
  onChange: (id: string | null) => void;
}

interface Row {
  key: string;
  id: string | null;
  name: string;
  color?: string;
  prod: boolean;
}

const toRow = (e: Environment, group: string): Row => ({
  key: `${group}:${e.id}`,
  id: e.id,
  name: e.name || "(unnamed)",
  color: e.color && e.color !== "none" ? ENV_COLOR_VARS[e.color] : undefined,
  prod: e.isProduction === true,
});

const rowValue = (row: Row) => `${row.key} ${row.name}`;

/** Fixed-width trigger and a searchable shadcn Popover + Command list with Recent and All groups. */
export function EnvPicker({ environments, activeId, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState("");
  const [recent, setRecent] = useState<string[]>(() => loadRecentEnvs());
  const triggerRef = useRef<HTMLButtonElement>(null);
  const commandRef = useRef<HTMLDivElement>(null);

  const current = environments.find((e) => e.id === activeId) ?? null;
  const currentName = current ? current.name || "(unnamed)" : "None";
  const currentColor = current && current.color && current.color !== "none" ? ENV_COLOR_VARS[current.color] : undefined;

  const searching = query.trim() !== "";
  const { noneRow, recentRows, envRows } = useMemo(() => {
    const none = { key: "none", id: null, name: "None", prod: false } as Row;
    const filteredNone = filterEnvs([none], query)[0] ?? null;
    const envs = filterEnvs(environments, query).map((e) => toRow(e, "all"));
    const rec = searching ? [] : recentEnvs(environments, recent).map((e) => toRow(e, "recent"));
    return { noneRow: filteredNone, recentRows: rec, envRows: envs };
  }, [environments, query, recent, searching]);
  const totalMatches = (noneRow ? 1 : 0) + envRows.length;

  const visibleRows = useMemo(
    () =>
      searching
        ? [...(noneRow ? [noneRow] : []), ...envRows]
        : [...(noneRow ? [noneRow] : []), ...recentRows, ...envRows],
    [searching, noneRow, recentRows, envRows],
  );

  const preferredValue = useMemo(() => {
    const targetId = current?.id ?? null;
    const match =
      recentRows.find((r) => r.id === targetId) ??
      envRows.find((r) => r.id === targetId) ??
      (noneRow && noneRow.id === targetId ? noneRow : undefined) ??
      visibleRows[0];
    return match ? rowValue(match) : "";
  }, [current?.id, recentRows, envRows, noneRow, visibleRows]);

  useEffect(() => {
    if (!open) return;
    const stillVisible = visibleRows.some((r) => rowValue(r) === highlighted);
    if (!stillVisible) {
      setHighlighted(preferredValue);
    }
  }, [open, query, visibleRows, highlighted, preferredValue]);

  // cmdk does not populate `selectedItemId` (and thus `aria-activedescendant`) when `value` is controlled on mount.
  useEffect(() => {
    if (!open) return;
    const sync = () => {
      const root = commandRef.current;
      if (!root) return;
      const input = root.querySelector<HTMLInputElement>("[cmdk-input]");
      const selectedItem = root.querySelector<HTMLElement>('[cmdk-item][data-selected="true"]');
      if (input && selectedItem?.id && input.getAttribute("aria-activedescendant") !== selectedItem.id) {
        input.setAttribute("aria-activedescendant", selectedItem.id);
      }
      selectedItem?.scrollIntoView({ block: "nearest" });
    };
    sync();
    const frame = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(frame);
  }, [open, highlighted, visibleRows]);

  function choose(row: Row) {
    if (row.id) {
      const next = pushRecent(recent, row.id);
      setRecent(next);
      saveRecentEnvs(next);
    }
    onChange(row.id);
    setOpen(false);
    setQuery("");
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  const renderRow = (row: Row) => {
    const selected = row.id === (current?.id ?? null);
    return (
      <CommandItem
        key={row.key}
        value={rowValue(row)}
        onSelect={() => choose(row)}
        title={row.name}
        className={cn(
          "env-picker-option flex items-center gap-2 rounded-[4px] px-2 py-1.5 text-[length:var(--fs-md)] font-normal",
          selected && "on text-foreground",
        )}
      >
        <span
          className={cn("env-dot size-2 shrink-0 rounded-full", !row.color && "env-dot-neutral")}
          style={row.color ? { background: row.color } : undefined}
          aria-hidden
        />
        <span className="env-picker-option-name flex-1 truncate">{row.name}</span>
        {row.prod && (
          <Badge variant="destructive" className="env-prod-badge h-4 rounded-[4px] px-1 text-[10px] font-semibold tracking-wide">
            PROD
          </Badge>
        )}
        {selected && <CheckIcon size={13} className="shrink-0 text-primary" />}
      </CommandItem>
    );
  };

  return (
    <div className="env-picker">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setHighlighted(preferredValue);
          } else {
            setQuery("");
          }
        }}
      >
        <PopoverTrigger asChild>
          <Button
            ref={triggerRef}
            variant="ghost"
            size="sm"
            className="env-picker-btn h-auto font-normal"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-label={nameFromVisible(currentName, "Environment")}
            title={`Environment: ${currentName}`}
          >
            {currentColor ? <span className="env-dot" style={{ background: currentColor }} aria-hidden /> : null}
            <span className="env-dropdown-name">{currentName}</span>
            <ChevronDownIcon />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={6}
          className="env-picker-popover w-[260px] overflow-hidden border-border bg-popover p-0 text-popover-foreground shadow-xl shadow-black/35"
        >
          <Command
            ref={commandRef}
            shouldFilter={false}
            value={highlighted}
            onValueChange={setHighlighted}
            className="bg-popover text-popover-foreground"
          >
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder="Search environments"
              aria-label="Search environments"
              autoFocus
            />
            <CommandList className="max-h-[280px] p-1">
              {recentRows.length === 0 && totalMatches === 0 && (
                <CommandEmpty className="py-5 text-center text-xs text-muted-foreground">
                  No matching environments
                </CommandEmpty>
              )}
              {!searching && noneRow && (
                <>
                  <CommandGroup className="env-picker-group-wrap">
                    {renderRow(noneRow)}
                  </CommandGroup>
                  {(recentRows.length > 0 || envRows.length > 0) && <CommandSeparator className="my-1 bg-border/60" />}
                </>
              )}
              {recentRows.length > 0 && (
                <CommandGroup heading="Recent" className="env-picker-group-wrap">
                  {recentRows.map(renderRow)}
                </CommandGroup>
              )}
              {searching && totalMatches > 0 && (
                <CommandGroup heading={`Matches (${totalMatches})`}>
                  {noneRow && renderRow(noneRow)}
                  {envRows.map(renderRow)}
                </CommandGroup>
              )}
              {!searching && envRows.length > 0 && (
                <CommandGroup heading={`All (${envRows.length})`}>
                  {envRows.map(renderRow)}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
