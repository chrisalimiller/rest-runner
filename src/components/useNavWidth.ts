import { useCallback, useEffect, useRef, useState } from "react";
import { load, save } from "../lib/storage";

export const NAV_DEFAULT = 240;
export const NAV_MIN = 180;
const NAV_MAX = 480;
/** The main area always keeps at least this much room. */
const MAIN_MIN = 420;

/**
 * Width in px of a left sidebar, remembered in local storage under `key`. Drag the handle to change it,
 * use the arrow keys on it for 16px steps, double-click resets it. `layoutRef` is the element whose left
 * edge the sidebar starts at; `reserved` is the width of everything else that must stay beside the main area.
 */
export function useNavWidth(key: string, layoutRef: React.RefObject<HTMLElement | null>, fallback = NAV_DEFAULT, reserved = 0) {
  const [width, setWidth] = useState<number>(() => {
    const v = load<number>(key, fallback);
    return typeof v === "number" && Number.isFinite(v) ? Math.min(NAV_MAX, Math.max(NAV_MIN, v)) : fallback;
  });
  const widthRef = useRef(width);
  widthRef.current = width;

  const clamp = useCallback(
    (w: number) => {
      const total = layoutRef.current?.getBoundingClientRect().width ?? 1280;
      const max = Math.max(NAV_MIN, Math.min(NAV_MAX, total - MAIN_MIN - reserved));
      return Math.round(Math.min(max, Math.max(NAV_MIN, w)));
    },
    [layoutRef, reserved],
  );

  const commit = useCallback(
    (w: number) => {
      setWidth(w);
      save(key, w);
    },
    [key],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      const el = layoutRef.current;
      if (!el) return;
      e.preventDefault();
      const left = el.getBoundingClientRect().left;
      let last = widthRef.current;
      const onMove = (ev: PointerEvent) => {
        last = clamp(ev.clientX - left);
        setWidth(last);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        document.body.classList.remove("dragging-split");
        save(key, last);
      };
      document.body.classList.add("dragging-split");
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [layoutRef, clamp, key],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      commit(clamp(widthRef.current + (e.key === "ArrowRight" ? 16 : -16)));
    },
    [clamp, commit],
  );

  const reset = useCallback(() => commit(clamp(fallback)), [clamp, commit, fallback]);

  // A smaller window shrinks the sidebar instead of squeezing the main area away.
  useEffect(() => {
    const onResize = () => setWidth((w) => clamp(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clamp]);

  return { width, onPointerDown, onKeyDown, reset };
}

/** Props for the drag handle `<div className="nav-resize">` that sits on the sidebar's right edge. */
export function navHandleProps(nav: ReturnType<typeof useNavWidth>) {
  return {
    role: "separator" as const,
    "aria-orientation": "vertical" as const,
    "aria-label": "Resize the sidebar",
    "aria-valuenow": nav.width,
    tabIndex: 0,
    onPointerDown: nav.onPointerDown,
    onKeyDown: nav.onKeyDown,
    onDoubleClick: nav.reset,
  };
}
