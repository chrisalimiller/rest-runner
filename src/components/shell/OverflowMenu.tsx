import { useEffect, useRef, useState } from "react";
import { ExitDiv } from "../ExitDiv";
import { useEscape } from "../useEscape";
import { CheckIcon, MoreIcon } from "./Icons";
import "./shell.css";

export interface MenuItem {
  label: string;
  mark?: React.ReactNode;
  icon?: React.ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  title?: string;
  /** A shortcut shown at the right, like "Ctrl S". */
  hint?: string;
  /** Draws a divider above this item. */
  separated?: boolean;
  /** Makes it a choice in a group: the current one is marked. */
  checked?: boolean;
}

interface Props {
  items: MenuItem[];
  /** Accessible name for the ⋯ button. */
  label?: string;
  disabled?: boolean;
  ariaDisabled?: boolean;
  /** What the button shows instead of ⋯. */
  trigger?: React.ReactNode;
  triggerClass?: string;
  triggerTitle?: string;
  /** Opens upwards from the button's left edge, for a button at the bottom of the window. */
  up?: boolean;
  /** For a button that arrow keys reach in some other way. */
  tabIndex?: number;
  /** It closed and the focus was in it. */
  onClosed?: () => void;
}

/** A ⋯ button that opens a menu. Closes with Escape or a click elsewhere; arrow keys, Home and End move between items. */
export function OverflowMenu({ items, label = "More actions", disabled, ariaDisabled, trigger, triggerClass, triggerTitle, up, tabIndex, onClosed }: Props) {
  const hasIcons = items.some((item) => item.icon != null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<React.CSSProperties | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = () => {
    const had = !!menu.current?.contains(document.activeElement);
    setOpen(false);
    if (had) onClosed?.();
  };
  useEscape(close, open);

  useEffect(() => {
    if (!open) return;
    const r = button.current?.getBoundingClientRect();
    if (r) setPos(up ? { bottom: window.innerHeight - r.top + 4, left: r.left } : { top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) });
    const onDown = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  // Before it has its place it is hidden, and cannot take the focus.
  useEffect(() => {
    if (open && pos) menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [open, pos]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    if (buttons.length === 0) return;
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let to = -1;
    if (e.key === "ArrowDown") to = (i + 1) % buttons.length;
    else if (e.key === "ArrowUp") to = (i - 1 + buttons.length) % buttons.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = buttons.length - 1;
    else if (e.key === "Tab") close();
    if (to >= 0) {
      e.preventDefault();
      buttons[to].focus();
    }
  };

  return (
    <span className="overflow-menu">
      <button
        ref={button}
        className={triggerClass ?? "icon-btn overflow-btn"}
        aria-label={label}
        title={triggerTitle ?? label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        tabIndex={tabIndex}
        aria-disabled={ariaDisabled || undefined}
        onClick={() => { if (!ariaDisabled) setOpen((o) => !o); }}
      >
        {trigger ?? <MoreIcon />}
      </button>
      {open && !ariaDisabled && (
        <ExitDiv className={`overflow-popover rr-pop ${up ? "rr-pop-bl" : "rr-pop-tr"}`} role="menu" aria-label={label} ref={menu} onKeyDown={onKeyDown} style={pos ?? { visibility: "hidden" }}>
          {items.map((item) => (
            <button
              key={item.label}
              role={item.checked === undefined ? "menuitem" : "menuitemradio"}
              aria-checked={item.checked}
              className={`overflow-item ${item.danger ? "danger" : ""} ${item.separated ? "separated" : ""} ${item.checked ? "checked" : ""}`}
              disabled={item.disabled}
              title={item.title}
              onClick={() => {
                close();
                item.onSelect();
              }}
            >
              {hasIcons && <span className="overflow-icon" aria-hidden>{item.icon}</span>}
              {item.label}
              {item.mark && <> {item.mark}</>}
              {item.checked && <CheckIcon size={12} />}
              {item.hint && <kbd className="overflow-hint">{item.hint}</kbd>}
            </button>
          ))}
        </ExitDiv>
      )}
    </span>
  );
}
