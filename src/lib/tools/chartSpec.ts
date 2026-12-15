import { CHART_KINDS, CHART_SLOTS, FIELD_FORMATS, type ChartAxis, type ChartKind, type ChartSeries, type ChartSource, type ChartSpec, type FieldFormat, type ToolBlock } from "./types";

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
  return { kind, ...(v.stacked === true && kind !== "line" && kind !== "sparkline" ? { stacked: true as const } : {}), source };
}

/** A chart with nothing chosen yet: a line over the response's list, no x and no series. */
export function blankChart(kind: ChartKind = "line"): ChartSpec {
  return { kind, source: { kind: "list", x: { path: "", label: "", format: "text" }, y: [] } };
}

/** A chart whose call changed: the same kind, but the paths belonged to the old call's answer, so nothing is chosen yet. */
export function resetChartSource(block: ToolBlock): ToolBlock {
  const c = block.chart;
  return c ? { ...block, chart: { ...blankChart(c.kind), ...(c.stacked ? { stacked: c.stacked } : {}) } } : block;
}

/** The x and y paths of a source that point at something: a chart needs an x and at least one series to draw. */
export function chartIsReady(chart: ChartSpec | undefined): boolean {
  return !!chart && chart.source.x.path.trim() !== "" && chart.source.y.some((s) => s.path.trim() !== "");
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

export function setChartList(block: ToolBlock, listId: string | undefined): ToolBlock {
  const c = block.chart ?? blankChart();
  const { listId: _was, ...rest } = c.source;
  return withChart(block, { ...c, source: listId === undefined ? rest : { ...rest, listId } });
}

export function setChartX(block: ToolBlock, axis: ChartAxis): ToolBlock {
  const c = block.chart ?? blankChart();
  return withChart(block, { ...c, source: { ...c.source, x: axis } });
}

/** Adds a series, or removes it when its path is already one. */
export function toggleChartSeries(block: ToolBlock, series: ChartSeries): ToolBlock {
  const c = block.chart ?? blankChart();
  const has = c.source.y.some((s) => s.path === series.path);
  const y = has ? c.source.y.filter((s) => s.path !== series.path) : [...c.source.y, series];
  return withChart(block, { ...c, source: { ...c.source, y } });
}

export function updateChartSeries(block: ToolBlock, index: number, patch: Partial<ChartSeries>): ToolBlock {
  const c = block.chart;
  if (!c || !c.source.y[index]) return block;
  return withChart(block, { ...c, source: { ...c.source, y: c.source.y.map((s, i) => (i === index ? { ...s, ...patch } : s)) } });
}

/** Gives a series a colour slot, or, with no slot, lets its place in the order choose. */
export function setSeriesSlot(block: ToolBlock, index: number, slot: number | undefined): ToolBlock {
  const c = block.chart;
  const s = c?.source.y[index];
  if (!c || !s) return block;
  const { slot: _was, ...rest } = s;
  const next = slot === undefined ? rest : { ...rest, slot };
  return withChart(block, { ...c, source: { ...c.source, y: c.source.y.map((v, i) => (i === index ? next : v)) } });
}

export function removeChartSeries(block: ToolBlock, index: number): ToolBlock {
  const c = block.chart;
  if (!c || !c.source.y[index]) return block;
  return withChart(block, { ...c, source: { ...c.source, y: c.source.y.filter((_, i) => i !== index) } });
}

/**
 * A click on a value in the sample row. The first value clicked becomes the x axis, the next ones become series, and a value
 * that is already used is taken off again. `field` is what Connect worked out for the path (label and format).
 */
export function pickChartPath(block: ToolBlock, field: ChartAxis): ToolBlock {
  const c = block.chart ?? blankChart();
  if (c.source.x.path === field.path) return setChartX(block, { path: "", label: "", format: "text" });
  if (c.source.y.some((s) => s.path === field.path)) return toggleChartSeries(block, field);
  return c.source.x.path.trim() === "" ? setChartX(block, field) : toggleChartSeries(block, field);
}

/** Whether the person has started setting the chart up (so Connect stops offering ready-made views). */
export function chartStarted(block: ToolBlock): boolean {
  const c = block.chart;
  return !!c && (c.source.x.path.trim() !== "" || c.source.y.length > 0);
}
