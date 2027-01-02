import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { groupTabs, isRequestTab, pinMonograms, type GroupHomes, type ItemKind, type OpenTab } from "../../lib/library/tabs";
import { tabName } from "../../lib/library/openTabs";
import { FlowsIcon, TestingIcon, ToolsIcon } from "../shell/Icons";
import { MOD_KEY } from "../shell/TopBar";
import "./tabStrip.css";

interface Props {
  tabs: OpenTab[];
  activeId: string;
  /** Where the items are saved, which groups the tabs. */
  homes: GroupHomes;
  /** Tabs with unsaved changes. */
  dirtyIds: ReadonlySet<string>;
  /** Tabs whose item runs, or whose request is being sent. */
  busyIds: ReadonlySet<string>;
  canReopen: boolean;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
  /** Opens Import from cURL (the + button's right-click menu). */
  onNewFromCurl: () => void;
  onNewItem: (kind: ItemKind) => void;
  onPin: (id: string) => void;
  onUnpin: (id: string) => void;
  onDuplicate: (id: string) => void;
  onReveal: (id: string) => void;
  onCloseOthers: (id: string) => void;
  onCloseSaved: () => void;
  onReopen: () => void;
}

/** The strip shows with two or more tabs, or any pinned tab. */
export function showTabStrip(tabs: OpenTab[]): boolean {
  return tabs.length >= 2 || tabs.some((t) => t.pinned);
}

const ICONS = { suite: TestingIcon, flow: FlowsIcon, tool: ToolsIcon } as const;
const KIND_WORDS: Record<ItemKind, string> = { suite: "Suite", flow: "Flow", tool: "Tool" };
const kindWord = (t: OpenTab) => (isRequestTab(t) ? t.def.method : KIND_WORDS[t.kind]);

/** The method of a request, or the icon of another kind. */
function KindMark({ tab }: { tab: OpenTab }) {
  if (isRequestTab(tab)) return <span className={`rtab-method m-${tab.def.method.toLowerCase()}`}>{tab.def.method}</span>;
  const Icon = ICONS[tab.kind];
  return (
    <span className="rtab-kind" aria-hidden>
      <Icon size={14} />
    </span>
  );
}

function Spinner({ tab }: { tab: OpenTab }) {
  return <span className="rtab-spinner" role="img" aria-label={isRequestTab(tab) ? "Sending" : "Running"} />;
}

