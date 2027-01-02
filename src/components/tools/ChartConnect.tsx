import { useState, type ReactNode } from "react";
import { fieldFor, sampleValue } from "../../lib/tools/builder";
import { blankChart, listSourceOf, pickChartPath, removeChartSeries, setChartKind, setChartStacked, setChartX, setSeriesSlot, updateChartSeries } from "../../lib/tools/chartSpec";
import { CHART_KINDS, CHART_SLOTS, FIELD_FORMATS, type ChartAxis, type ChartKind, type FieldFormat, type ToolBlock } from "../../lib/tools/types";
import { FORMAT_LABELS, formatFieldValue } from "../../lib/tools/view";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { JsonTree } from "./JsonTree";
import { CloseIcon } from "../shell/Icons";

/** The two Connect steps that are special to a Chart block: what to plot (click values in a sample item), and how each is named and formatted. */

const KIND_LABELS: Record<ChartKind, string> = { line: "Line", bar: "Bar", area: "Area", sparkline: "Sparkline (small, no axes)" };

interface Props {
  block: ToolBlock;
  setBlock: (b: ToolBlock) => void;
  /** The first item of the chart's list, whose values can be clicked. Undefined before the sample has run. */
  sample: unknown;
}

export function StepChartFields({ block, setBlock, sample, lists, sampleHelp }: Props & { lists: ReactNode; sampleHelp: ReactNode }) {
  // A chart block whose settings could not be read starts over from a blank chart.
  const chart = block.chart ?? blankChart();
  const [path, setPath] = useState("");
  const { x, y } = listSourceOf(chart);
  const picked = (p: string) => x.path === p || y.some((s) => s.path === p);
  const pick = (p: string) => setBlock(pickChartPath(block, fieldFor(p, sample)));
  const canStack = (chart.kind === "bar" || chart.kind === "area") && y.length > 1;
  return (
    <div className="cd-pane cd-fields">
      <div className="cd-fields-tree">
        <p className="cd-lead">Click the value for the x axis, then each number to plot</p>
        <p className="small muted text-muted-foreground">Values are read from each item of the list. This is the first item. Click a chosen value again to take it off.</p>
        {sample !== undefined ? <JsonTree sample={sample} label="First item" rootLabel="Item" isPicked={picked} onPick={pick} /> : sampleHelp}
      </div>
      <div className="cd-fields-picked">
        <div className="field small flex flex-col gap-1.5">
          <Label className="text-xs font-medium text-muted-foreground">Chart type</Label>
          <Select value={chart.kind} onValueChange={(v) => setBlock(setChartKind(block, v as ChartKind))}>
            <SelectTrigger aria-label="Chart type">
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
        {canStack && (
          <Label className="check small flex items-center gap-2 font-normal text-muted-foreground">
            <Checkbox checked={chart.stacked === true} onCheckedChange={(checked) => setBlock(setChartStacked(block, checked === true))} />
            Stack the series
          </Label>
        )}
        <p className="cd-lead">X axis</p>
        {x.path.trim() === "" ? (
          <p className="small muted text-muted-foreground">Nothing yet. A date, a time, a number or a name, one for each point.</p>
        ) : (
          <ul className="cd-picked">
            <li>
              <code className="mono">{x.path}</code>
              {sample !== undefined && <span className="muted small cd-picked-val">{formatFieldValue(sampleValue(sample, x.path), x.format)}</span>}
              <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" aria-label={`Remove ${x.path} from the x axis`} onClick={() => setBlock(setChartX(block, { path: "", label: "", format: "text" }))}>
                <CloseIcon />
              </Button>
            </li>
          </ul>
        )}
        <p className="cd-lead">{y.length === 0 ? "Series: nothing yet" : y.length === 1 ? "Series: 1 number" : `Series: ${y.length} numbers`}</p>
        <ul className="cd-picked">
          {y.map((s, i) => (
            <li key={s.path}>
              <code className="mono">{s.path}</code>
              {sample !== undefined && <span className="muted small cd-picked-val">{formatFieldValue(sampleValue(sample, s.path), s.format)}</span>}
              <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" aria-label={`Remove ${s.path}`} onClick={() => setBlock(removeChartSeries(block, i))}>
                <CloseIcon />
              </Button>
            </li>
          ))}
        </ul>
        <form
          className="cd-add-path"
          onSubmit={(e) => {
            e.preventDefault();
            if (path.trim()) setBlock(pickChartPath(block, fieldFor(path.trim(), sample)));
            setPath("");
          }}
        >
          <Input type="text" className="mono h-8 text-xs" placeholder="Or type a path, e.g. $.requests" value={path} onChange={(e) => setPath(e.target.value)} aria-label="Type a path" spellCheck={false} />
          <Button type="submit" variant="secondary" size="sm" className="secondary" disabled={!path.trim()}>
            Add
          </Button>
        </form>
        {lists}
      </div>
    </div>
  );
}

