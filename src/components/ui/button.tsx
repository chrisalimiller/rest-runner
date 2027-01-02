import type * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-[13px] font-medium transition-[background-color,border-color,color,box-shadow] duration-120 select-none outline-none focus-visible:ring-2 focus-visible:ring-ring/65 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground border border-primary/80 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)] hover:bg-primary/90 active:bg-primary/85",
        primary:
          "bg-[#238636] text-white border border-[#2ea043]/60 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.14)] hover:bg-[#2ea043] active:bg-[#1f7a33] disabled:bg-card disabled:text-[#6e7681] disabled:border-border/70 disabled:shadow-none",
        guarded:
          "border border-[var(--guard)] bg-[color-mix(in_srgb,var(--guard)_14%,transparent)] text-foreground hover:bg-[color-mix(in_srgb,var(--guard)_22%,transparent)] active:bg-[color-mix(in_srgb,var(--guard)_30%,transparent)]",
        destructive:
          "bg-destructive text-destructive-foreground border border-destructive/80 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)] hover:bg-destructive/90 active:bg-destructive/85",
        outline:
          "border border-border bg-transparent text-foreground shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)] hover:bg-accent hover:text-accent-foreground hover:border-muted-foreground/40 active:bg-accent/80",
        secondary:
          "border border-border/90 bg-secondary text-secondary-foreground shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)] hover:bg-secondary/80 hover:border-muted-foreground/35 active:bg-secondary/70",
        ghost:
          "border border-transparent bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground active:bg-accent/80",
        link:
          "border-0 bg-transparent text-primary underline-offset-4 hover:underline p-0 h-auto",
      },
      size: {
        xs: "h-[calc(26px*var(--ui-scale,1))] rounded-md px-2 text-xs gap-1 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-[calc(28px*var(--ui-scale,1))] rounded-md px-2.5 text-xs gap-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        default: "h-[calc(32px*var(--ui-scale,1))] rounded-md px-3 text-[13px] gap-1.5",
        lg: "h-[calc(36px*var(--ui-scale,1))] rounded-md px-3.5 text-[13px] gap-1.5",
        "icon-xs": "size-[calc(26px*var(--ui-scale,1))] rounded-md p-0 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-[calc(28px*var(--ui-scale,1))] rounded-md p-0 [&_svg:not([class*='size-'])]:size-3.5",
        icon: "size-[calc(32px*var(--ui-scale,1))] rounded-md p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  };

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  type,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      data-slot="button"
      type={asChild ? undefined : (type ?? "button")}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants, type ButtonProps };
