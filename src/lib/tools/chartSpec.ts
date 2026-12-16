import { CHART_KINDS, CHART_SLOTS, FIELD_FORMATS, type ChartAxis, type ChartKind, type ChartSeries, type ChartSource, type ChartSpec, type FieldFormat, type ListChartSource, type ToolBlock } from "./types";

/** What a Chart block keeps (`ToolBlock.chart`): cleaning what is loaded, and the small edits Build mode makes to it. */

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function cleanAxis(v: unknown): ChartAxis | null {
  if (!isObject(v) || typeof v.path !== "string") return null;
  const format = FIELD_FORMATS.includes(v.format as never) ? (v.format as FieldFormat) : "text";
  return { path: v.path, label: typeof v.label === "string" ? v.label : "", format };
}

function cleanSeries(v: unknown): ChartSeries | null {
  const axis = cleanAxis(v);
  if (!axis) return null;
  const slot = (v as Record<string, unknown>).slot;
  return Number.isInteger(slot) && (slot as number) >= 1 && (slot as number) <= CHART_SLOTS ? { ...axis, slot: slot as number } : axis;
}

function cleanSource(v: unknown): ChartSource | null {
  if (isObject(v) && v.kind === "metric") {
    return typeof v.blockId === "string" && v.blockId !== "" && typeof v.fieldKey === "string" && v.fieldKey !== "" ? { kind: "metric", blockId: v.blockId, fieldKey: v.fieldKey } : null;
  }
  if (!isObject(v) || v.kind !== "list") return null;
  const x = cleanAxis(v.x);
  if (!x) return null;
  const y = (Array.isArray(v.y) ? v.y : []).map(cleanSeries).filter((s): s is ChartSeries => s !== null);
  return { kind: "list", ...(typeof v.listId === "string" && v.listId !== "" ? { listId: v.listId } : {}), x, y };
}

/** A chart as loaded from storage or a file, or undefined when it cannot be read (an unknown source reads as no chart). */
export function cleanChart(v: unknown): ChartSpec | undefined {
  if (!isObject(v)) return undefined;
  const source = cleanSource(v.source);
  if (!source) return undefined;
  const kind: ChartKind = CHART_KINDS.includes(v.kind as never) ? (v.kind as ChartKind) : "line";
  return { kind, ...(v.stacked === true && source.kind === "list" && kind !== "line" && kind !== "sparkline" ? { stacked: true as const } : {}), source };
}

/** A chart with nothing chosen yet: a line over the response's list, no x and no series. */
export function blankChart(kind: ChartKind = "line"): ChartSpec {
  return { kind, source: { kind: "list", x: { path: "", label: "", format: "text" }, y: [] } };
}

/** The list source of a chart: what its source is when it is a list, else nothing chosen yet (the list edits below start from a blank chart). */
export function listSourceOf(chart: ChartSpec | undefined): ListChartSource {
  return chart?.source.kind === "list" ? chart.source : blankChart().source as ListChartSource;
}

/** The paths a list chart reads from each item (x first), none for a chart of stored history. */
export function chartAxes(chart: ChartSpec | undefined): ChartAxis[] {
  return chart?.source.kind === "list" ? [chart.source.x, ...chart.source.y] : [];
}

/** The list a chart reads, when it reads one of a call's lists. */
export function chartListId(chart: ChartSpec | undefined): string | undefined {
  return chart?.source.kind === "list" ? chart.source.listId : undefined;
}

/** A chart whose call changed: the same kind, but the paths belonged to the old call's answer, so nothing is chosen yet. */
export function resetChartSource(block: ToolBlock): ToolBlock {
  const c = block.chart;
  return c ? { ...block, chart: { ...blankChart(c.kind), ...(c.stacked ? { stacked: c.stacked } : {}) } } : block;
}

/** The x and y paths of a source that point at something: a chart needs an x and at least one series to draw. */
export function chartIsReady(chart: ChartSpec | undefined): boolean {
  const s = chart?.source;
  return !!s && s.kind === "list" && s.x.path.trim() !== "" && s.y.some((v) => v.path.trim() !== "");
}

