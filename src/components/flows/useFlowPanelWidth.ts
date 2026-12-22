import { useCallback, useLayoutEffect, useState } from "react";
import { FLOW_PANEL_DEFAULT, FLOW_PANEL_MAX, FLOW_PANEL_MIN, FLOW_PANEL_REPORT, flowPanelWidth } from "../../lib/columnWidth";
import { load, save } from "../../lib/storage";

const KEY = "rest-runner.flows-panel-width";

/** The run summary can borrow more room without changing the saved editor width. */
export function useFlowPanelWidth(layoutRef: React.RefObject<HTMLElement | null>, navCollapsed: boolean, palette: number, expanded: boolean) {
  const [preferred, setPreferred] = useState(() => {
    const saved = load<number>(KEY, FLOW_PANEL_DEFAULT);
    return Number.isFinite(saved) ? Math.min(FLOW_PANEL_MAX, Math.max(FLOW_PANEL_MIN, saved)) : FLOW_PANEL_DEFAULT;
  });
  const [reportWidth, setReportWidth] = useState<number | null>(null);
  const [{ total, nav }, setSpace] = useState({ total: 0, nav: 0 });

  useLayoutEffect(() => {
    const el = layoutRef.current;
    if (!el) return;
    const sidebar = el.querySelector<HTMLElement>(navCollapsed ? ".runbook-nav.collapsed" : ".runbook-nav:not([hidden])");
    const measure = () => {
      const total = el.clientWidth;
      if (total === 0) return;
      const nav = sidebar?.offsetWidth ?? 0;
      setSpace((previous) => previous.total === total && previous.nav === nav ? previous : { total, nav });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (sidebar) observer.observe(sidebar);
    return () => observer.disconnect();
  }, [layoutRef, navCollapsed]);

  const clamp = useCallback((w: number) => flowPanelWidth(w, total, nav, palette), [total, nav, palette]);
  const width = clamp(expanded ? reportWidth ?? Math.max(preferred, FLOW_PANEL_REPORT) : preferred);

  const update = useCallback((w: number) => {
    if (expanded) setReportWidth(w);
    else setPreferred(w);
  }, [expanded]);

  const commit = useCallback((w: number) => {
    update(w);
    if (!expanded) save(KEY, w);
  }, [expanded, update]);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    const el = layoutRef.current;
    if (!el) return;
    e.preventDefault();
    const right = el.getBoundingClientRect().right;
    let last: number | undefined;
    const onMove = (ev: PointerEvent) => {
      last = clamp(right - ev.clientX);
      update(last);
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
  }, [layoutRef, clamp, commit, update]);

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = clamp(width + (e.key === "ArrowLeft" ? 16 : -16));
    if (next !== width) commit(next);
  }, [clamp, commit, width]);

  const reset = useCallback(() => {
    if (expanded) setReportWidth(null);
    else commit(FLOW_PANEL_DEFAULT);
  }, [commit, expanded]);

  return { width, onPointerDown, onKeyDown, reset };
}
