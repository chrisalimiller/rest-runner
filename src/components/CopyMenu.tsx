import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { buildCopyOptions, primaryCopyResult, writeClipboard, type CopyOption, type CopyPayload, type CopyResult } from "../lib/copyFormats";
import { ExitDiv } from "./ExitDiv";
import { usePageActive } from "./pageActive";
import { CheckIcon, ChevronDownIcon, CopyIcon } from "./shell/Icons";
import { useEscape } from "./useEscape";

interface Props {
  payload: CopyPayload;
  disabled?: boolean;
  label?: string;
}

/**
 * Split copy control `[ Copy | ▾ ]`: the left button copies formatted text (or raw when unformattable)
 * in one click; the right chevron opens a portaled menu of all copy formats.
 */
export function CopyMenu({ payload, disabled = false, label = "Copy body" }: Props) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const caretRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const pageActive = usePageActive();

  useEscape(() => setOpen(false), open);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  useEffect(() => {
    if ((disabled || !pageActive) && open) setOpen(false);
  }, [disabled, pageActive, open]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const anchor = groupRef.current?.getBoundingClientRect();
    if (!anchor) return;
    const right = Math.max(8, window.innerWidth - anchor.right);
    const menuRect = menuRef.current?.getBoundingClientRect();
    const spaceBelow = window.innerHeight - anchor.bottom - 8;
    const menuH = menuRect?.height ?? 0;
    const top = menuH > 0 && spaceBelow < menuH && anchor.top - 8 >= menuH ? anchor.top - menuH - 4 : anchor.bottom + 4;
    setPos({ top: Math.max(8, top), right });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !groupRef.current?.contains(t)) setOpen(false);
    };
    const onClose = (e: Event) => {
      if (e.type === "scroll" && menuRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [open]);

  const performCopy = async (result: CopyResult | null) => {
    if (!result) return;
    const ok = await writeClipboard(result);
    if (!ok) return;
    setCopied(true);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 1500);
  };

  const onPrimaryClick = () => {
    setOpen(false);
    void performCopy(primaryCopyResult(payload));
  };

  const onSelectOption = (opt: CopyOption) => {
    setOpen(false);
    void performCopy(opt.run());
  };

  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    const buttons = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    if (buttons.length === 0) return;
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let to = -1;
    if (e.key === "ArrowDown") to = (i + 1) % buttons.length;
    else if (e.key === "ArrowUp") to = (i - 1 + buttons.length) % buttons.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = buttons.length - 1;
    else if (e.key === "Tab") setOpen(false);
    if (to >= 0) {
      e.preventDefault();
      buttons[to].focus();
    }
  };

  const options = open ? buildCopyOptions(payload) : [];

  return (
    <div ref={groupRef} className="copy-split">
      <button
        type="button"
        className={`copy-split-main ${copied ? "copied" : ""}`}
        disabled={disabled}
        onClick={onPrimaryClick}
        aria-label={label}
        title={`${label} (formatted when valid)`}
      >
        <span className="icon-swap" data-active={copied ? "b" : "a"} aria-hidden="true">
          <span className="icon-swap-item a">
            <CopyIcon size={12} />
          </span>
          <span className="icon-swap-item b">
            <CheckIcon size={12} />
          </span>
        </span>
        <span className="copy-split-label">{copied ? "Copied" : "Copy"}</span>
      </button>
      <button
        ref={caretRef}
        type="button"
        className="copy-split-caret"
        disabled={disabled}
        aria-label="More copy options"
        title="More copy options"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronDownIcon size={11} />
      </button>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <ExitDiv
            ref={menuRef}
            className="overflow-popover copy-popover rr-pop rr-pop-tr"
            role="menu"
            aria-label="Copy options"
            onKeyDown={onMenuKeyDown}
            style={pos ? { top: pos.top, right: pos.right } : { visibility: "hidden" }}
          >
            {options.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="menuitem"
                className={`overflow-item ${opt.separated ? "separated" : ""}`}
                disabled={opt.disabled}
                title={opt.title}
                onClick={() => onSelectOption(opt)}
              >
                <span>{opt.label}</span>
                {opt.hint && <span className="copy-option-hint">{opt.hint}</span>}
              </button>
            ))}
          </ExitDiv>,
          document.body,
        )}
    </div>
  );
}
