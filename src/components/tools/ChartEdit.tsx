import { blankChart, setChartKind, setChartStacked } from "../../lib/tools/chartSpec";
import { metricChoices, setChartMetric } from "../../lib/tools/chartMetric";
import { CHART_KINDS, type ChartKind, type Tool, type ToolBlock } from "../../lib/tools/types";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BlockEditing } from "./BlockEdit";

const KIND_LABELS: Record<ChartKind, string> = { line: "Line", bar: "Bar", area: "Area", sparkline: "Sparkline" };

const FROM_REQUEST = "__from_request__";
/** A choice is "block id, a tab, field key": neither holds a tab. */
const choiceValue = (c: { blockId: string; fieldKey: string }) => `${c.blockId}\t${c.fieldKey}`;

export function ChartEdit({ block, tool, edit }: { block: ToolBlock; tool: Tool; edit: BlockEditing }) {
  const chart = block.chart ?? blankChart();
  const metric = chart.source.kind === "metric" ? chart.source : null;
  const canStack = (chart.kind === "bar" || chart.kind === "area") && chart.source.kind === "list" && chart.source.y.length > 1;
  const choices = metricChoices(tool);
  const current = metric ? choiceValue(metric) : FROM_REQUEST;
  // A value that was removed or stopped keeping history is still what the chart is set to, so it stays in the list until another is chosen.
  const known = !metric || choices.some((c) => choiceValue(c) === current);
  return (
    <div className="chart-edit flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
      <div className="inline-flex items-center gap-1.5 text-xs">
        <Label className="muted font-normal text-muted-foreground">Chart</Label>
        <Select value={chart.kind} onValueChange={(v) => edit.onBlock(setChartKind(block, v as ChartKind))}>
          <SelectTrigger size="sm" className="w-auto min-w-[6.5rem]" aria-label="Chart type">
            <SelectValue>{KIND_LABELS[chart.kind]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {CHART_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {KIND_LABELS[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="inline-flex items-center gap-1.5 text-xs">
        <Label className="muted font-normal text-muted-foreground">Plot</Label>
        <Select
          value={current}
          onValueChange={(v) => {
            const choice = choices.find((c) => choiceValue(c) === v);
            if (choice) edit.onBlock(setChartMetric(block, choice));
            else if (v === FROM_REQUEST) edit.onBlock({ ...block, chart: blankChart(chart.kind) });
          }}
        >
          <SelectTrigger size="sm" className="w-auto min-w-[12rem]" aria-label="What the chart plots">
            <SelectValue>
              {metric
                ? known
                  ? `History of ${choices.find((c) => choiceValue(c) === current)?.label ?? ""}`
                  : "A value that is no longer tracked"
                : "A request's list (set up under More)"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={FROM_REQUEST}>A request's list (set up under More)</SelectItem>
            {!known && <SelectItem value={current}>A value that is no longer tracked</SelectItem>}
            {choices.map((c) => (
              <SelectItem key={choiceValue(c)} value={choiceValue(c)}>
                History of {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {metric && choices.length === 0 && <p className="small muted text-muted-foreground">No value keeps a history yet. Turn on Keep history for a number in a Number or Fields block.</p>}
      {canStack && (
        <Label className="check small inline-flex items-center gap-1.5 font-normal text-muted-foreground">
          <Checkbox checked={chart.stacked === true} onCheckedChange={(checked) => edit.onBlock(setChartStacked(block, checked === true))} />
          Stack the series
        </Label>
      )}
    </div>
  );
}
