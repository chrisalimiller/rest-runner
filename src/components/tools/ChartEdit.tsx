import { blankChart, setChartKind, setChartStacked } from "../../lib/tools/chartSpec";
import { metricChoices, setChartMetric } from "../../lib/tools/chartMetric";
import { CHART_KINDS, type ChartKind, type Tool, type ToolBlock } from "../../lib/tools/types";
import type { BlockEditing } from "./BlockEdit";

const KIND_LABELS: Record<ChartKind, string> = { line: "Line", bar: "Bar", area: "Area", sparkline: "Sparkline" };

const FROM_REQUEST = "";
/** A choice is "block id, a tab, field key": neither holds a tab. */
const choiceValue = (c: { blockId: string; fieldKey: string }) => `${c.blockId}\t${c.fieldKey}`;

/**
 * The quick settings of a Chart block while editing the page: its drawing, whether bars and areas stack, and what it plots. A request's
 * list is chosen in Connect; here the chart can instead plot the stored history of a value that keeps one.
 */
export function ChartEdit({ block, tool, edit }: { block: ToolBlock; tool: Tool; edit: BlockEditing }) {
  const chart = block.chart;
  if (!chart) return null;
  const metric = chart.source.kind === "metric" ? chart.source : null;
  const canStack = (chart.kind === "bar" || chart.kind === "area") && chart.source.kind === "list" && chart.source.y.length > 1;
  const choices = metricChoices(tool);
  const current = metric ? choiceValue(metric) : FROM_REQUEST;
  // A value that was removed or stopped keeping history is still what the chart is set to, so it stays in the list until another is chosen.
  const known = !metric || choices.some((c) => choiceValue(c) === current);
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
      <label>
        <span className="muted">Plot </span>
        <select
          value={current}
          aria-label="What the chart plots"
          onChange={(e) => {
            const choice = choices.find((c) => choiceValue(c) === e.target.value);
            if (choice) edit.onBlock(setChartMetric(block, choice));
            // Back to a request's list: nothing is chosen yet; Connect picks the request and the values.
            else if (e.target.value === FROM_REQUEST) edit.onBlock({ ...block, chart: blankChart(chart.kind) });
          }}
        >
          <option value={FROM_REQUEST}>A request's list (use Connect)</option>
          {!known && <option value={current}>A value that is no longer tracked</option>}
          {choices.map((c) => (
            <option key={choiceValue(c)} value={choiceValue(c)}>
              History of {c.label}
            </option>
          ))}
        </select>
      </label>
      {metric && choices.length === 0 && <p className="small muted">No value keeps a history yet. Turn on Keep history for a number in a Number or Fields block.</p>}
      {canStack && (
        <label className="check small">
          <input type="checkbox" checked={chart.stacked === true} onChange={(e) => edit.onBlock(setChartStacked(block, e.target.checked))} />
          Stack the series
        </label>
      )}
    </div>
  );
}
