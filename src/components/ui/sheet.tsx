import type * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { DialogTitleBar } from "../shell/WindowControls";
import { OpenerContext, useDialogContent, useDialogRoot } from "./dialog";

function Sheet(props: React.ComponentProps<typeof SheetPrimitive.Root>) {
  const { opener, open } = useDialogRoot(props.open);
  return (
    <OpenerContext.Provider value={opener}>
      <SheetPrimitive.Root data-slot="sheet" {...props} open={open} />
    </OpenerContext.Provider>
  );
}

function SheetTrigger(props: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose(props: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal(props: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-[1200] bg-black/50 backdrop-blur-[1px] data-[state=open]:animate-ui-fade-in data-[state=closed]:animate-ui-fade-out",
        className,
      )}
      {...props}
    />
  );
}

type SheetSide = "top" | "right" | "bottom" | "left";

const sheetSideClasses: Record<SheetSide, string> = {
  right:
    "inset-y-0 right-0 h-full w-3/4 max-w-md border-l border-border data-[state=open]:animate-ui-slide-in-right data-[state=closed]:animate-ui-slide-out-right",
  left:
    "inset-y-0 left-0 h-full w-3/4 max-w-md border-r border-border data-[state=open]:animate-ui-slide-in-left data-[state=closed]:animate-ui-slide-out-left",
  top:
    "inset-x-0 top-0 h-auto border-b border-border data-[state=open]:animate-ui-slide-in-top data-[state=closed]:animate-ui-slide-out-top",
  bottom:
    "inset-x-0 bottom-0 h-auto border-t border-border data-[state=open]:animate-ui-slide-in-bottom data-[state=closed]:animate-ui-slide-out-bottom",
};

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  onEscapeKeyDown,
  onInteractOutside,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: SheetSide;
  showCloseButton?: boolean;
}) {
  const content = useDialogContent({ onEscapeKeyDown, onInteractOutside, onCloseAutoFocus });
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        aria-modal="true"
        className={cn(
          "fixed z-[1200] flex flex-col gap-4 bg-popover text-popover-foreground shadow-[0_16px_40px_-8px_rgba(1,4,9,0.72),inset_0_1px_0_0_rgba(255,255,255,0.045)] outline-none",
          sheetSideClasses[side],
          className,
        )}
        {...props}
        {...content}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close
            data-slot="sheet-close"
            className="absolute top-3.5 right-3.5 inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors duration-120 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/65 disabled:pointer-events-none"
            aria-label="Close"
          >
            <X className="size-4" />
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
      <DialogTitleBar />
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-1 p-4 pb-0", className)}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4 pt-0 sm:flex-row sm:justify-end", className)}
      {...props}
    />
  );
}

function SheetTitle({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("text-[15px] font-semibold leading-tight tracking-tight text-foreground", className)}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-[13px] text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetOverlay,
  SheetPortal,
  SheetTitle,
  SheetTrigger,
};
