import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  collectionItems,
  CURL_COMMAND_ID,
  flowItems,
  historyItems,
  KIND_ORDER,
  runItems,
  searchQuickOpen,
  suiteItems,
  toolItems,
  type QuickItem,
} from "../../lib/quickOpen";
import { commandItems, type Command, type CommandCtx } from "../../lib/commands";
import { formatKeys, isMacPlatform } from "../../lib/shortcuts";
import { looksLikeCurl } from "../../lib/curlImport";
import { listRunPage } from "../../lib/runs/runStore";
import { recentSends, subscribeRecentSends } from "../../lib/sendStore";
import { resolveSuites } from "../../lib/testing/caseRequest";
import { libraryStore } from "../../lib/library/libraryStore";
import { DialogTitleBar } from "./WindowControls";
import { SearchIcon } from "./Icons";

/** How many of the latest runs can be found here. All of them are in Runs. */
const RECENT_RUNS = 500;

interface Props {
  onClose: () => void;
  /** `permanent` (Ctrl/Cmd + Enter) opens a request in a tab of its own instead of the preview tab. */
  onPick: (item: QuickItem, permanent?: boolean) => void;
  onClearHistory: () => void;
  /** The command registry, and what its `enabled` and `run` get. */
  commands: Command[];
  ctx: CommandCtx;
}

function readStoredItems(): QuickItem[] {
  const { collections, suites, flows, tools } = libraryStore.get();
  return [
    ...collectionItems(collections),
    ...suiteItems(resolveSuites(suites, collections)),
    ...flowItems(flows),
    ...toolItems(tools),
  ];
}

