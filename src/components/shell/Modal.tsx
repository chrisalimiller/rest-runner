import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { DialogTitleBar } from "./WindowControls";

interface Props {
  label: string;
  onClose: () => void;
  onChange?: () => void;
  children: ReactNode;
  /** Class of the dialog box itself, after `modal` (or `sheet` with `sheet`). */
  className?: string;
  /** A side sheet instead of a centred modal. */
  sheet?: boolean;
}

const isDialogKeepOpenTarget = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest(".toast-region, .dialog-titlebar");

/**
 * A modal dialog backed by shadcn Dialog / Sheet: a click on the backdrop and Escape close it
 * (ignoring the second click of a double click that opened it), focus stays inside and returns on close.
 * Preserves Tauri frameless chrome (`DialogTitleBar`) and SSR output for static markup unit tests.
 */
export function Modal({ label, onClose, onChange, children, className = "", sheet = false }: Props) {
  // Radix portals render nothing in Node SSR (renderToStaticMarkup unit tests).
  if (typeof document === "undefined") {
    return (
      <div className={sheet ? "sheet-backdrop" : "modal-backdrop"}>
        <div
          className={cn(sheet ? "sheet" : "modal", className)}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          onChange={onChange}
        >
          {children}
        </div>
        <DialogTitleBar />
      </div>
    );
  }

  if (sheet) {
    return (
      <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
        <SheetContent
          side="right"
          showCloseButton={false}
          aria-label={label}
          onChange={onChange}
          onPointerDownOutside={(e) => {
            if (e.detail.originalEvent.detail >= 2 || isDialogKeepOpenTarget(e.detail.originalEvent.target)) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isDialogKeepOpenTarget(e.detail.originalEvent.target)) e.preventDefault();
          }}
          className={cn(
            "sheet gap-0 border-l border-border bg-popover p-0 text-popover-foreground shadow-[0_16px_40px_-8px_rgba(1,4,9,0.72),inset_0_1px_0_0_rgba(255,255,255,0.045)]",
            className,
          )}
        >
          <SheetTitle className="sr-only">{label}</SheetTitle>
          <SheetDescription className="sr-only">{label}</SheetDescription>
          {children}
          <DialogTitleBar />
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        aria-label={label}
        onChange={onChange}
        onPointerDownOutside={(e) => {
          if (e.detail.originalEvent.detail >= 2 || isDialogKeepOpenTarget(e.detail.originalEvent.target)) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (isDialogKeepOpenTarget(e.detail.originalEvent.target)) e.preventDefault();
        }}
        className={cn(
          "modal gap-0 border border-border/90 bg-popover p-0 text-popover-foreground shadow-[0_16px_40px_-8px_rgba(1,4,9,0.72),0_4px_14px_-4px_rgba(1,4,9,0.48),inset_0_1px_0_0_rgba(255,255,255,0.05)]",
          className,
        )}
      >
        <DialogTitle className="sr-only">{label}</DialogTitle>
        <DialogDescription className="sr-only">{label}</DialogDescription>
        {children}
      </DialogContent>
      <DialogTitleBar />
    </Dialog>
  );
}