function FormatSelect({ value, label, onChange }: { value: FieldFormat; label: string; onChange: (f: FieldFormat) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as FieldFormat)}>
      <SelectTrigger className="w-auto min-w-[7rem]" aria-label={label}>
        <SelectValue>{FORMAT_LABELS[value]}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {FIELD_FORMATS.map((fm) => (
          <SelectItem key={fm} value={fm}>
            {FORMAT_LABELS[fm]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function AxisHint({ axis, sample }: { axis: ChartAxis; sample: unknown }) {
  return (
    <div className="cd-format-hint small muted text-muted-foreground">
      <code className="mono">{axis.path}</code>
      {sample !== undefined && <span> shows {formatFieldValue(sampleValue(sample, axis.path), axis.format)}</span>}
    </div>
  );
}

/** Label and format of the x axis and of every series, and which of the chart's colours a series takes. */
export function StepChartLabels({ block, setBlock, sample }: Props) {
  const chart = block.chart ?? blankChart();
  const { x, y } = listSourceOf(chart);
  const none = x.path.trim() === "" && y.length === 0;
  return (
    <>
      {none && <p className="muted text-muted-foreground">Nothing to plot yet. Go back to Fields and click the values to chart.</p>}
      <ul className="cd-format">
        {x.path.trim() !== "" && (
          <li className="cd-format-row">
            <div className="cd-format-main">
              <Input type="text" value={x.label} aria-label={`Label for the x axis ${x.path}`} placeholder={x.path} onChange={(e) => setBlock(setChartX(block, { ...x, label: e.target.value }))} />
              <FormatSelect value={x.format} label={`Format of the x axis ${x.path}`} onChange={(format) => setBlock(setChartX(block, { ...x, format }))} />
            </div>
            <AxisHint axis={x} sample={sample} />
            <p className="small muted text-muted-foreground">X axis. A date or number format puts points in order along the axis; text puts them one after another.</p>
          </li>
        )}
        {y.map((s, i) => (
          <li key={s.path} className="cd-format-row">
            <div className="cd-format-main">
              <Input type="text" value={s.label} aria-label={`Label for ${s.path}`} placeholder={s.path} onChange={(e) => setBlock(updateChartSeries(block, i, { label: e.target.value }))} />
              <FormatSelect value={s.format} label={`Format of ${s.path}`} onChange={(format) => setBlock(updateChartSeries(block, i, { format }))} />
              <Select
                value={String(s.slot ?? 0)}
                onValueChange={(v) => setBlock(setSeriesSlot(block, i, Number(v) || undefined))}
              >
                <SelectTrigger className="w-auto min-w-[9rem]" aria-label={`Colour of ${s.label || s.path}`}>
                  <SelectValue>{s.slot ? `Colour ${s.slot}` : "Colour by order"}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">Colour by order</SelectItem>
                  {Array.from({ length: CHART_SLOTS }, (_, k) => (
                    <SelectItem key={k} value={String(k + 1)}>
                      Colour {k + 1}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <AxisHint axis={s} sample={sample} />
          </li>
        ))}
      </ul>
    </>
  );
}
