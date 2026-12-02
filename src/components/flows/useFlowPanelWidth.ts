import { useCallback, useEffect, useRef, useState } from "react";
import { load, save } from "../../lib/storage";

const KEY = "rest-runner.flows-panel-width";
export const FLOW_PANEL_DEFAULT = 640;
export const FLOW_PANEL_MIN = 280;
const FLOW_PANEL_MAX = 720;
/** The canvas always keeps at least this much room. */
const CANVAS_MIN = 360;

/** Width of the Flows right panel in px, remembered in local storage. Drag the handle to change it; double-click resets it. */
export function useFlowPanelWidth(layoutRef: React.RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState<number>(() => {
    const v = load<number>(KEY, FLOW_PANEL_DEFAULT);
    return typeof v === "number" && Number.isFinite(v) ? Math.min(FLOW_PANEL_MAX, Math.max(FLOW_PANEL_MIN, v)) : FLOW_PANEL_DEFAULT;
  });
  const widthRef = useRef(width);
  widthRef.current = width;

  const clamp = useCallback(
    (w: number) => {
      const total = layoutRef.current?.getBoundingClientRect().width ?? 1280;
      const max = Math.max(FLOW_PANEL_MIN, Math.min(FLOW_PANEL_MAX, total - CANVAS_MIN - 240));
      return Math.round(Math.min(max, Math.max(FLOW_PANEL_MIN, w)));
    },
    [layoutRef],
  );

  const commit = useCallback((w: number) => {
    setWidth(w);
    save(KEY, w);
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      const el = layoutRef.current;
      if (!el) return;
      e.preventDefault();
      const right = el.getBoundingClientRect().right;
      let last = widthRef.current;
      const onMove = (ev: PointerEvent) => {
        last = clamp(right - ev.clientX);
        setWidth(last);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        document.body.classList.remove("dragging-split");
        save(KEY, last);
      };
      document.body.classList.add("dragging-split");
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [layoutRef, clamp],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      commit(clamp(widthRef.current + (e.key === "ArrowLeft" ? 16 : -16)));
    },
    [clamp, commit],
  );

  const reset = useCallback(() => commit(clamp(FLOW_PANEL_DEFAULT)), [clamp, commit]);

  // A smaller window shrinks the panel instead of squeezing the canvas away.
  useEffect(() => {
    const onResize = () => setWidth((w) => clamp(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clamp]);

  return { width, onPointerDown, onKeyDown, reset };
}
