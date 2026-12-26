import { useRef } from "react";
import { useEscape } from "../useEscape";
import { useExitTransition } from "../useExitTransition";
import { useFocusTrap } from "../useFocusTrap";
import { DialogTitleBar } from "./WindowControls";

interface Props {
  label: string;
  onClose: () => void;
  onChange?: () => void;
  children: React.ReactNode;
  /** Class of the dialog box itself, after `modal` (or `sheet` with `sheet`). */
  className?: string;
  /** A side sheet instead of a centred modal. */
  sheet?: boolean;
}

/** A modal dialog: backdrop click and Escape close it, Tab stays inside, focus goes back to where it was. */
export function Modal({ label, onClose, onChange, children, className = "", sheet = false }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  useExitTransition(backdrop);
  useEscape(onClose);
  useFocusTrap(box);
  return (
    <div ref={backdrop} data-state="open" className={sheet ? "sheet-backdrop" : "modal-backdrop"} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className={`${sheet ? "sheet" : "modal"} ${className}`.trim()} role="dialog" aria-modal="true" aria-label={label} onChange={onChange}>
        {children}
      </div>
      <DialogTitleBar />
    </div>
  );
}
