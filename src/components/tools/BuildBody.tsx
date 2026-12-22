import { useId, useRef, type ReactNode } from "react";
import { nextModeIndex } from "../../lib/topBar";

const BUILD_TABS = ["calls", "page"] as const;
export type BuildTab = (typeof BUILD_TABS)[number];

const LABELS: Record<BuildTab, string> = { calls: "Calls", page: "Page" };

interface Props {
  /** One column at a time behind tabs, for short windows where the two would stack. Both stay mounted either way. */
  tabbed: boolean;
  tab: BuildTab;
  onTab: (tab: BuildTab) => void;
  calls: ReactNode;
  page: ReactNode;
}

/** The two halves of Build mode: side by side, or as Calls and Page tabs. */
export function BuildBody({ tabbed, tab, onTab, calls, page }: Props) {
  const id = useId();
  const strip = useRef<HTMLDivElement>(null);
  const content = { calls, page };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // A horizontal strip: up and down stay with the page.
    if (e.key === "ArrowUp" || e.key === "ArrowDown") return;
    const to = nextModeIndex(BUILD_TABS.indexOf(tab), e.key, BUILD_TABS.length);
    if (to === null) return;
    e.preventDefault();
    onTab(BUILD_TABS[to]);
    strip.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };

  return (
    <div className={`build-body${tabbed ? " tabbed" : ""}`}>
      {tabbed && (
        <div className="tabs build-tabs" role="tablist" aria-label="Build" ref={strip} onKeyDown={onKeyDown}>
          {BUILD_TABS.map((t) => (
            <button key={t} type="button" id={`${id}-${t}-tab`} role="tab" aria-selected={tab === t} aria-controls={`${id}-${t}`} tabIndex={tab === t ? 0 : -1} className={tab === t ? "active" : ""} onClick={() => onTab(t)}>
              {LABELS[t]}
            </button>
          ))}
        </div>
      )}
      {BUILD_TABS.map((t) => (
        <div key={t} id={`${id}-${t}`} data-tab={t} className={`build-panel${tabbed && tab !== t ? " inactive" : ""}`} {...(tabbed ? { role: "tabpanel", "aria-labelledby": `${id}-${t}-tab` } : {})}>
          {content[t]}
        </div>
      ))}
    </div>
  );
}
