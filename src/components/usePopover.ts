import { useEffect, useRef, useState } from "react";
import { useEscape } from "./useEscape";

/** A panel that a button opens under itself. A click elsewhere closes it, and so does Escape, which gives the button the focus back. */
export function usePopover() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    if (box.current?.contains(document.activeElement)) button.current?.focus();
    setOpen(false);
  };
  useEscape(close, open);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  return { open, close, box, button: { ref: button, "aria-expanded": open, "aria-haspopup": "dialog" as const, onClick: () => (open ? close() : setOpen(true)) } };
}
