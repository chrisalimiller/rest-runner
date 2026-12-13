import { forwardRef, useImperativeHandle, useRef, type HTMLAttributes } from "react";
import { useExitTransition } from "./useExitTransition";

/** An aside that plays its exit animation when it unmounts (see useExitTransition); for panels rendered as `{open && ...}`. */
export const ExitAside = forwardRef<HTMLElement, HTMLAttributes<HTMLElement>>(function ExitAside(props, ref) {
  const inner = useRef<HTMLElement>(null);
  useImperativeHandle(ref, () => inner.current as HTMLElement);
  useExitTransition(inner);
  return <aside ref={inner} data-state="open" {...props} />;
});
