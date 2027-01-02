import type { ComponentProps, CSSProperties } from "react";
import type { guardFor } from "../../lib/environments";
import { Button } from "@/components/ui/button";

export type SampleGuard = Pick<NonNullable<ReturnType<typeof guardFor>>, "name" | "cssColor">;

export function RunSampleButton({ guard, className, children, ...props }: ComponentProps<"button"> & { guard?: SampleGuard | null }) {
  const cleanedClassName = className
    ?.split(/\s+/)
    .filter((token) => token && token !== "secondary" && token !== "guarded")
    .join(" ") || undefined;

  return (
    <Button
      type="button"
      variant={guard ? "guarded" : "primary"}
      size="lg"
      {...props}
      className={cleanedClassName}
      style={guard ? ({ "--guard": guard.cssColor } as CSSProperties) : undefined}
    >
      {children}{guard && ` on ${guard.name}`}
    </Button>
  );
}