/** What is open, as tabs: pinned ones as monograms, requests grouped by where they are saved, and the other kinds by kind. */
export function TabStrip(props: Props) {
  const { tabs, activeId, homes, dirtyIds, busyIds } = props;
  const { pinned, groups } = useMemo(() => groupTabs(tabs, homes), [tabs, homes]);
  /** Every tab's group name, pinned ones included, for its accessible name. */
  const groupOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of groupTabs(tabs.map((t) => ({ ...t, pinned: false })), homes).groups) for (const t of g.tabs) map.set(t.id, g.label);
    return map;
  }, [tabs, homes]);
  const monograms = useMemo(() => pinMonograms(pinned.map((t) => ({ id: t.id, name: tabName(t), method: kindWord(t) }))), [pinned]);
  const order = useMemo(() => [...pinned, ...groups.flatMap((g) => g.tabs)], [pinned, groups]);

  const listRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState<"none" | "left" | "right" | "both">("none");
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [addMenu, setAddMenu] = useState<{ x: number; y: number } | null>(null);

  const measure = () => {
    const el = scrollRef.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setFade(left && right ? "both" : left ? "left" : right ? "right" : "none");
  };
  useLayoutEffect(measure);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => {
      el.removeEventListener("wheel", onWheel);
      ro?.disconnect();
    };
  }, []);
  useEffect(() => {
    // Scroll the whole tab (label and ×) clear of the edge fades. Pinned tabs sit outside the scrolling part.
    const el = scrollRef.current;
    const tab = el?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeId)}"]`)?.closest<HTMLElement>(".rtab-wrap");
    if (!el || !tab) return;
    const box = el.getBoundingClientRect();
    const r = tab.getBoundingClientRect();
    const EDGE = 20;
    if (r.left < box.left + EDGE) el.scrollLeft += r.left - box.left - EDGE;
    else if (r.right > box.right - EDGE) el.scrollLeft += r.right - box.right + EDGE;
  }, [activeId, tabs.length]);

  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const focusTab = (id: string) => listRef.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`)?.focus();

  const onKeyDown = (e: React.KeyboardEvent) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>("[role=tab]");
    if (!target || e.altKey || e.ctrlKey || e.metaKey) return;
    const id = target.dataset.tabId!;
    const i = order.findIndex((t) => t.id === id);
    let to: number | null = null;
    if (e.key === "ArrowRight") to = Math.min(order.length - 1, i + 1);
    else if (e.key === "ArrowLeft") to = Math.max(0, i - 1);
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = order.length - 1;
    else if (e.key === "Delete") {
      e.preventDefault();
      props.onClose(id);
      // The focused tab is gone: hand focus to the tab that became active, not to the page body.
      window.setTimeout(() => {
        if (!target.isConnected) focusTab(activeRef.current);
      }, 0);
      return;
    }
    if (to !== null) {
      e.preventDefault();
      focusTab(order[to].id);
    }
  };

  /** What a sighted person sees on the tab, in words. The group of another kind is the kind itself. */
  const stateWords = (t: OpenTab) => [dirtyIds.has(t.id) ? "unsaved changes" : null, busyIds.has(t.id) ? (isRequestTab(t) ? "sending" : "running") : null];
  const tabLabel = (t: OpenTab) =>
    [`${kindWord(t)} ${tabName(t)}`, isRequestTab(t) && groupOf.get(t.id), t.pinned ? "pinned" : null, ...stateWords(t)]
      .filter(Boolean)
      .join(", ");

  const renderTab = (t: OpenTab) => {
    const active = t.id === activeId;
    const dirty = dirtyIds.has(t.id);
    const busy = busyIds.has(t.id);
    const name = tabName(t);
    const common = {
      role: "tab" as const,
      "aria-selected": active,
      "aria-controls": active ? (isRequestTab(t) ? "request-panel" : "item-panel") : undefined,
      "aria-label": tabLabel(t),
      "data-tab-id": t.id,
      tabIndex: active ? 0 : -1,
      onClick: () => props.onActivate(t.id),
    };
    const wrapProps = {
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
        setMenu({ id: t.id, x: e.clientX, y: e.clientY });
      },
      onAuxClick: (e: React.MouseEvent) => {
        if (e.button === 1) {
          e.preventDefault();
          props.onClose(t.id);
        }
      },
      // Keeps middle-click from starting autoscroll.
      onMouseDown: (e: React.MouseEvent) => e.button === 1 && e.preventDefault(),
    };
    if (t.pinned) {
      return (
        <div key={t.id} className={`rtab-wrap pinned ${active ? "on" : ""}`} role="presentation" {...wrapProps}>
          <TabsTrigger value={t.id} asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              {...common}
              className={`rtab-pin h-full w-full rounded-[4px] border-0 bg-transparent p-0 shadow-none hover:bg-transparent data-[state=active]:border-transparent data-[state=active]:bg-transparent data-[state=active]:shadow-none ${isRequestTab(t) ? `m-${t.def.method.toLowerCase()}` : ""}`}
              aria-label={`${name} (${[kindWord(t), "pinned", ...stateWords(t)].filter(Boolean).join(", ")})`}
              title={`${name} (${kindWord(t)}, pinned)`}
            >
              {monograms.get(t.id)}
            </Button>
          </TabsTrigger>
          {busy ? <span className="rtab-pin-badge"><Spinner tab={t} /></span> : dirty ? <span className="rtab-dot rtab-pin-badge" aria-hidden /> : null}
        </div>
      );
    }
    return (
      <div key={t.id} className={`rtab-wrap group ${active ? "on" : ""} ${dirty ? "dirty" : ""}`} role="presentation" {...wrapProps}>
        <TabsTrigger value={t.id} asChild>
          <Button
            variant="ghost"
            {...common}
            className="rtab h-full flex-1 min-w-0 justify-start gap-1.5 rounded-[4px] border-0 bg-transparent p-0 font-normal text-inherit shadow-none hover:bg-transparent hover:text-inherit data-[state=active]:border-transparent data-[state=active]:bg-transparent data-[state=active]:shadow-none"
            title={`${name}\n${kindWord(t)} ${isRequestTab(t) ? t.def.url : ""}`.trim()}
          >
            {busy ? <Spinner tab={t} /> : <KindMark tab={t} />}
            <span className={`rtab-name ${t.preview ? "preview" : ""}`}>{name}</span>
          </Button>
        </TabsTrigger>
        <span className="rtab-slot">
          {dirty && <span className="rtab-dot" aria-hidden />}
          <Button variant="ghost" size="icon-xs" className="rtab-x size-full rounded-[3px] border-0 p-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity duration-150" tabIndex={-1} aria-label={`Close ${name}`} title="Close" onClick={() => props.onClose(t.id)}>
            <X className="size-3" aria-hidden />
          </Button>
        </span>
      </div>
    );
  };

  return (
    <div className="rtab-bar">
      <Tabs value={activeId} onValueChange={props.onActivate} className="flex-1 min-w-0 gap-0">
        <TabsList className="rtab-list h-auto w-full flex-1 min-w-0 justify-start gap-1 rounded-none border-0 bg-transparent p-0 text-inherit" aria-label="Open tabs" ref={listRef} onKeyDown={onKeyDown}>
          {pinned.length > 0 && (
            <>
              <div className="rtab-pins">{pinned.map(renderTab)}</div>
              <span className="rtab-divider" aria-hidden />
            </>
          )}
          <div className="rtab-scroll" data-fade={fade} ref={scrollRef} onScroll={measure}>
            {groups.map((g, gi) => (
              <div key={g.key} className="rtab-group" role="presentation">
                {gi > 0 && <span className="rtab-divider" aria-hidden />}
                <span className={`rtab-label tone-${g.tone}`} aria-hidden="false" title={g.label}>
                  <span className="rtab-label-name">{g.name}</span>
                  {g.suffix && <span className="rtab-label-suffix"> · {g.suffix}</span>}
                </span>
                {g.tabs.map(renderTab)}
              </div>
            ))}
          </div>
        </TabsList>
      </Tabs>
      <Button
        variant="ghost"
        size="icon-xs"
        className="rtab-add text-muted-foreground hover:text-foreground"
        onClick={props.onNew}
        onContextMenu={(e) => {
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          setAddMenu({ x: r.left, y: r.bottom + 2 });
        }}
        aria-label="New request tab"
        title={`New request tab (${MOD_KEY} T). Right-click for more.`}
      >
        <Plus className="size-3.5" aria-hidden />
      </Button>
      <AllTabs {...props} groups={groups} pinned={pinned} />
      {addMenu && (
        <PopoverMenu
          label="New"
          x={addMenu.x}
          y={addMenu.y}
          onDone={() => setAddMenu(null)}
          items={[
            { label: "New request", run: props.onNew },
            { label: "New from cURL…", run: props.onNewFromCurl },
            { label: "New suite", run: () => props.onNewItem("suite"), separated: true },
            { label: "New flow", run: () => props.onNewItem("flow") },
            { label: "New tool", run: () => props.onNewItem("tool") },
          ]}
        />
      )}
      {menu && <TabMenu {...props} tab={tabs.find((t) => t.id === menu.id)} x={menu.x} y={menu.y} onDone={() => setMenu(null)} />}
    </div>
  );
}

/** A small context menu at a point using shadcn DropdownMenu. */
function PopoverMenu({ items, label, x, y, onDone }: { items: { label: string; run: () => void; separated?: boolean }[]; label: string; x: number; y: number; onDone: () => void }) {
  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (!open) onDone();
      }}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden
          style={{ position: "fixed", left: x, top: y, width: 0, height: 0, pointerEvents: "none" }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={2} collisionPadding={8} className="min-w-[180px]" aria-label={label}>
        {items.map((item, i) => (
          <Fragment key={item.label}>
            {item.separated && i > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem
              onSelect={() => {
                onDone();
                item.run();
              }}
            >
              {item.label}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TabMenu(props: Props & { tab: OpenTab | undefined; x: number; y: number; onDone: () => void }) {
  const { tab, onDone } = props;
  if (!tab) return null;
  const items: { label: string; run: () => void; separated?: boolean }[] = [
    tab.pinned ? { label: "Unpin", run: () => props.onUnpin(tab.id) } : { label: "Pin", run: () => props.onPin(tab.id) },
    ...(isRequestTab(tab) ? [{ label: "Duplicate", run: () => props.onDuplicate(tab.id) }] : []),
    { label: "Show in the library", run: () => props.onReveal(tab.id) },
    { label: "Close", run: () => props.onClose(tab.id), separated: true },
    { label: "Close others", run: () => props.onCloseOthers(tab.id) },
    { label: "Close saved tabs", run: props.onCloseSaved },
  ];
  return <PopoverMenu items={items} label={`Actions for ${tabName(tab)}`} x={props.x} y={props.y} onDone={onDone} />;
}

/** The ▾ button: every open tab, grouped like the bar, with a filter. */
function AllTabs(props: Props & { groups: ReturnType<typeof groupTabs>["groups"]; pinned: OpenTab[] }) {
  const { groups, pinned, activeId, dirtyIds } = props;
  const [open, setOpen] = useState(false);

  const sections = [
    ...(pinned.length ? [{ key: "pinned", label: "Pinned", tabs: pinned }] : []),
    ...groups.map((g) => ({ key: g.key, label: g.label, tabs: g.tabs })),
  ];

  const choose = (t: OpenTab) => {
    setOpen(false);
    props.onActivate(t.id);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          className="rtab-add rtab-all text-muted-foreground hover:text-foreground"
          aria-label="All open tabs"
          title="All open tabs"
          aria-haspopup="dialog"
          aria-expanded={open}
        >
          <ChevronDown className="size-3.5" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={4}
        className="rtab-all-pop w-[320px] max-w-[calc(100vw-16px)] p-0 overflow-hidden"
        aria-label="All open tabs"
      >
        <Command>
          <CommandInput placeholder="Filter open tabs" aria-label="Filter open tabs" autoFocus />
          <CommandList className="max-h-[320px]">
            <CommandEmpty>No open tab matches.</CommandEmpty>
            {sections.map((s) => (
              <CommandGroup key={s.key} heading={s.label}>
                {s.tabs.map((t) => (
                  <CommandItem
                    key={t.id}
                    value={`${kindWord(t)} ${tabName(t)} ${s.label} ${t.id}`}
                    onSelect={() => choose(t)}
                    className={`rtab-opt gap-2 ${t.id === activeId ? "current font-semibold" : ""}`}
                  >
                    <KindMark tab={t} />
                    <span className="rtab-opt-name flex-1 min-w-0 truncate">{tabName(t)}</span>
                    {dirtyIds.has(t.id) && <span className="rtab-dot" role="img" aria-label="Unsaved changes" />}
                    {t.pinned && <Badge variant="outline" className="px-1.5 py-0 text-[10px]">Pinned</Badge>}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
        <Separator />
        <div className="p-1 flex flex-col gap-0.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-full justify-start px-2 text-xs font-normal"
            onClick={() => {
              setOpen(false);
              props.onCloseSaved();
            }}
          >
            Close saved tabs
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-full justify-start px-2 text-xs font-normal"
            disabled={!props.canReopen}
            onClick={() => {
              setOpen(false);
              props.onReopen();
            }}
          >
            Reopen closed tab
            <Kbd className="ml-auto text-[10px]">{MOD_KEY} ⇧ T</Kbd>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
