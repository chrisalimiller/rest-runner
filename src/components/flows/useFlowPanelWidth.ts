import { useCallback, useLayoutEffect, useState } from "react";
import { draggedColumnWidth, FLOW_PANEL_DEFAULT, FLOW_PANEL_MAX, FLOW_PANEL_MIN, flowPanelWidth } from "../../lib/columnWidth";
import { load, save } from "../../lib/storage";

const KEY = "rest-runner.flows-panel-width";

/** Fit the shared settings and run panel around the sidebar's target width. */
export function useFlowPanelWidth(layoutRef: React.RefObject<HTMLElement | null>, nav: number, palette: number) {
  const [preferred, setPreferred] = useState(() => {
    const saved = load<number>(KEY, FLOW_PANEL_DEFAULT);
    return Number.isFinite(saved) ? Math.min(FLOW_PANEL_MAX, Math.max(FLOW_PANEL_MIN, saved)) : FLOW_PANEL_DEFAULT;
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

  const clamp = useCallback((w: number) => flowPanelWidth(w, total, nav, palette), [total, nav, palette]);
  const width = clamp(preferred);

  const commit = useCallback((w: number) => {
    setPreferred(w);
    save(KEY, w);
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    const el = layoutRef.current;
    if (!el) return;
    e.preventDefault();
    const startX = e.clientX;
    let last: number | undefined;
    const onMove = (ev: PointerEvent) => {
      last = draggedColumnWidth(width, clamp(width + startX - ev.clientX));
      setPreferred(last ?? preferred);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.classList.remove("dragging-split");
      if (last !== undefined) commit(last);
    };
    document.body.classList.add("dragging-split");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, [layoutRef, clamp, commit, preferred, width]);

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = clamp(width + (e.key === "ArrowLeft" ? 16 : -16));
    if (next !== width) commit(next);
  }, [clamp, commit, width]);

  const reset = useCallback(() => commit(FLOW_PANEL_DEFAULT), [commit]);

  return { width, onPointerDown, onKeyDown, reset };
}
