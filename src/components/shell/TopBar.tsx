import { useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { setActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { openEnvironments } from "../../lib/environmentsDialog";
import { PAGE_LABELS, PAGES, type Page } from "../../lib/pages";
import { failedRuns, subscribeFailedRuns } from "../../lib/runs/failedRuns";
import { type Environment } from "../../lib/environments";
import { BrandLockup } from "../BrandMark";
import { customWindowControls, overlayTitleBar } from "../../lib/windowChrome";
import { nameFromVisible } from "./accessibleName";
import { openUpdateDialog } from "../../lib/updateDialog";
import { GearIcon, PencilIcon, SearchIcon } from "./Icons";
import { useTopBarFit } from "./useTopBarFit";
import { EnvPicker } from "./EnvPicker";
import { WindowControls } from "./WindowControls";
import { useEnvironments } from "../useEnvironments";
import "./envUnused.css";

interface Props {
  page: Page;
  onPage: (page: Page) => void;
  onQuickOpen: () => void;
  /** The open tool runs in an environment of its own. */
  envUnused?: boolean;
}

const SEARCH_WORDS = "Jump to anything, or type > for a command";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD_KEY = isMac ? "⌘" : "Ctrl";

/**
 * Whether a centred search box has room to sit in the middle of the bar. It does when the parts on each side
 * end before it starts; otherwise it falls back to the normal flow, so it never overlaps the brand or the environment box.
 */
function useCenterFits(ref: RefObject<HTMLElement | null>): boolean {
  const [fits, setFits] = useState(true);
  const fitsRef = useRef(true);
  const measure = () => {
    const header = ref.current;
    if (!header || header.clientWidth === 0) return;
    const style = getComputedStyle(header);
    const gap = parseFloat(style.columnGap) || 0;
    const kids = Array.from(header.children).filter((c) => !c.classList.contains("topbar-gap")) as HTMLElement[];
    const at = kids.findIndex((k) => k.classList.contains("quick-open-field"));
    if (at < 0) return;
    const sum = (list: HTMLElement[]) => list.reduce((n, k) => n + k.offsetWidth, 0) + gap * list.length;
    const left = (parseFloat(style.paddingLeft) || 0) + sum(kids.slice(0, at));
    const right = (parseFloat(style.paddingRight) || 0) + sum(kids.slice(at + 1));
    const half = (header.clientWidth - kids[at].offsetWidth) / 2;
    const ok = Math.max(left, right) <= half;
    // Runs after every render: only set state on a real change, or each keystroke queues an update.
    if (ok === fitsRef.current) return;
    fitsRef.current = ok;
    setFits(ok);
  };
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const header = ref.current;
    if (!header || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(header);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return fits;
}

/** Failed runs since Runs was last open, beside its name. */
function RunsBadge({ failed, short }: { failed: number; short: boolean }) {
  if (failed === 0) return null;
  const count = failed > 99 ? "99+" : String(failed);
  return (
    <Badge
      variant="destructive"
      className="page-badge h-4 rounded-full px-1.5 text-[10px] font-semibold tabular-nums"
      aria-hidden="true"
    >
      {short ? count : `${count} failed`}
    </Badge>
  );
}

/** The one bar at the top of the window: brand, the two pages, quick open, environment, Settings. */
export function TopBar({ page, onPage, onQuickOpen, envUnused = false }: Props) {
  const { environments } = useEnvironments();
  const activeEnvId = useActiveEnvironmentId();
  const failed = useSyncExternalStore(subscribeFailedRuns, failedRuns);
  const headerRef = useRef<HTMLElement>(null);
  const fit = useTopBarFit(headerRef, `${environments.length}|${envUnused}|${failed}`);
  const centered = useCenterFits(headerRef);
  // The search keeps its full field for as long as the bar has room for it; only the measured level shrinks it.
  const compactSearch = fit >= 2;
  return (
    // With the macOS overlay title bar, empty parts of the top bar drag the window; buttons and fields still click.
    <header
      className={`topbar centered-search ${centered ? "" : "center-flow"}`}
      ref={headerRef}
      data-fit-max={fit >= 3 ? "" : undefined}
      data-tauri-drag-region={overlayTitleBar || customWindowControls ? "deep" : undefined}
    >
      <BrandLockup />
      <nav className="pages" aria-label="Pages">
        {PAGES.map((p, i) => {
          const label = PAGE_LABELS[p];
          const note = p === "runs" && failed > 0 ? `${failed} failed` : "";
          return (
            <Button
              key={p}
              variant="ghost"
              size="sm"
              className="page-tab h-auto font-normal"
              aria-current={page === p ? "page" : undefined}
              aria-label={note ? `${label}, ${note}` : label}
              aria-keyshortcuts={`Control+${i + 1} Meta+${i + 1}`}
              title={`${label} (${MOD_KEY} ${i + 1})${note ? ` · ${note} since you last looked` : ""}`}
              onClick={() => onPage(p)}
            >
              {label}
              {p === "runs" && <RunsBadge failed={failed} short={fit >= 1} />}
            </Button>
          );
        })}
      </nav>
      <Button
        variant="ghost"
        size="sm"
        className={`quick-open-field h-[calc(30px*var(--ui-scale,1))] text-[length:var(--fs-sm)] font-normal ${compactSearch ? "compact" : ""}`}
        onClick={onQuickOpen}
        aria-label={nameFromVisible(SEARCH_WORDS, "Quick open")}
        title={compactSearch ? `${SEARCH_WORDS} (${MOD_KEY} K)` : undefined}
        aria-keyshortcuts="Control+K Meta+K"
      >
        <SearchIcon size={14} className="shrink-0 opacity-75" />
        <span className="quick-open-placeholder">{SEARCH_WORDS}</span>
        <Kbd className="h-[18px] rounded-[4px] border border-[var(--border-hairline)] bg-background/70 px-1.5 text-[10px] font-medium text-muted-foreground">
          {MOD_KEY} K
        </Kbd>
      </Button>
      <span className="topbar-gap" />
      <div className={envUnused ? "env-unused" : "env-used"}>
        {envUnused && <span className="env-unused-note">Not used by this tool</span>}
        <EnvSwitch
          environments={environments}
          activeId={activeEnvId}
          onChange={setActiveEnvironmentId}
          onEdit={() => openEnvironments()}
          title={envUnused ? "This tool always runs in its own environment" : "The environment for requests, suites, flows and tools"}
        />
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        className="icon-btn topbar-about"
        onClick={openUpdateDialog}
        aria-label="Settings and about"
        title={`Settings and about (${MOD_KEY} ,)`}
        aria-keyshortcuts="Control+, Meta+,"
      >
        <GearIcon />
      </Button>
      {customWindowControls && <WindowControls />}
    </header>
  );
}

interface EnvProps {
  environments: Environment[];
  activeId: string | null;
  onChange: (id: string | null) => void;
  onEdit?: () => void;
  title?: string;
}

/** The environment picker: a fixed-width trigger with a searchable popover, plus the edit pencil. */
export function EnvSwitch({ environments, activeId, onChange, onEdit, title }: EnvProps) {
  const current = environments.some((e) => e.id === activeId) ? activeId : null;
  return (
    <div className="env-switch" title={title}>
      <EnvPicker environments={environments} activeId={current} onChange={onChange} />
      {onEdit && (
        <Button variant="ghost" size="icon-sm" className="env-edit-btn h-auto" onClick={onEdit} aria-label="Edit environments" title="Add or edit environments">
          <PencilIcon />
        </Button>
      )}
    </div>
  );
}
