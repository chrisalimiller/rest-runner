import type * as React from "react";
import { cn } from "@/lib/utils";

type TextareaProps = React.ComponentProps<"textarea">;

function Textarea({ className, ...props }: TextareaProps) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-[72px] w-full rounded-md border border-input/90 bg-background px-2.5 py-2 text-[13px] leading-relaxed text-foreground transition-[border-color,box-shadow,background-color] duration-120 outline-none placeholder:text-muted-foreground/75 selection:bg-primary/30 selection:text-foreground hover:border-muted-foreground/50 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/25",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea, type TextareaProps };
