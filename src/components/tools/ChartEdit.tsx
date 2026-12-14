import { setChartKind, setChartStacked } from "../../lib/tools/chartSpec";
import { CHART_KINDS, type ChartKind, type ToolBlock } from "../../lib/tools/types";
import type { BlockEditing } from "./BlockEdit";

const KIND_LABELS: Record<ChartKind, string> = { line: "Line", bar: "Bar", area: "Area", sparkline: "Sparkline" };

/** The quick settings of a Chart block while editing the page: its drawing, and whether bars and areas stack. Data is chosen in Connect. */
export function ChartEdit({ block, edit }: { block: ToolBlock; edit: BlockEditing }) {
  const chart = block.chart;
  if (!chart) return null;
  const canStack = chart.kind === "bar" || chart.kind === "area";
  return (
    <div className="chart-edit" onClick={(e) => e.stopPropagation()}>
      <label>
        <span className="muted">Chart </span>
        <select value={chart.kind} aria-label="Chart type" onChange={(e) => edit.onBlock(setChartKind(block, e.target.value as ChartKind))}>
          {CHART_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      {canStack && chart.source.y.length > 1 && (
        <label className="check small">
          <input type="checkbox" checked={chart.stacked === true} onChange={(e) => edit.onBlock(setChartStacked(block, e.target.checked))} />
          Stack the series
        </label>
      )}
    </div>
  );
}
