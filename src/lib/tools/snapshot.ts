import type { RequestLookup } from "../flows/flows";
import { knownSecrets, sentCredentials, withEncodedForms } from "../redactStorage";
import { redactReport } from "../secrets";
import { prettyBody } from "../format";
import { chartEmptyMessage, chartSummary, chartView } from "./chartData";
import { chartLayout } from "./chartLayout";
import { metricChartData, metricEmptyMessage, metricSourceOf, resolveMetric } from "./chartMetric";
import { CHART_PAGE_CSS, SAVED_CHART_SIZE, SAVED_SPARKLINE_SIZE, chartMarkup } from "./chartSvg";
import { layoutPage, sectionTitle, type LayoutRow } from "./layout";
import { searchPattern } from "./patternSearch";
import { emptyMessage, responseImage, responseText, type EmptyReason, type PatternSearch } from "./responseValue";
import { type FieldTable, type RowDetail, callView, eachCapNote, eachLabel, eachStatusText, fieldRows, inputsSummary, jsonText, numberView, perItemListName, rawResponseText, requestLine, statusBadgeView, statusLabel, tableView } from "./view";
import { seriesFor } from "./metricsStore";
import type { CallResult, MetricPoint, Tool, ToolBlock, ToolCall } from "./types";

/** "Save as HTML": one self-contained page with the blocks as they look, to send to someone. Pure; every value is escaped. */

