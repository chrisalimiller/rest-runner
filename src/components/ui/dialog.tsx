import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { usePageActive } from "../pageActive";
import { keepFocus } from "../shell/focusHome";
import { DialogTitleBar } from "../shell/WindowControls";
import { useFocusTrap } from "../useFocusTrap";

/** Where focus was when the dialog opened. */
const OpenerContext = React.createContext<React.RefObject<HTMLElement | null> | null>(null);

/**
 * Root state shared by dialogs and sheets. A hidden page stays mounted but its dialog is portaled to the body,
 * so the dialog is closed (not dismissed) while its page is hidden.
 */
function useDialogRoot(open: boolean | undefined) {
  const pageActive = usePageActive();
  const opener = React.useRef<HTMLElement | null>(null);
  const wasOpen = React.useRef(false);
  // Taken while rendering: focus moves into the dialog during the commit, before any effect runs.
  if (open && !wasOpen.current && typeof document !== "undefined") opener.current = document.activeElement as HTMLElement | null;
  wasOpen.current = !!open;
  return { opener, open: open === undefined ? undefined : open && pageActive };
}

type ContentProps = React.ComponentProps<typeof DialogPrimitive.Content>;

/**
 * Content behaviour shared by dialogs and sheets: Tab reaches the notices, using them or the window buttons
 * does not dismiss, and focus returns to the opener although no `DialogTrigger` is used.
 */
function useDialogContent({
  onEscapeKeyDown,
  onInteractOutside,
  onCloseAutoFocus,
}: Pick<ContentProps, "onEscapeKeyDown" | "onInteractOutside" | "onCloseAutoFocus">) {
  const opener = React.useContext(OpenerContext);
  const pageActive = usePageActive();
  const pageActiveRef = React.useRef(pageActive);
  pageActiveRef.current = pageActive;
  const [node, setNode] = React.useState<HTMLDivElement | null>(null);
  // Captured before Radix's own Tab loop, which knows nothing of the notices.
  useFocusTrap(React.useMemo(() => ({ current: node }), [node]), true, true);
  return {
    ref: setNode,
    onEscapeKeyDown: (e: KeyboardEvent) => {
      onEscapeKeyDown?.(e);
      // Escape in a notice only goes back to the dialog (Toast.tsx).
      if (e.target instanceof Element && e.target.closest(".toast-region")) e.preventDefault();
    },
    onInteractOutside: (e: Parameters<NonNullable<ContentProps["onInteractOutside"]>>[0]) => {
      onInteractOutside?.(e);
      const target = e.detail.originalEvent.target;
      if (target instanceof Element && target.closest(".toast-region, .dialog-titlebar")) e.preventDefault();
    },
    onCloseAutoFocus: (e: Event) => {
      onCloseAutoFocus?.(e);
      if (e.defaultPrevented) return;
      e.preventDefault();
      // Switching pages hides the dialog without closing it: leave focus on the page being shown.
      if (!pageActiveRef.current) return;
      // Whatever closed the dialog may have put focus somewhere on purpose.
      const focused = document.activeElement;
      if (focused && focused !== document.body && focused.isConnected) return;
      const back = opener?.current;
      if (back && back !== document.body && back.isConnected && back.getClientRects().length > 0 && !back.closest("[inert]")) back.focus();
      else keepFocus();
    },
  };
}

function Dialog(props: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const { opener, open } = useDialogRoot(props.open);
  return (
    <OpenerContext.Provider value={opener}>
      <DialogPrimitive.Root data-slot="dialog" {...props} open={open} />
    </OpenerContext.Provider>
  );
}

function DialogTrigger(props: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal(props: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose(props: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 z-[1200] bg-[#010409]/60 backdrop-blur-[2px] data-[state=open]:animate-ui-fade-in data-[state=closed]:animate-ui-fade-out",
        className,
      )}
      {...props}
    />
  );
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  onEscapeKeyDown,
  onInteractOutside,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
}) {
  const content = useDialogContent({ onEscapeKeyDown, onInteractOutside, onCloseAutoFocus });
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        aria-modal="true"
        className={cn(
          "fixed top-1/2 left-1/2 z-[1200] grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border border-border/90 bg-popover p-5 text-popover-foreground shadow-[0_16px_40px_-8px_rgba(1,4,9,0.72),0_4px_14px_-4px_rgba(1,4,9,0.48),inset_0_1px_0_0_rgba(255,255,255,0.05)] outline-none sm:max-w-lg data-[state=open]:animate-ui-zoom-in data-[state=closed]:animate-ui-zoom-out",
          className,
        )}
        {...props}
        {...content}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="absolute top-3.5 right-3.5 inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors duration-120 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/65 disabled:pointer-events-none"
            aria-label="Close"
          >
            <X className="size-4" />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
      <DialogTitleBar />
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1 text-left", className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)}
      {...props}
    />
  );
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-[15px] font-semibold leading-tight tracking-tight text-foreground", className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-[13px] leading-relaxed text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
  OpenerContext,
  useDialogContent,
  useDialogRoot,
};
