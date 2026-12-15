import type { ChartData } from "./chartData";
import { niceTicks, stepDecimals, timeTicks } from "./chartScale";
import { formatFieldValue } from "./view";
import type { FieldFormat } from "./types";

/**
 * The geometry of a chart: scales, ticks and marks as plain numbers and path strings. A pure function of the data and a size,
 * so it is tested without a screen. The component and "Save as HTML" only draw what this returns.
 */

export interface ChartSize {
  width: number;
  height: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface LayoutTick {
  /** Pixel position along the axis. */
  pos: number;
  label: string;
}

export type Shape =
  /** A stroked path. `series` indexes ChartData.series; `slot` is its colour slot. */
  | { kind: "line"; series: number; slot: number; d: string }
  /** A filled path down to the baseline (or the series below, when stacked). */
  | { kind: "area"; series: number; slot: number; d: string }
  | { kind: "bar"; series: number; slot: number; x: number; y: number; width: number; height: number }
  /** A point on its own: a line of one point, a run of one between gaps, or the last point of a sparkline. */
  | { kind: "dot"; series: number; slot: number; cx: number; cy: number };

export interface ChartLayout {
  size: ChartSize;
  plot: Rect;
  xTicks: LayoutTick[];
  yTicks: LayoutTick[];
  /** Pixel y of the value 0 when it is inside the plot (the baseline of bars and areas). */
  zeroY: number | null;
  shapes: Shape[];
  /** Pixel x of every point, in the order of ChartData.points. Ascending. Used to find the point under the pointer. */
  xs: number[];
  /** The values at the bottom and top of the plot. */
  domain: { min: number; max: number };
  /** How many points are drawn out of how many there are. A larger set is drawn as the highest and lowest value in each pixel column. */
  drawn: { shown: number; total: number };
  /** Whether axes and ticks are drawn (a sparkline has none). */
  axes: boolean;
}

const CHAR_WIDTH = 6.4;
const MIN_TICK_GAP = 56;

function emptyLayout(size: ChartSize, plot: Rect): ChartLayout {
  return { size, plot, xTicks: [], yTicks: [], zeroY: null, shapes: [], xs: [], domain: { min: 0, max: 1 }, drawn: { shown: 0, total: 0 }, axes: false };
}

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toFixed(2))));
const path = (pts: readonly (readonly [number, number])[]) => pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${fmt(x)} ${fmt(y)}`).join("");

// ---- the y axis ----

function stackedExtent(data: ChartData): { min: number; max: number } | null {
  let min = 0;
  let max = 0;
  let any = false;
  for (const p of data.points) {
    let pos = 0;
    let neg = 0;
    for (const v of p.y) {
      if (v === null) continue;
      any = true;
      v >= 0 ? (pos += v) : (neg += v);
    }
    if (pos > max) max = pos;
    if (neg < min) min = neg;
  }
  // Nothing but gaps is nothing to draw, not a chart of zeros.
  return any ? { min, max } : null;
}

function valueExtent(data: ChartData, includeZero: boolean): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (const p of data.points) {
    for (const v of p.y) {
      if (v === null) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (min === Infinity) return null;
  return includeZero ? { min: Math.min(min, 0), max: Math.max(max, 0) } : { min, max };
}

/** The values a y axis covers. Bars and areas always include 0; a line fits the data; equal values get room either side. */
function yExtent(data: ChartData): { min: number; max: number } | null {
  const fillsToZero = data.kind === "bar" || data.kind === "area";
  const stacks = data.stacked && fillsToZero && data.series.length > 1;
  const e = stacks ? stackedExtent(data) : valueExtent(data, fillsToZero);
  if (!e) return null;
  if (e.min === e.max) {
    if (e.min === 0) return { min: 0, max: 1 };
    const room = fillsToZero ? 0 : Math.abs(e.min) * 0.1 || 1;
    return fillsToZero ? { min: Math.min(0, e.min), max: Math.max(0, e.max) } : { min: e.min - room, max: e.max + room };
  }
  return e;
}

const compactText = (v: number) => v.toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 1 });

/**
 * The text of every y tick, in the first series' format. One rule for the whole axis, so the labels stay in order: percent reads
 * every tick as a share (0 to 1) or every tick as a percent, by the largest tick, never a mix. Plain numbers keep only the
 * decimals the step needs, and from 10,000 up are shortened (12K) unless that would make two ticks read the same.
 */
export function yAxisLabels(values: readonly number[], format: FieldFormat, decimals: number): string[] {
  const top = Math.max(0, ...values.map(Math.abs));
  if (format === "percent") return values.map((v) => `${(top <= 1 ? Number((v * 100).toFixed(6)) : v).toLocaleString(undefined, { maximumFractionDigits: 6 })}%`);
  if (format !== "text" && format !== "number" && format !== "money") return values.map((v) => formatFieldValue(v, format));
  if (top >= 1e4) {
    const short = values.map(compactText);
    if (new Set(short).size === short.length) return short;
  }
  return values.map((v) => v.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: Math.max(decimals, 0) }));
}

// ---- picking what to draw ----

/**
 * Which points of one series to draw when there are more than the plot has pixel columns: in each column the first, lowest,
 * highest and last, in x order, so no spike is lost and the line keeps its shape. -1 marks a gap (an item with no value).
 */
export function pickIndices(values: readonly (number | null)[], xs: readonly number[], left: number, columns: number): number[] {
  const out: number[] = [];
  const gap = () => {
    if (out.length > 0 && out[out.length - 1] !== -1) out.push(-1);
  };
  const n = values.length;
  let i = 0;
  while (i < n) {
    if (values[i] === null) {
      gap();
      i++;
      continue;
    }
    const col = Math.min(columns - 1, Math.max(0, Math.floor(xs[i] - left)));
    let first = i;
    let lo = i;
    let hi = i;
    let last = i;
    let j = i + 1;
    for (; j < n; j++) {
      const v = values[j];
      if (v === null) break;
      if (Math.min(columns - 1, Math.max(0, Math.floor(xs[j] - left))) !== col) break;
      if (v < (values[lo] as number)) lo = j;
      if (v > (values[hi] as number)) hi = j;
      last = j;
    }
    out.push(...new Set([first, lo, hi, last].sort((a, b) => a - b)));
    i = j;
  }
  if (out[out.length - 1] === -1) out.pop();
  return out;
}

/** Splits picked indices at the gaps into runs of points. */
function runs(indices: readonly number[]): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  for (const i of indices) {
    if (i === -1) {
      if (cur.length) out.push(cur);
      cur = [];
    } else cur.push(i);
  }
  if (cur.length) out.push(cur);
  return out;
}

// ---- the layout ----

export interface LayoutOptions {
  /** Pixel columns a point can fall in before the set is thinned. Default: one per pixel of plot width. */
  columns?: number;
}

function bandCenter(left: number, plotW: number, bands: number, band: number): number {
  return left + ((band + 0.5) * plotW) / bands;
}

/** Computes everything needed to draw `data` in `size`. Never throws: no points, or no numbers, give an empty plot. */
export function chartLayout(data: ChartData, size: ChartSize, options: LayoutOptions = {}): ChartLayout {
  const width = Math.max(0, size.width);
  const height = Math.max(0, size.height);
  const spark = data.kind === "sparkline";
  const frame: Rect = spark ? { left: 2, top: 2, right: Math.max(2, width - 2), bottom: Math.max(2, height - 2) } : { left: 0, top: 8, right: width - 12, bottom: height - 24 };
  const n = data.points.length;
  const extent = n === 0 || data.series.length === 0 ? null : yExtent(data);
  if (!extent) return emptyLayout({ width, height }, { ...frame, left: Math.max(frame.left, 0), right: Math.max(frame.left, frame.right), bottom: Math.max(frame.top, frame.bottom) });

  // The y axis first: its labels decide how much room the left edge needs.
  let domain = extent;
  let yTickValues: number[] = [];
  let yDecimals = 0;
  if (spark) {
    const room = (extent.max - extent.min) * 0.08;
    domain = { min: extent.min - room, max: extent.max + room };
  } else {
    const maxYTicks = Math.max(2, Math.floor((height - 32) / 36) + 1);
    const t = niceTicks(extent.min, extent.max, maxYTicks);
    yTickValues = t.values;
    yDecimals = stepDecimals(t.step);
    domain = { min: t.values[0], max: t.values[t.values.length - 1] };
  }
  const format = data.series[0].format;
  const yLabels = yAxisLabels(yTickValues, format, yDecimals);
  if (!spark) frame.left = 10 + Math.min(96, Math.max(0, ...yLabels.map((l) => l.length)) * CHAR_WIDTH);
  const plot: Rect = { left: frame.left, top: frame.top, right: Math.max(frame.left + 1, frame.right), bottom: Math.max(frame.top + 1, frame.bottom) };
  const plotW = plot.right - plot.left;
  const plotH = plot.bottom - plot.top;
  const span = domain.max - domain.min || 1;
  const yPx = (v: number) => plot.top + ((domain.max - v) / span) * plotH;
  const zeroY = domain.min <= 0 && domain.max >= 0 ? yPx(0) : null;
  const base = zeroY ?? (domain.min > 0 ? plot.bottom : plot.top);

  // The x positions. Bars, and values that are categories, sit one after another; numbers and dates sit by their value.
  const band = data.kind === "bar" || data.xKind === "category";
  const columns = Math.max(1, Math.floor(options.columns ?? plotW));
  const maxBands = Math.max(1, Math.floor(plotW / (data.kind === "bar" ? 3 : 1)));
  const bands = band ? (data.kind === "bar" ? Math.min(n, maxBands) : n) : 0;
  const bandOf = (i: number) => (bands === n ? i : Math.min(bands - 1, Math.floor((i * bands) / n)));
  let xs: number[];
  let xTicks: LayoutTick[] = [];
  const maxXTicks = Math.max(1, Math.floor(plotW / MIN_TICK_GAP));
  if (band) {
    xs = data.points.map((_, i) => bandCenter(plot.left, plotW, bands, bandOf(i)));
    if (!spark) {
      const every = Math.max(1, Math.ceil(bands / maxXTicks));
      const seen = new Set<number>();
      data.points.forEach((_, i) => {
        const b = bandOf(i);
        if (b % every === 0 && !seen.has(b)) {
          seen.add(b);
          xTicks.push({ pos: xs[i], label: data.xText(i) });
        }
      });
    }
  } else {
    const lo = data.points[0].x;
    const hi = data.points[n - 1].x;
    const xPx = (x: number) => (hi === lo ? (plot.left + plot.right) / 2 : plot.left + ((x - lo) / (hi - lo)) * plotW);
    xs = data.points.map((p) => xPx(p.x));
    if (!spark) {
      const ticks = data.xKind === "time" ? timeTicks(lo, hi, maxXTicks) : niceTicks(lo, hi, maxXTicks).values.filter((v) => v >= lo && v <= hi).map((value) => ({ value, label: linearLabel(value, hi - lo) }));
      xTicks = ticks.map((t) => ({ pos: xPx(t.value), label: t.label }));
    }
  }

  const shapes: Shape[] = [];
  let shown = n;
  const S = data.series.length;
  const stacks = data.stacked && S > 1 && (data.kind === "bar" || data.kind === "area");

  if (data.kind === "bar") {
    const bandW = plotW / bands;
    const barsW = bandW * 0.8;
    // Per band, the point each series draws: the one with the largest value (so a thinned set keeps its peaks).
    const reps: number[][] = Array.from({ length: bands }, () => new Array<number>(S).fill(-1));
    const totals = data.points.map((p) => p.y.reduce<number>((a, v) => a + Math.abs(v ?? 0), 0));
    data.points.forEach((p, i) => {
      const b = bandOf(i);
      for (let s = 0; s < S; s++) {
        const v = p.y[s];
        if (v === null) continue;
        const cur = reps[b][s];
        const better = cur === -1 || (stacks ? totals[i] > totals[cur] : Math.abs(v) > Math.abs(data.points[cur].y[s] as number));
        if (better) reps[b][s] = i;
      }
    });
    // Stacked bars take one point for the whole band, so every part comes from the same item.
    if (stacks) for (const r of reps) { const pick = r.reduce((best, i) => (i !== -1 && (best === -1 || totals[i] > totals[best]) ? i : best), -1); r.fill(pick); }
    for (let b = 0; b < bands; b++) {
      const cx = bandCenter(plot.left, plotW, bands, b);
      let pos = 0;
      let neg = 0;
      for (let s = 0; s < S; s++) {
        const i = reps[b][s];
        const v = i === -1 ? null : data.points[i].y[s];
        if (v === null || v === 0) continue;
        let y0: number;
        let y1: number;
        let x: number;
        let w: number;
        if (stacks) {
          y0 = v >= 0 ? pos : neg;
          y1 = y0 + v;
          if (v >= 0) pos = y1;
          else neg = y1;
          w = barsW;
          x = cx - barsW / 2;
        } else {
          y0 = 0;
          y1 = v;
          w = barsW / S;
          x = cx - barsW / 2 + s * w;
        }
        const top = yPx(Math.max(y0, y1));
        const bottom = yPx(Math.min(y0, y1));
        const gap = w > 4 ? 1 : 0;
        shapes.push({ kind: "bar", series: s, slot: data.series[s].slot, x: Number((x + gap / 2).toFixed(2)), y: Number(top.toFixed(2)), width: Number(Math.max(1, w - gap).toFixed(2)), height: Number(Math.max(0, bottom - top).toFixed(2)) });
      }
    }
    shown = bands;
  } else {
    const thin = n > columns * 2;
    // Stacked areas share the points they draw, so the layers line up: they follow the total.
    const totals = stacks ? data.points.map((p) => (p.y.every((v) => v === null) ? null : p.y.reduce<number>((a, v) => a + (v ?? 0), 0))) : null;
    const shared = totals && thin ? pickIndices(totals, xs, plot.left, columns) : null;
    const every = data.points.map((_, i) => i);
    const lower = new Array<number>(n).fill(0);
    shown = 0;
    for (let s = 0; s < S; s++) {
      const slot = data.series[s].slot;
      const values = data.points.map((p) => p.y[s]);
      const picked = shared ?? (stacks ? every : thin ? pickIndices(values, xs, plot.left, columns) : values.flatMap((v, i) => (v === null ? [-1] : [i])));
      // A stacked layer runs from the total below it to the total including it; a missing value adds nothing.
      const under = stacks ? lower.slice() : null;
      const top = stacks ? data.points.map((p, i) => (lower[i] += p.y[s] ?? 0)) : null;
      const at = (i: number) => (top ? top[i] : (values[i] as number));
      shown = Math.max(shown, picked.filter((i) => i !== -1).length);
      for (const run of runs(picked)) {
        const pts = run.map((i) => [xs[i], yPx(at(i))] as const);
        if (run.length === 1) {
          shapes.push({ kind: "dot", series: s, slot, cx: Number(fmt(pts[0][0])), cy: Number(fmt(pts[0][1])) });
          continue;
        }
        if (data.kind === "area") {
          const floor = run.slice().reverse().map((i) => [xs[i], under ? yPx(under[i]) : base] as const);
          shapes.push({ kind: "area", series: s, slot, d: `${path([...pts, ...floor])}Z` });
        }
        shapes.push({ kind: "line", series: s, slot, d: path(pts) });
      }
      if (spark && n > 1) {
        let last = n - 1;
        while (last >= 0 && values[last] === null) last--;
        if (last >= 0) shapes.push({ kind: "dot", series: s, slot, cx: Number(fmt(xs[last])), cy: Number(fmt(yPx(values[last] as number))) });
      }
    }
  }

  return {
    size: { width, height },
    plot,
    xTicks,
    yTicks: yTickValues.map((v, i) => ({ pos: yPx(v), label: yLabels[i] })),
    zeroY,
    shapes,
    xs,
    domain,
    drawn: { shown, total: n },
    axes: !spark,
  };
}

/** A number x tick's label: whole numbers as they are, others with the decimals the span needs. */
function linearLabel(v: number, span: number): string {
  return v.toLocaleString(undefined, { maximumFractionDigits: Math.max(0, stepDecimals(niceTicks(0, span, 6).step)) });
}

// ---- finding a point ----

/** The point whose x is nearest to `px`: the one under the pointer. -1 when there are no points. */
export function nearestIndex(xs: readonly number[], px: number): number {
  if (xs.length === 0) return -1;
  let lo = 0;
  let hi = xs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < px) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && Math.abs(xs[lo - 1] - px) <= Math.abs(xs[lo] - px) ? lo - 1 : lo;
}

/** Where the keyboard moves the focused point: arrows by one, Home and End to the ends, Page keys by ten. Null for other keys. */
export function stepIndex(current: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  const last = count - 1;
  const clamp = (i: number) => Math.max(0, Math.min(last, i));
  switch (key) {
    case "ArrowLeft":
    case "ArrowUp":
      return clamp(current - 1);
    case "ArrowRight":
    case "ArrowDown":
      return clamp(current + 1);
    case "PageUp":
      return clamp(current - 10);
    case "PageDown":
      return clamp(current + 10);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}

/**
 * What a key does to the focused point: the point it moves to, or none for Escape (which puts the tooltip away, and is left
 * alone when there is nothing to put away). Null for a key the chart does not use.
 */
export function keyActive(current: number | null, key: string, count: number): { active: number | null } | null {
  if (key === "Escape") return current === null ? null : { active: null };
  const next = stepIndex(current ?? -1, key, count);
  if (next === null) return null;
  // The first step back from no point lands on the first one, not before it.
  return { active: current === null && (key === "ArrowLeft" || key === "ArrowUp") ? 0 : next };
}

export interface Marker {
  series: number;
  slot: number;
  cx: number;
  cy: number;
}

/** The dots to draw on point `index`, one per series that has a value there. Stacked series sit at the top of their layer. */
export function markersAt(layout: ChartLayout, data: ChartData, index: number): Marker[] {
  const p = data.points[index];
  if (!p || layout.xs[index] === undefined) return [];
  const { plot, domain } = layout;
  const span = domain.max - domain.min || 1;
  const yPx = (v: number) => plot.top + ((domain.max - v) / span) * (plot.bottom - plot.top);
  const stacks = data.stacked && data.series.length > 1 && (data.kind === "bar" || data.kind === "area");
  let pos = 0;
  let neg = 0;
  const out: Marker[] = [];
  p.y.forEach((v, s) => {
    if (v === null) return;
    let at = v;
    if (stacks) {
      if (v >= 0) at = pos += v;
      else at = neg += v;
    }
    out.push({ series: s, slot: data.series[s].slot, cx: layout.xs[index], cy: yPx(at) });
  });
  return out;
}

export interface TooltipContent {
  x: string;
  rows: { series: number; slot: number; label: string; value: string }[];
}

/** What the tooltip says for a point: its x and every series' value in that series' format. */
export function tooltipAt(data: ChartData, index: number): TooltipContent | null {
  const p = data.points[index];
  if (!p) return null;
  return { x: data.xText(index), rows: data.series.map((s, i) => ({ series: i, slot: s.slot, label: s.label, value: formatFieldValue(p.y[i], s.format === "text" ? "number" : s.format) })) };
}

/** The same point as one line of text, for a screen reader: "Dec 3: Latency 120 ms, Errors 4". */
export function pointText(data: ChartData, index: number): string {
  const t = tooltipAt(data, index);
  return t ? `${t.x}: ${t.rows.map((r) => `${r.label} ${r.value}`).join(", ")}` : "";
}
