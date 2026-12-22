import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { type Environment } from "../../lib/environments";
import { BrandLockup } from "../BrandMark";
import { customWindowControls, overlayTitleBar } from "../../lib/windowChrome";
import { topBarLayout } from "../../lib/topBar";
import { useViewportWidth } from "../useViewportWidth";
import { nameFromVisible } from "./accessibleName";
import { openUpdateDialog } from "../../lib/updateDialog";
import { InfoIcon, PencilIcon, SearchIcon } from "./Icons";
import { useTopBarFit } from "./useTopBarFit";
import { EnvPicker } from "./EnvPicker";
import { WindowControls } from "./WindowControls";
import "./envUnused.css";

export type Mode = "requests" | "testing" | "flows" | "tools";

interface Props {
  mode: Mode;
  onQuickOpen: () => void;
  searchPlaceholder: string;
  /** Right after the brand, before the switcher: the Requests sidebar toggle. */
  leading?: React.ReactNode;
  /** The request switcher (Requests) or the suite name (Testing). */
  switcher?: React.ReactNode;
  environments: Environment[];
  activeEnvId: string | null;
  onEnvChange: (id: string | null) => void;
  /** Shows the pencil that opens the environment editor. */
  onEditEnvironments?: () => void;
  envTitle?: string;
  /** The screen below does not run on the selected environment (a locked tool): the picker is dimmed and says so. */
  envUnused?: boolean;
}

export const MODE_LABELS: Record<Mode, string> = { requests: "Requests", testing: "Testing", flows: "Flows", tools: "Tools" };

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD_KEY = isMac ? "⌘" : "Ctrl";

/**
 * Whether a centred search box has room to sit in the middle of the bar. It does when the parts on each side
 * end before it starts; otherwise it falls back to the normal flow, so it never overlaps the brand or the environment box.
 */
function useCenterFits(ref: RefObject<HTMLElement | null>, enabled: boolean): boolean {
  const [fits, setFits] = useState(true);
  const fitsRef = useRef(true);
  const measure = () => {
    const header = ref.current;
    if (!header || !enabled || header.clientWidth === 0) return;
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
  }, [enabled]);
  return fits;
}

/** The one bar at the top of each section: brand, switcher, quick open, environment. Sections and tools live in the status bar. */
export function TopBar(props: Props) {
  const width = useViewportWidth();
  const headerRef = useRef<HTMLElement>(null);
  const fit = useTopBarFit(headerRef, `${props.mode}|${props.environments.length}|${!!props.envUnused}`);
  // The width rule is the minimum; the measured level can only collapse more.
  const rule = topBarLayout(width, props.environments.length);
  const centered = useCenterFits(headerRef, !props.switcher);
  const layout = { compactSearch: rule.compactSearch || fit >= 2, envDropdown: rule.envDropdown || fit >= 3 };
  return (
    // With the macOS overlay title bar, empty parts of the top bar drag the window; buttons and fields still click.
    <header
      className={`topbar ${props.switcher ? "" : centered ? "centered-search" : "centered-search center-flow"}`}
      ref={headerRef}
      data-fit-crumbs={fit >= 1 ? "off" : undefined}
      data-fit-max={fit >= 3 ? "" : undefined}
      data-tauri-drag-region={overlayTitleBar || customWindowControls ? "deep" : undefined}
    >
      <BrandLockup />
      {props.leading}
      {props.switcher}
      <button
        className={`quick-open-field ${layout.compactSearch ? "compact" : ""}`}
        onClick={props.onQuickOpen}
        aria-label={nameFromVisible(props.searchPlaceholder, "Quick open")}
        title={layout.compactSearch ? `${props.searchPlaceholder} (${MOD_KEY} K)` : undefined}
        aria-keyshortcuts="Control+K Meta+K"
      >
        <SearchIcon />
        <span className="quick-open-placeholder">{props.searchPlaceholder}</span>
        <kbd>{MOD_KEY} K</kbd>
      </button>
      <span className="topbar-gap" />
      <div className={props.envUnused ? "env-unused" : "env-used"}>
        {props.envUnused && <span className="env-unused-note">Not used by this tool</span>}
        <EnvSwitch
          environments={props.environments}
          activeId={props.activeEnvId}
          onChange={props.onEnvChange}
          onEdit={props.onEditEnvironments}
          title={props.envTitle}
          dropdown={layout.envDropdown}
        />
      </div>
      <button className="icon-btn topbar-about" onClick={openUpdateDialog} aria-label="Settings and about" title="Settings and about">
        <InfoIcon />
      </button>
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
  /** Unused: the picker is always a popover. */
  dropdown?: boolean;
}

/** The environment picker: a fixed-width trigger with a searchable popover, plus the edit pencil. */
export function EnvSwitch({ environments, activeId, onChange, onEdit, title }: EnvProps) {
  const current = environments.some((e) => e.id === activeId) ? activeId : null;
  return (
    <div className="env-switch" title={title}>
      <EnvPicker environments={environments} activeId={current} onChange={onChange} />
      {onEdit && (
        <button className="env-edit-btn" onClick={onEdit} aria-label="Edit environments" title="Add or edit environments">
          <PencilIcon />
        </button>
      )}
    </div>
  );
}