function esc(value: string | number): string {
  return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function valueHtml(text: string, empty: EmptyReason | undefined): string {
  return empty ? `<span class="muted">${esc(emptyMessage(empty))}</span>` : esc(text);
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export interface SnapshotInput {
  tool: Tool;
  results: Record<string, CallResult>;
  inputs: Record<string, string>;
  findRequest: RequestLookup;
  environmentName?: string;
  /** When the lookup was made (ISO). */
  at?: string;
  /** Secret values to mask, as for history and the other reports. */
  secrets?: readonly string[];
  /** How a Text block's pattern is searched: in a worker, stopped at a time limit. Tests give their own. */
  search?: PatternSearch;
  /** The stored readings of one value, for a Chart block of history. The real store by default; a store that cannot be read gives none. */
  history?: (toolId: string, metricKey: string) => Promise<MetricPoint[] | null>;
  metricInputsByCall?: Readonly<Record<string, Record<string, string>>>;
  metricInputFallback?: Record<string, string>;
  metricEnvironmentId?: string | null;
  metricEnvironmentName?: string;
}

/** A Chart block of stored history, drawn from the readings of the inputs the page was saved with. */
async function metricChartHtml(block: ToolBlock, input: SnapshotInput, head: string): Promise<string> {
  const found = metricSourceOf(block);
  if (!found) return "";
  const { tool } = input;
  const title = block.title || "History";
  const callId = tool.blocks.find((candidate) => candidate.id === found.source.blockId)?.callId;
  const inputs = (callId ? input.metricInputsByCall?.[callId] : undefined) ?? input.metricInputFallback ?? input.inputs;
  const resolved = resolveMetric(tool, found.source, inputs, input.metricEnvironmentId ?? null);
  const origin = input.metricEnvironmentName ? `<p class="muted">History on ${esc(input.metricEnvironmentName)}</p>` : "";
  const section = (body: string) => `<section class="block">${head || `<h3>${esc(title)}</h3>`}${origin}${body}</section>`;
  if (!resolved.ok) return section(`<p class="muted">${esc(metricEmptyMessage(resolved.reason, resolved.label, tool.inputs.length > 0))}</p>`);
  const points = await (input.history ?? seriesFor)(tool.id, resolved.key);
  if (points === null) return section('<p class="muted">History was still loading when this page was saved.</p>');
  if (points.length === 0) return section(`<p class="muted">${esc(metricEmptyMessage("no-history", resolved.label, tool.inputs.length > 0))}</p>`);
  const data = metricChartData(found.spec.kind, resolved.label, resolved.format, points);
  return section(chartMarkup(chartLayout(data, data.kind === "sparkline" ? SAVED_SPARKLINE_SIZE : SAVED_CHART_SIZE), data, chartSummary(data, title)));
}

async function blockHtml(block: ToolBlock, input: SnapshotInput): Promise<string> {
  const { tool, results, findRequest } = input;
  const call = block.callId ? tool.calls.find((c) => c.id === block.callId) : undefined;
  const result = call ? results[call.id] : undefined;
  const title = block.title || call?.name || "";
  const head = title ? `<h3>${esc(title)}</h3>` : "";
  if (block.type === "note") return `<section class="block">${head}${block.text ? `<p>${esc(block.text)}</p>` : ""}</section>`;
  if (block.type === "input") {
    const name = block.inputName ?? "";
    return `<section class="block">${head}<p class="mono">${esc(name)}: ${esc(input.inputs[name] ?? "")}</p></section>`;
  }
  if (block.type === "chart" && block.chart?.source.kind === "metric") return metricChartHtml(block, input, head);
  if (block.type === "action" || !call) return "";
  const view = callView({ result, sending: false, lookingUp: false });
  const line = requestLine(findRequest(call.requestId));
  const status = statusLabel(view);
  const tone = view.kind === "ok" || (view.kind === "each" && view.failed === 0) ? "ok" : view.kind === "http-error" || view.kind === "network-error" || view.kind === "each" ? "bad" : "muted";
  const header = `<header>${head}${line ? `<span class="req mono">${esc(line.method)} ${esc(line.path)}</span>` : ""}${status ? `<span class="status ${tone}">${esc(status)}</span>` : ""}</header>`;
  const errors = view.kind === "http-error" && view.partialData && view.graphqlErrors ? `<ul class="bad">${view.graphqlErrors.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : "";
  let body: string;
  if (!result) body = `<p class="muted">Not looked up.</p>`;
  else if (view.kind === "skipped") body = `<p class="warn">${esc(view.message)}</p>`;
  else if (view.kind === "network-error") body = `<p class="bad">${esc(view.message)}</p>`;
  else if (view.kind === "stopped") body = `<p class="muted">Stopped.</p>`;
  else if (view.kind === "each") body = eachHtml(tool, call, result);
  else if (view.kind === "http-error" && !view.partialData) body = `<pre>${esc(rawResponseText(result) || "(empty)")}</pre>`;
  else {
    switch (block.type) {
      case "fields":
        body = `<dl>${fieldRows(block, call, result).map((r) => `<div><dt>${esc(r.label)}</dt><dd>${r.table ? fieldTableHtml(r.table) : valueHtml(r.value, r.empty)}</dd></div>`).join("")}</dl>`;
        break;
      case "number": {
        const n = numberView(block, call, result);
        body = `<p class="number">${valueHtml(n.value, n.empty)}${n.unit ? ` <span class="muted">${esc(n.unit)}</span>` : ""}</p>`;
        break;
      }
      case "status": {
        const s = statusBadgeView(block, call, result);
        body = `<p><span class="badge ${s.colour}">${valueHtml(s.text, s.empty)}</span></p>`;
        break;
      }
      case "json":
        body = `<pre>${esc(jsonText(block, call, result) || "(nothing at that path)")}</pre>`;
        break;
      case "text": {
        const t = await responseText(result, block.pattern ?? "", input.search ?? searchPattern);
        body = t.ok ? `<pre>${esc(String(t.value))}</pre>` : `<p>${valueHtml("", t.reason)}</p>`;
        break;
      }
      case "image": {
        const img = responseImage(result);
        body = img.ok ? `<img src="${esc(String(img.value))}" alt="${esc(block.title || call.name)}">` : `<p>${valueHtml("", img.reason)}</p>`;
        break;
      }
      case "chart": {
        const c = chartView(block, call, result);
        body = c.ok ? chartMarkup(chartLayout(c.data, c.data.kind === "sparkline" ? SAVED_SPARKLINE_SIZE : SAVED_CHART_SIZE), c.data, chartSummary(c.data, title)) : `<p class="muted">${esc(chartEmptyMessage(c.reason))}</p>`;
        break;
      }
      case "table": {
        const t = tableView(block, call, result, undefined, results);
        body = t.rows.length
          ? `<table><thead><tr>${t.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${t.rows.map((r, i) => `<tr${t.pickedIndex === i ? ' class="picked"' : ""}>${r.map((c, ci) => `<td>${ci === 0 && t.details?.[i] ? detailsHtml(t.details[i], c) : esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
          : `<p class="muted">${esc(t.empty ? emptyMessage(t.empty) : "No rows.")}</p>`;
        if (t.notes?.length) body += t.notes.map((n) => `<p class="muted">${esc(n)}</p>`).join("");
        // The answers behind a per-item column, one entry per item, closed.
        for (const id of new Set(block.fields.map((f) => f.callId).filter((x): x is string => x !== undefined))) {
          const per = tool.calls.find((c) => c.id === id);
          const answer = results[id];
          if (per && answer?.each) body += `<details><summary>${esc(per.name)}: one request per ${esc(perItemListName(tool, per).toLowerCase())}</summary>${eachHtml(tool, per, answer)}</details>`;
        }
        break;
      }
      default:
        body = "";
    }
  }
  return `<section class="block">${header}${errors}${body}</section>`;
}

/** A list in a Fields block as a table. The saved page keeps every row, not only the first few shown on screen. */
function fieldTableHtml(t: FieldTable): string {
  return `<table><thead><tr>${t.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

/** A call that ran once per item: one entry per item, each with its own answer (closed, so the page stays short). */
function eachHtml(tool: Tool, call: ToolCall, result: CallResult): string {
  const items = (result.each ?? [])
    .map((e) => {
      const head = `<b>${esc(eachLabel(e))}</b> <span class="muted">${esc(eachStatusText(e))}</span>`;
      const text = e.response ? prettyBody(e.response.body).text : (e.error ?? "");
      return `<li>${text ? `<details><summary>${head}</summary><pre>${esc(text)}</pre></details>` : head}</li>`;
    })
    .join("");
  const note = eachCapNote(perItemListName(tool, call), result);
  return `<ul class="each">${items}</ul>${note ? `<p class="muted">${esc(note)}</p>` : ""}`;
}

/** The blocks of a row side by side on the 12-column grid, grouped by section when the tool has any. */
async function rowsHtml(rows: readonly LayoutRow[], input: SnapshotInput): Promise<string> {
  const html = await Promise.all(
    rows.map(async (row) => {
      const cells = await Promise.all(
        row.cells.map(async (cell) => {
          const inner = await blockHtml(cell.block, input);
          return inner ? `<div class="cell" style="--span:${cell.span}">${inner}</div>` : "";
        }),
      );
      const joined = cells.join("");
      return joined ? `<div class="row">${joined}</div>` : "";
    }),
  );
  return html.filter(Boolean).join("\n");
}

async function boardHtml(input: SnapshotInput): Promise<string> {
  const groups = layoutPage(input.tool, { includeEmpty: false });
  let secIdx = 0;
  const parts = await Promise.all(
    groups.map(async (group) => {
      const idx = group.section ? secIdx++ : 0;
      const body = await rowsHtml(group.rows, input);
      if (!body) return "";
      if (!group.section) return body;
      return `<section class="group"><h2>${esc(sectionTitle(group.section, idx))}</h2>\n${body}</section>`;
    }),
  );
  return parts.filter(Boolean).join("\n");
}

const STYLE = `:root { --bg:#fff; --soft:#f6f7f9; --border:#e1e4e8; --text:#1f2328; --muted:#6b7280; --ok:#16a34a; --bad:#dc2626; --accent:#ff6c37; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --bg:#0d1117; --soft:#161b22; --border:#30363d; --text:#e6edf3; --muted:#7d8590; --ok:#3fb950; --bad:#f85149; --accent:#d29922; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px; background: var(--bg); color: var(--text); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 1100px; margin: 0 auto; }
h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 20px 0 8px; padding-bottom: 4px; border-bottom: 1px solid var(--border); } h3 { font-size: 14px; margin: 0; }
.muted { color: var(--muted); } .ok { color: var(--ok); } .bad { color: var(--bad); } .warn { color: var(--accent); }
.mono, pre, td, .req { font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
.row { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 12px; margin-top: 12px; }
.cell { grid-column: span var(--span, 12); min-width: 0; }
@media (max-width: 719px) { .row { grid-template-columns: minmax(0, 1fr); } .cell { grid-column: 1 / -1; } }
.block { border: 1px solid var(--border); border-radius: 6px; padding: 10px 12px; min-width: 0; }
.block header { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; margin-bottom: 6px; }
.req { color: var(--muted); flex: 1; } .status { font-weight: 600; } .status.muted { color: var(--muted); }
dl { margin: 0; } dl div { display: flex; gap: 12px; padding: 3px 0; border-bottom: 1px solid var(--border); } dt { width: 40%; color: var(--muted); } dd { margin: 0; word-break: break-word; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: left; padding: 3px 8px; border-bottom: 1px solid var(--border); } th { color: var(--muted); font-weight: 600; } tr.picked td { background: var(--soft); font-weight: 600; }
pre { background: var(--soft); padding: 10px; border-radius: 4px; white-space: pre-wrap; word-break: break-word; max-height: 480px; overflow: auto; margin: 0; }
img { max-width: 100%; height: auto; }
ul.each { list-style: none; margin: 0; padding: 0; } ul.each li { padding: 3px 0; border-bottom: 1px solid var(--border); } summary { cursor: pointer; }
.number { font-size: 24px; font-weight: 700; margin: 0; }
.badge { padding: 2px 8px; border-radius: 10px; font-weight: 600; background: var(--soft); } .badge.green { color: var(--ok); } .badge.red { color: var(--bad); } .badge.amber { color: var(--accent); } .badge.blue { color: #2563eb; }
@media print { .block { break-inside: avoid; } }
${CHART_PAGE_CSS}`;

/** The page. Secrets are masked in everything shown (values, errors and response text) with the rules history and reports use. */
export async function toToolSnapshot(input: SnapshotInput): Promise<string> {
  // As saved history does: every secret of this session, and every credential these answers were asked with.
  const secrets = withEncodedForms([...(input.secrets ?? []), ...knownSecrets(), ...sentCredentials(Object.values(input.results))]);
  const safe = redactReport(input, secrets) as SnapshotInput;
  // redactReport copies plain data; the functions are kept as given.
  const data: SnapshotInput = { ...safe, findRequest: input.findRequest, search: input.search, metricInputsByCall: input.metricInputsByCall, metricInputFallback: input.inputs, metricEnvironmentId: input.metricEnvironmentId };
  const summary = inputsSummary(data.inputs);
  const title = `${data.tool.name || "Tool"}${summary ? ` · ${summary}` : ""}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
${STYLE}
</style>
</head>
<body>
<main>
<h1>${esc(data.tool.name || "(unnamed)")}</h1>
<p class="muted">REST Runner lookup${data.at ? ` · ${esc(formatTime(data.at))}` : ""}${data.environmentName ? ` · ${esc(data.environmentName)}` : ""}${summary ? ` · ${esc(summary)}` : ""}</p>
${data.tool.description ? `<p>${esc(data.tool.description)}</p>` : ""}
${await boardHtml(data)}
</main>
</body>
</html>
`;
}

/** A safe file name like "Subscriber 360 100234.html". */
export function snapshotFileName(tool: Pick<Tool, "name">, inputs: Record<string, string>): string {
  const clean = (s: string) => s.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  const first = Object.values(inputs).find((v) => v !== "") ?? "";
  return `${[clean(tool.name) || "tool", clean(first).slice(0, 40)].filter(Boolean).join(" ")}.html`;
}

/** The first cell of an expandable row: a closed <details> holding the item's other fields and inner lists. */
function detailsHtml(d: RowDetail, first: string): string {
  if (d.pairs.length === 0 && d.tables.length === 0) return esc(first);
  const pairs = d.pairs.length ? `<dl>${d.pairs.map((p) => `<div><dt>${esc(p.label)}</dt><dd>${esc(p.value)}</dd></div>`).join("")}</dl>` : "";
  const tables = d.tables
    .map((t) => `<p><b>${esc(t.name)}</b></p><table><thead><tr>${t.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>${t.more ? `<p class="muted">and ${t.more} more</p>` : ""}`)
    .join("");
  return `<details><summary>${esc(first)}</summary>${pairs}${tables}</details>`;
}
