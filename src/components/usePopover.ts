import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useEscape } from "./useEscape";

/** Under the button, or above it when there is more room. Fixed, so that a column that scrolls does not cut the panel off. */
function placeAt(button: HTMLElement): CSSProperties {
  const at = button.getBoundingClientRect();
  const right = Math.max(16, window.innerWidth - at.right);
  const below = window.innerHeight - at.bottom - 16;
  const above = at.top - 16;
  return below >= 260 || below >= above ? { right, top: at.bottom + 6, maxHeight: Math.min(420, below) } : { right, bottom: window.innerHeight - at.top + 6, maxHeight: Math.min(420, above) };
}

/** A panel that a button opens under itself. A click elsewhere closes it, and so does Escape, which gives the button the focus back. */
export function usePopover() {
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const open = place !== null;
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    if (box.current?.contains(document.activeElement)) button.current?.focus();
    setPlace(null);
  };
  useEscape(close, open);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setPlace(null);
    };
    const moved = () => setPlace(null);
    document.addEventListener("mousedown", away);
    window.addEventListener("resize", moved);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("resize", moved);
    };
  }, [open]);
  return { open, close, box, place: place ?? undefined, button: { ref: button, "aria-expanded": open, "aria-haspopup": "dialog" as const, onClick: () => (open ? close() : button.current && setPlace(placeAt(button.current))) } };
}