/** Ctrl/Cmd + K: fuzzy search over everything saved, the runs, the sent requests and the commands. */
export function QuickOpen({ onClose, onPick, onClearHistory, commands, ctx }: Props) {
  const [query, setQuery] = useState("");
  const [stored, setItems] = useState<QuickItem[]>(readStoredItems);
  const sends = useSyncExternalStore(subscribeRecentSends, recentSends, recentSends);
  const items = useMemo(() => [...commandItems(commands, ctx), ...stored, ...historyItems(sends)], [commands, ctx, stored, sends]);
  const mac = isMacPlatform();
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const [canScrollDown, setCanScrollDown] = useState(false);

  useEffect(() => {
    let live = true;
    void listRunPage(undefined, RECENT_RUNS)
      .then((runs) => live && setItems((list) => [...list.filter((i) => i.kind !== "run"), ...runItems(runs)]))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const groups = useMemo(() => searchQuickOpen(items, query, KIND_ORDER), [items, query]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const sync = () => setCanScrollDown(el.scrollHeight - el.scrollTop - el.clientHeight > 2);
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", sync);
      ro?.disconnect();
    };
  }, [groups]);

  /** Runs a command row; a command that returns a query ("Switch environment…") keeps the palette open on it. */
  const pick = (item: QuickItem, permanent = false) => {
    if (item.kind !== "command" || item.payload !== undefined) return onPick(item, permanent);
    const command = commands.find((c) => c.id === item.id);
    if (!command) return;
    const result = command.run(ctx);
    if (result) setQuery(result.query);
    else onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (flat.length) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + flat.length) % flat.length);
    } else if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
      // A focused button (Clear history) keeps its own Enter.
      e.preventDefault();
      // Picking closes Quick open, which turns the shortcuts of the Library back on before this key
      // reaches the window: without this, Ctrl/Cmd + Enter would also send the request.
      e.stopPropagation();
      const item = flat[active];
      if (item) pick(item, e.ctrlKey || e.metaKey);
    }
  };

  let index = -1;
  const paletteBody = (
    <>
      <Label className="quick-open-input flex items-center gap-2.5 border-b border-border px-3.5 py-2.5 font-normal">
        <SearchIcon size={15} className="shrink-0 text-muted-foreground" />
        <Input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onPaste={(e) => {
            // A whole curl command pasted here opens Import from cURL with it filled in.
            const text = e.clipboardData.getData("text");
            if (looksLikeCurl(text)) {
              e.preventDefault();
              onPick({ kind: "command", id: CURL_COMMAND_ID, title: "Import from cURL…", detail: "", payload: text });
            }
          }}
          placeholder="Jump to anything, or type > for a command"
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-label="Search"
          aria-controls="quick-open-list"
          aria-activedescendant={flat[active] ? `qo-${active}` : undefined}
          spellCheck={false}
          className="h-auto w-full min-w-0 border-0 bg-transparent px-0 py-0 text-[14px] text-foreground shadow-none outline-none placeholder:text-muted-foreground hover:border-transparent focus-visible:border-transparent focus-visible:ring-0"
        />
        <Kbd>Esc</Kbd>
      </Label>
      {groups.length === 0 && (
        <p className="muted small pad px-4 py-6 text-center text-[13px] text-muted-foreground">
          {query ? "Nothing matches." : "Nothing saved yet."}
        </p>
      )}
      <div
        className="quick-open-list max-h-[380px] scroll-pb-3 overflow-y-auto px-1.5 pt-1.5 pb-3"
        data-more={canScrollDown ? "bottom" : undefined}
        id="quick-open-list"
        role="listbox"
        tabIndex={-1}
        ref={listRef}
      >
        {groups.map((g) => (
          <div key={g.kind} className="quick-open-group" role="group" aria-label={g.label}>
            <div className="quick-open-group-head" aria-hidden="true">
              {g.label}
            </div>
            {g.items.map((item) => {
              index += 1;
              const i = index;
              return (
                <Button
                  key={`${item.kind}-${item.id}`}
                  id={`qo-${i}`}
                  data-index={i}
                  variant="ghost"
                  size="sm"
                  role="option"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  aria-selected={i === active}
                  className={cn(
                    "quick-open-item flex h-8 w-full cursor-pointer items-center justify-start gap-2 rounded-[5px] px-2.5 text-left text-[13px] font-normal text-foreground outline-none",
                    i === active && "active bg-accent text-accent-foreground",
                  )}
                  onMouseMove={() => setActive(i)}
                  onClick={() => pick(item)}
                >
                  {item.method && <span className={`method m-${item.method.toLowerCase()}`}>{item.method}</span>}
                  <span className="quick-open-title truncate">{item.title}</span>
                  <span className="quick-open-detail ml-auto truncate text-xs text-muted-foreground">{item.detail}</span>
                  {item.shortcut && <Kbd className="quick-open-keys ml-2 h-[18px] shrink-0 rounded-[4px] px-1.5 text-[10px]">{formatKeys(item.shortcut, mac)}</Kbd>}
                </Button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="quick-open-foot muted small flex items-center gap-3 border-t border-border/60 bg-card/60 px-3.5 py-2 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Kbd className="h-4 min-w-4 px-1 text-[10px]">↑</Kbd>
          <Kbd className="h-4 min-w-4 px-1 text-[10px]">↓</Kbd>
          <span>to move</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <Kbd className="h-4 px-1 text-[10px]">Enter</Kbd>
          <span>to open</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <Kbd className="h-4 min-w-4 px-1 text-[10px]">&gt;</Kbd>
          <span>for commands</span>
        </span>
        {groups.some((g) => g.kind === "history") && (
          <Button
            variant="link"
            size="xs"
            className="link-btn ml-auto cursor-pointer text-[11px] text-primary hover:underline"
            onClick={onClearHistory}
          >
            Clear history
          </Button>
        )}
      </div>
    </>
  );

  // Radix portals render nothing in Node SSR (renderToStaticMarkup unit tests like accessibility.test.tsx).
  if (typeof document === "undefined") {
    return (
      <div className="modal-backdrop quick-open-backdrop">
        <div className="quick-open" role="dialog" aria-modal="true" aria-label="Quick open" onKeyDown={onKeyDown}>
          {paletteBody}
        </div>
        <DialogTitleBar />
      </div>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        aria-label="Quick open"
        onKeyDown={onKeyDown}
        className="quick-open top-[14%] max-w-[620px] translate-y-0 gap-0 overflow-hidden rounded-lg border border-border bg-popover p-0 text-popover-foreground shadow-[0_16px_40px_-8px_rgba(1,4,9,0.74),0_4px_14px_-4px_rgba(1,4,9,0.5),inset_0_1px_0_0_rgba(255,255,255,0.05)] sm:max-w-[620px]"
      >
        <DialogTitle className="sr-only">Quick open</DialogTitle>
        <DialogDescription className="sr-only">
          Search commands, requests, test suites, flows, tools, and recent runs.
        </DialogDescription>
        {paletteBody}
      </DialogContent>
      <DialogTitleBar />
    </Dialog>
  );
}
