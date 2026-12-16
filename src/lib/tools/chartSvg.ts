import type { ChartData } from "./chartData";
import { tooltipAt, type ChartLayout } from "./chartLayout";
import { paletteVars } from "./chartPalette";

/**
 * What a chart looks like as drawing elements: gridlines, the marks, the tick labels. The screen turns the elements into
 * React; "Save as HTML" turns them into text. Hover, focus and the tooltip are only on the screen, so they are not here.
 */

export interface SceneEl {
  tag: "line" | "path" | "rect" | "circle" | "text";
  /** Attributes by name, as SVG writes them. */
  attrs: Record<string, string | number>;
  /** The text inside a text element. */
  text?: string;
}

const CHAR_WIDTH = 6.4;
const round = (n: number) => Number(n.toFixed(2));

function labelAnchor(pos: number, text: string, width: number): "start" | "middle" | "end" {
  const half = (text.length * CHAR_WIDTH) / 2;
  if (pos - half < 0) return "start";
  return pos + half > width ? "end" : "middle";
}

/** Everything a chart draws, back to front: gridlines, areas, bars, lines, dots, then the labels. */
export function chartScene(layout: ChartLayout): SceneEl[] {
  const { plot, size } = layout;
  const out: SceneEl[] = [];
  if (layout.axes) {
    for (const t of layout.yTicks) out.push({ tag: "line", attrs: { class: "chart-grid", x1: round(plot.left), x2: round(plot.right), y1: round(t.pos), y2: round(t.pos) } });
    if (layout.zeroY !== null) out.push({ tag: "line", attrs: { class: "chart-zero", x1: round(plot.left), x2: round(plot.right), y1: round(layout.zeroY), y2: round(layout.zeroY) } });
  }
  for (const kind of ["area", "bar", "line", "dot"] as const) {
    for (const s of layout.shapes) {
      if (s.kind !== kind) continue;
      const cls = `chart-${kind} chart-s${s.slot}`;
      if (s.kind === "area" || s.kind === "line") out.push({ tag: "path", attrs: { class: cls, d: s.d } });
      else if (s.kind === "bar") out.push({ tag: "rect", attrs: { class: cls, x: s.x, y: s.y, width: s.width, height: s.height } });
      else out.push({ tag: "circle", attrs: { class: cls, cx: s.cx, cy: s.cy, r: 3 } });
    }
  }
  if (layout.axes) {
    for (const t of layout.yTicks) out.push({ tag: "text", attrs: { class: "chart-tick", x: round(plot.left - 6), y: round(t.pos + 3.5), "text-anchor": "end" }, text: t.label });
    for (const t of layout.xTicks) out.push({ tag: "text", attrs: { class: "chart-tick", x: round(t.pos), y: round(plot.bottom + 16), "text-anchor": labelAnchor(t.pos, t.label, size.width) }, text: t.label });
  }
  return out;
}

const esc = (v: string | number) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function sceneMarkup(scene: readonly SceneEl[]): string {
  return scene
    .map((el) => {
      const attrs = Object.entries(el.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join("");
      return el.tag === "text" ? `<text${attrs}>${esc(el.text ?? "")}</text>` : `<${el.tag}${attrs}/>`;
    })
    .join("");
}

/** The styling both the app and a saved page give the scene's classes. Colours come from the --chart-N properties. */
export const CHART_MARK_CSS = `.chart-grid { stroke: var(--border); stroke-width: 1; }
.chart-zero { stroke: var(--muted); stroke-width: 1; }
.chart-line { fill: none; stroke: var(--c); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.chart-area { fill: var(--c); fill-opacity: 0.18; stroke: none; }
.chart-bar { fill: var(--c); }
.chart-dot { fill: var(--c); }
.chart-tick { fill: var(--muted); font-size: 11px; font-family: system-ui, sans-serif; }
${[1, 2, 3, 4, 5, 6].map((n) => `.chart-s${n} { --c: var(--chart-${n}); }`).join(" ")}`;

/** The colour properties of a saved page, light by default and dark when the system asks for it, like its other colours. */
export const CHART_PAGE_CSS = `:root { ${paletteVars("light")} }
@media (prefers-color-scheme: dark) { :root { ${paletteVars("dark")} } }
${CHART_MARK_CSS}
.chart-legend { list-style: none; display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 6px 0 0; padding: 0; font-size: 12px; }
.chart-swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 5px; background: var(--c); }
.chart-figure svg { width: 100%; height: auto; display: block; }
.chart-figure-sparkline svg { max-width: 240px; }
.chart-data { margin-top: 6px; font-size: 12px; } .chart-data table { border-collapse: collapse; } .chart-data th, .chart-data td { text-align: left; padding: 2px 10px 2px 0; border-bottom: 1px solid var(--border); font-variant-numeric: tabular-nums; }`;

/** The size a saved page draws a chart at; the page scales the drawing to its width. A sparkline is small on a page too. */
export const SAVED_CHART_SIZE = { width: 640, height: 260 };
export const SAVED_SPARKLINE_SIZE = { width: 220, height: 40 };

/** The most rows a saved chart lists; a longer set says how many more there are, so the page stays small. */
export const SAVED_TABLE_ROWS = 500;

/** The points as a closed table under the drawing, so exact numbers can be read on a page that cannot hover. */
function tableMarkup(data: ChartData): string {
  const n = data.points.length;
  if (n === 0 || data.series.length === 0) return "";
  const shown = Math.min(n, SAVED_TABLE_ROWS);
  const rows: string[] = [];
  for (let i = 0; i < shown; i++) {
    const t = tooltipAt(data, i)!;
    rows.push(`<tr><td>${esc(t.x)}</td>${t.rows.map((r) => `<td>${esc(r.value)}</td>`).join("")}</tr>`);
  }
  const head = `<tr><th>${esc(data.xLabel)}</th>${data.series.map((s) => `<th>${esc(s.label)}</th>`).join("")}</tr>`;
  const more = n > shown ? `<p class="muted">The first ${shown} of ${n.toLocaleString()} points.</p>` : "";
  return `<details class="chart-data"><summary>Data table (${n.toLocaleString()} ${n === 1 ? "point" : "points"})</summary><table><thead>${head}</thead><tbody>${rows.join("")}</tbody></table>${more}</details>`;
}

/** A static chart for a saved page: the drawing, a legend when there is more than one series, the text summary and the data. */
export function chartMarkup(layout: ChartLayout, data: ChartData, summary: string): string {
  const { width, height } = layout.size;
  const spark = data.kind === "sparkline";
  const legend =
    data.series.length > 1 && !spark
      ? `<ul class="chart-legend">${data.series.map((s) => `<li class="chart-s${s.slot}"><span class="chart-swatch"></span>${esc(s.label)}</li>`).join("")}</ul>`
      : "";
  const note = layout.drawn.shown < layout.drawn.total ? `<p class="muted">Drawn from ${layout.drawn.total.toLocaleString()} points.</p>` : "";
  return `<figure class="chart-figure${spark ? " chart-figure-sparkline" : ""}" style="margin:0"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(summary)}">${sceneMarkup(chartScene(layout))}</svg>${legend}${note}<p class="muted">${esc(summary)}</p>${tableMarkup(data)}</figure>`;
}
