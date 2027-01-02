import { Toaster as Sonner, type ToasterProps } from "sonner";
import { cn } from "@/lib/utils";

function Toaster({ className, ...props }: ToasterProps) {
  return (
    <Sonner
      className={cn("toaster group", className)}
      position="bottom-right"
      toastOptions={{
        classNames: {
          toast:
            "group toast rounded-md border border-border bg-popover text-popover-foreground shadow-lg shadow-black/30 text-[13px]",
          description: "text-xs text-muted-foreground",
          actionButton:
            "rounded-[4px] bg-primary text-primary-foreground text-xs font-medium px-2.5 py-1",
          cancelButton:
            "rounded-[4px] bg-secondary text-secondary-foreground text-xs font-medium px-2.5 py-1",
          closeButton:
            "border-border bg-popover text-muted-foreground hover:text-foreground",
        },
      }}
      {...props}
    />
  );
}

export { Toaster };
