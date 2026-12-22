import { useCallback, useLayoutEffect, useState } from "react";
import { draggedColumnWidth, fittedColumnWidth } from "../lib/columnWidth";
import { load, save } from "../lib/storage";

export const NAV_DEFAULT = 240;
export const NAV_MIN = 180;
const NAV_MAX = 480;
/** The main area always keeps at least this much room. */
export const NAV_MAIN_MIN = 420;

/**
 * Width in px of a left sidebar, remembered in local storage under `key`. Drag the handle to change it,
 * use the arrow keys on it for 16px steps, double-click resets it. `layoutRef` is the element whose left
 * edge the sidebar starts at; `reserved` is the width of everything else that must stay beside the main area,
 * as a number or worked out from the layout's measured width.
 */
export function useNavWidth(key: string, layoutRef: React.RefObject<HTMLElement | null>, fallback = NAV_DEFAULT, reserved: number | ((total: number) => number) = 0) {
  const [preferred, setPreferred] = useState<number>(() => {
    const v = load<number>(key, fallback);
    return typeof v === "number" && Number.isFinite(v) ? Math.min(NAV_MAX, Math.max(NAV_MIN, v)) : fallback;
  });
  const [total, setTotal] = useState(0);

  useLayoutEffect(() => {
    const el = layoutRef.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      if (width > 0) setTotal(width);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [layoutRef]);

  const beside = typeof reserved === "number" ? reserved : reserved(total);
  const clamp = useCallback(
    (w: number) => fittedColumnWidth(w, total, NAV_MAIN_MIN + beside, NAV_MIN, NAV_MAX),
    [total, beside],
  );
  const width = clamp(preferred);

  const commit = useCallback(
    (w: number) => {
      setPreferred(w);
      save(key, w);
    },
    [key],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      const el = layoutRef.current;
      if (!el) return;
      e.preventDefault();
      const startX = e.clientX;
      let last: number | undefined;
      const onMove = (ev: PointerEvent) => {
        last = draggedColumnWidth(width, clamp(width + ev.clientX - startX));
        setPreferred(last ?? preferred);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        document.body.classList.remove("dragging-split");
        if (last !== undefined) save(key, last);
      };
      document.body.classList.add("dragging-split");
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [layoutRef, clamp, key, preferred, width],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const next = clamp(width + (e.key === "ArrowRight" ? 16 : -16));
      if (next !== width) commit(next);
    },
    [clamp, commit, width],
  );

  const reset = useCallback(() => commit(fallback), [commit, fallback]);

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