/** The colour slot a series gets: the one it chose, else its place (a seventh series starts the colours over). */
export function seriesSlot(s: ChartSeries, index: number): number {
  return s.slot ?? (index % CHART_SLOTS) + 1;
}

// ---- edits (each returns the same block when nothing changes) ----

function withChart(block: ToolBlock, chart: ChartSpec): ToolBlock {
  return { ...block, chart };
}

/** Changes the drawing. Stacking only applies to bars and areas, so it is dropped for the other kinds. */
export function setChartKind(block: ToolBlock, kind: ChartKind): ToolBlock {
  const c = block.chart ?? blankChart(kind);
  if (c.kind === kind && block.chart) return block;
  const { stacked, ...rest } = c;
  return withChart(block, { ...rest, kind, ...(stacked && kind !== "line" && kind !== "sparkline" ? { stacked } : {}) });
}

export function setChartStacked(block: ToolBlock, stacked: boolean): ToolBlock {
  const c = block.chart;
  const canStack = !!c && c.kind !== "line" && c.kind !== "sparkline";
  if (!c || (c.stacked === true) === (stacked && canStack)) return block;
  const { stacked: _was, ...rest } = c;
  return withChart(block, stacked && canStack ? { ...rest, stacked: true } : rest);
}

/** The chart with its list source changed. A chart of stored history becomes a list chart again, with nothing chosen. */
function withListSource(block: ToolBlock, change: (source: ListChartSource) => ListChartSource): ToolBlock {
  const c = block.chart ?? blankChart();
  return withChart(block, { ...c, source: change(listSourceOf(c)) });
}

export function setChartList(block: ToolBlock, listId: string | undefined): ToolBlock {
  return withListSource(block, ({ listId: _was, ...rest }) => (listId === undefined ? rest : { ...rest, listId }));
}

export function setChartX(block: ToolBlock, axis: ChartAxis): ToolBlock {
  return withListSource(block, (source) => ({ ...source, x: axis }));
}

/** Adds a series, or removes it when its path is already one. */
export function toggleChartSeries(block: ToolBlock, series: ChartSeries): ToolBlock {
  return withListSource(block, (source) => ({ ...source, y: source.y.some((s) => s.path === series.path) ? source.y.filter((s) => s.path !== series.path) : [...source.y, series] }));
}

export function updateChartSeries(block: ToolBlock, index: number, patch: Partial<ChartSeries>): ToolBlock {
  if (!listSourceOf(block.chart).y[index]) return block;
  return withListSource(block, (source) => ({ ...source, y: source.y.map((s, i) => (i === index ? { ...s, ...patch } : s)) }));
}

/** Gives a series a colour slot, or, with no slot, lets its place in the order choose. */
export function setSeriesSlot(block: ToolBlock, index: number, slot: number | undefined): ToolBlock {
  if (!listSourceOf(block.chart).y[index]) return block;
  return withListSource(block, (source) => ({
    ...source,
    y: source.y.map((v, i) => {
      if (i !== index) return v;
      const { slot: _was, ...rest } = v;
      return slot === undefined ? rest : { ...rest, slot };
    }),
  }));
}

export function removeChartSeries(block: ToolBlock, index: number): ToolBlock {
  if (!listSourceOf(block.chart).y[index]) return block;
  return withListSource(block, (source) => ({ ...source, y: source.y.filter((_, i) => i !== index) }));
}

/**
 * A click on a value in the sample row. The first value clicked becomes the x axis, the next ones become series, and a value
 * that is already used is taken off again. `field` is what Connect worked out for the path (label and format).
 */
export function pickChartPath(block: ToolBlock, field: ChartAxis): ToolBlock {
  const { x, y } = listSourceOf(block.chart);
  if (x.path === field.path) return setChartX(block, { path: "", label: "", format: "text" });
  if (y.some((s) => s.path === field.path)) return toggleChartSeries(block, field);
  return x.path.trim() === "" ? setChartX(block, field) : toggleChartSeries(block, field);
}

/** Whether the person has started setting the chart up (so Connect stops offering ready-made views). */
export function chartStarted(block: ToolBlock): boolean {
  const c = block.chart;
  return !!c && (c.source.kind === "metric" || c.source.x.path.trim() !== "" || c.source.y.length > 0);
}
