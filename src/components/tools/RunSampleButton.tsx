import type { ComponentProps, CSSProperties } from "react";
import type { guardFor } from "../../lib/environments";

export type SampleGuard = Pick<NonNullable<ReturnType<typeof guardFor>>, "name" | "cssColor">;

export function RunSampleButton({ guard, className, children, ...props }: ComponentProps<"button"> & { guard?: SampleGuard | null }) {
  return (
    <button
      type="button"
      {...props}
      className={guard ? `${className} guarded` : className}
      style={guard ? ({ "--guard": guard.cssColor } as CSSProperties) : undefined}
    >
      {children}{guard && ` on ${guard.name}`}
    </button>
  );
}
