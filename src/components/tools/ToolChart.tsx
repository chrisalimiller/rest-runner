import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import "./chart.css";
import { chartEmptyMessage, chartSummary, chartView, type ChartData } from "../../lib/tools/chartData";
import { resolveInputs, valueResolver } from "../../lib/tools/engine";
import { chartLayout, keyActive, markersAt, nearestIndex, pointText, tooltipAt } from "../../lib/tools/chartLayout";
import { chartScene, type SceneEl } from "../../lib/tools/chartSvg";
import { metricChartData, metricEmptyMessage, metricSourceOf, resolveMetric } from "../../lib/tools/chartMetric";
import type { SessionState } from "../../lib/tools/session";
import type { CallResult, Tool, ToolBlock, ToolCall } from "../../lib/tools/types";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMetricHistory } from "./useMetricHistory";

/** A Chart block in Use mode. It only draws what chartLayout worked out; the geometry is tested in lib/tools/chartLayout.test.ts. */

const CHART_HEIGHT = 240;
const SPARK_HEIGHT = 36;
/** The width used before the box has been measured, and where nothing can be measured (a static render). */
const FALLBACK_WIDTH = 480;
const TABLE_PAGE = 50;

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(Math.round(el.clientWidth));
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setWidth(Math.round(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

function SceneNode({ el }: { el: SceneEl }) {
  const a = el.attrs;
  switch (el.tag) {
    case "line":
      return <line className={String(a.class)} x1={a.x1} x2={a.x2} y1={a.y1} y2={a.y2} />;
    case "path":
      return <path className={String(a.class)} d={String(a.d)} />;
    case "rect":
      return <rect className={String(a.class)} x={a.x} y={a.y} width={a.width} height={a.height} />;
    case "circle":
      return <circle className={String(a.class)} cx={a.cx} cy={a.cy} r={a.r} />;
    case "text":
      return (
        <text className={String(a.class)} x={a.x} y={a.y} textAnchor={a["text-anchor"] as "start" | "middle" | "end"}>
          {el.text}
        </text>
      );
  }
}

export function Chart({ data, title }: { data: ChartData; title: string }) {
  const [box, measured] = useWidth();
  const spark = data.kind === "sparkline";
  const width = measured || FALLBACK_WIDTH;
  const height = spark ? SPARK_HEIGHT : CHART_HEIGHT;
  const layout = useMemo(() => chartLayout(data, { width, height }), [data, width, height]);
  const scene = useMemo(() => chartScene(layout), [layout]);
  const summary = useMemo(() => chartSummary(data, title), [data, title]);
  const [active, setActive] = useState<number | null>(null);
  const [pointerOver, setPointerOver] = useState(false);
  const [asTable, setAsTable] = useState(false);
  const [tableRows, setTableRows] = useState(TABLE_PAGE);
  const tableId = useId();
  const svg = useRef<SVGSVGElement>(null);

  // A new set of points (a refresh) can have fewer than the one that was focused.
  useEffect(() => {
    setActive((a) => (a !== null && a >= data.points.length ? null : a));
  }, [data]);

  const at = (e: PointerEvent<SVGSVGElement>) => {
    const r = svg.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    const i = nearestIndex(layout.xs, ((e.clientX - r.left) / r.width) * width);
    setActive(i >= 0 ? i : null);
  };
  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const act = keyActive(active, e.key, data.points.length);
    if (act === null) return;
    e.preventDefault();
    // Escape closes the tooltip only; it should not also close what the chart sits in.
    if (e.key === "Escape") e.stopPropagation();
    setActive(act.active);
  };

  const n = data.points.length;
  const tip = active !== null ? tooltipAt(data, active) : null;
  const markers = active !== null ? markersAt(layout, data, active) : [];
  const px = active !== null ? layout.xs[active] : 0;
  const flip = px > width / 2;

  return (
    <figure className={`tool-chart tool-chart-${data.kind}`} data-chart={data.kind}>
      <div ref={box} className="chart-box">
        <svg
          ref={svg}
          viewBox={`0 0 ${width} ${height}`}
          height={height}
          role="img"
          tabIndex={n > 0 ? 0 : undefined}
          aria-label={n > 0 ? `${summary} Use the arrow keys to move between points.` : summary}
          onPointerMove={(e) => {
            setPointerOver(true);
            at(e);
          }}
          onPointerLeave={() => {
            setPointerOver(false);
            if (document.activeElement !== svg.current) setActive(null);
          }}
          onBlur={() => {
            if (!pointerOver) setActive(null);
          }}
          onKeyDown={onKeyDown}
        >
          {scene.map((el, i) => (
            <SceneNode key={i} el={el} />
          ))}
          {active !== null && layout.axes && <line className="chart-guide" x1={px} x2={px} y1={layout.plot.top} y2={layout.plot.bottom} />}
          {markers.map((m) => (
            <circle key={m.series} className={`chart-marker chart-s${m.slot}`} cx={m.cx} cy={m.cy} r={4} />
          ))}
        </svg>
        {tip && (
          <div className="chart-tooltip" aria-hidden="true" style={{ left: px, top: layout.plot.top, transform: flip ? "translateX(calc(-100% - 12px))" : "translateX(12px)" }}>
            <div className="chart-tooltip-x">{tip.x}</div>
            {tip.rows.map((r) => (
              <div key={r.series} className={`chart-tooltip-row chart-s${r.slot}`}>
                <span className="chart-swatch" />
                <span>{r.label}</span>
                <span className="chart-value">{r.value}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {data.series.length > 1 && !spark && (
        <ul className="chart-legend" aria-label="Series">
          {data.series.map((s, i) => (
            <li key={i} className={`chart-s${s.slot}`}>
              <span className="chart-swatch" />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      <div className="chart-foot">
        <p className="chart-readout" role="status">
          {active !== null ? pointText(data, active) : ""}
        </p>
        {layout.drawn.shown < layout.drawn.total && <p className="muted small chart-note">Drawn from {layout.drawn.total.toLocaleString()} points: the highest and lowest value in each pixel column.</p>}
        {data.skipped > 0 && <p className="muted small chart-note">{data.skipped.toLocaleString()} {data.skipped === 1 ? "item has" : "items have"} no {data.xLabel} and {data.skipped === 1 ? "is" : "are"} left out.</p>}
        {n > 0 && (
          <Button type="button" variant="link" size="xs" className="link-btn small" aria-pressed={asTable} aria-controls={tableId} onClick={() => setAsTable((v) => !v)}>
            {asTable ? "Hide table" : "Show as table"}
          </Button>
        )}
      </div>
      {asTable && (
        <div className="chart-table-wrap rounded-md border border-border" id={tableId}>
          <Table className="chart-table">
            <TableCaption className="px-3 pb-2 text-left">{summary}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{data.xLabel}</TableHead>
                {data.series.map((s, i) => (
                  <TableHead key={i} scope="col">
                    {s.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.points.slice(0, tableRows).map((_, i) => {
                const t = tooltipAt(data, i)!;
                return (
                  <TableRow key={i}>
                    <th scope="row" className="px-3 py-1.5 text-left font-medium text-foreground">{t.x}</th>
                    {t.rows.map((r) => (
                      <TableCell key={r.series} className="py-1.5">{r.value}</TableCell>
                    ))}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {n > tableRows && (
            <Button type="button" variant="link" size="xs" className="link-btn small" onClick={() => setTableRows((r) => r + TABLE_PAGE)}>
              Show {Math.min(TABLE_PAGE, n - tableRows)} more of {(n - tableRows).toLocaleString()} left
            </Button>
          )}
        </div>
      )}
    </figure>
  );
}

/** The body of a Chart block: what its call answered, drawn, or why there is nothing to draw. */
export function ChartBody({ block, tool, call, result, results, inputs, title }: { block: ToolBlock; tool: Tool; call: ToolCall; result: CallResult | undefined; results: Record<string, CallResult>; inputs: Record<string, string>; title: string }) {
  // Hovering redraws the block; the points are read again only when the answer or the settings change.
  const view = useMemo(() => chartView(block, call, result, valueResolver(tool, resolveInputs(tool, inputs), results)), [block.chart, tool, call, result, results, inputs]);
  if (!view.ok) return <p className="muted small">{chartEmptyMessage(view.reason)}</p>;
  return <Chart data={view.data} title={title} />;
}

/**
 * A Chart block of stored history: the readings of one tracked value, by time. It needs no request and sends none. The series read is the
 * one of the lookup on screen (the inputs it ran with, as a Number block's history is), else of what is typed now.
 */
export function MetricChartBody({ block, tool, state, title, environmentId }: { block: ToolBlock; tool: Tool; state: SessionState; title: string; environmentId: string | null }) {
  const found = metricSourceOf(block);
  const source = found?.source;
  const sourceCall = source ? tool.blocks.find((b) => b.id === source.blockId)?.callId : undefined;
  const inputs = (sourceCall !== undefined ? state.stamps[sourceCall]?.inputs : undefined) ?? state.inputs;
  const resolved = useMemo(() => (source ? resolveMetric(tool, source, inputs, environmentId) : null), [tool, source, inputs, environmentId]);
  const points = useMetricHistory(tool.id, resolved?.ok ? resolved.key : null);
  const kind = found?.spec.kind;
  const data = useMemo(() => (resolved?.ok && kind && points && points.length > 0 ? metricChartData(kind, resolved.label, resolved.format, points) : null), [resolved, kind, points]);
  if (!resolved) return null;
  if (!resolved.ok) return <p className="muted small">{metricEmptyMessage(resolved.reason, resolved.label, tool.inputs.length > 0)}</p>;
  if (points === null) return <p className="muted small" role="status">Reading the history…</p>;
  if (!data) return <p className="muted small">{metricEmptyMessage("no-history", resolved.label, tool.inputs.length > 0)}</p>;
  return <Chart data={data} title={title} />;
}
