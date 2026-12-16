import { inputScope, metricKey } from "./metrics";
import { isMetaPath } from "./responseValue";
import { blockTakesTrack, fieldCanTrack } from "./trackable";
import type { ChartData } from "./chartData";
import type { BlockField, ChartKind, ChartSpec, FieldFormat, MetricChartSource, MetricPoint, Tool, ToolBlock } from "./types";
import { formatFieldValue } from "./view";

/**
 * A Chart block of stored history: it plots the readings Keep history stored for one value of the tool, by the time each was taken.
 * It needs no call. The value is named by the block that shows it and the key of its field (the same metricKey the history is stored
 * under, without a typed input); which of the stored series to read (this lookup's inputs) is decided when the page draws it.
 */

/** The value a metric chart may plot: a tracked number of a Number or Fields block that is one value (not one of a list's items or a table's rows). */
export interface MetricChoice {
  blockId: string;
  fieldKey: string;
  /** What the picker and the chart call it: the block's title, else the field's label. */
  label: string;
  format: FieldFormat;
}

/** The key naming a field without an input scope (see metricKey). */
export function chartFieldKey(blockId: string, field: Pick<BlockField, "path" | "list">): string {
  return metricKey(blockId, field);
}

/** Whether a field is read as one value, so that its history has no item or row in its key. */
function isSingleValue(tool: Tool, block: ToolBlock, f: BlockField): boolean {
  if (isMetaPath(f.path)) return true;
  if (f.list) return f.list.item?.kind === "count";
  const call = tool.calls.find((c) => c.id === block.callId);
  return !!call && !call.pickRow;
}

const SOURCE_TYPES: ToolBlock["type"][] = ["number", "fields"];

function nameOf(block: ToolBlock, f: BlockField): string {
  return (block.type === "number" ? block.title : "") || f.label || f.path;
}

/** Every value of the tool a metric chart can plot, in page order. Only fields with Keep history on. */
export function metricChoices(tool: Tool): MetricChoice[] {
  return tool.blocks.flatMap((b) => {
    if (!SOURCE_TYPES.includes(b.type) || !blockTakesTrack(b.type)) return [];
    // A Number block tracks its first field only.
    const fields = b.type === "number" ? b.fields.slice(0, 1) : b.fields;
    return fields.flatMap((f) =>
      f.track === true && fieldCanTrack(b.type, f) && isSingleValue(tool, b, f)
        ? [{ blockId: b.id, fieldKey: chartFieldKey(b.id, f), label: b.type === "fields" && b.title ? `${b.title} · ${nameOf(b, f)}` : nameOf(b, f), format: f.format }]
        : [],
    );
  });
}

export type MetricResolved =
  | { ok: true; key: string; label: string; format: FieldFormat; callId: string | undefined }
  | { ok: false; reason: "removed" | "untracked"; label: string };

/**
 * The stored series a metric chart reads. `inputs` are the values the history is scoped to: those the displayed lookup ran with, else what is typed now.
 * `removed`: the block or the field is gone. `untracked`: it is still there but no longer keeps a history.
 */
export function resolveMetric(tool: Tool, source: MetricChartSource, inputs: Readonly<Record<string, string>>): MetricResolved {
  const block = tool.blocks.find((b) => b.id === source.blockId);
  const fields = block && SOURCE_TYPES.includes(block.type) ? (block.type === "number" ? block.fields.slice(0, 1) : block.fields) : [];
  const field = block ? fields.find((f) => chartFieldKey(block.id, f) === source.fieldKey) : undefined;
  if (!block || !field) return { ok: false, reason: "removed", label: "" };
  const label = nameOf(block, field);
  if (field.track !== true || !fieldCanTrack(block.type, field) || !isSingleValue(tool, block, field)) return { ok: false, reason: "untracked", label };
  return { ok: true, key: metricKey(block.id, field, undefined, inputScope(tool, inputs)), label, format: field.format === "text" ? "number" : field.format, callId: block.callId };
}

/** The points of a metric chart: the time of each stored reading, and its value. */
export function metricChartData(kind: ChartKind, label: string, format: FieldFormat, points: readonly MetricPoint[]): ChartData {
  const ordered = [...points].sort((a, b) => a.at - b.at);
  return {
    kind,
    stacked: false,
    xKind: "time",
    xLabel: "Time",
    xFormat: "date",
    series: [{ label, slot: 1, format }],
    points: ordered.map((p) => ({ x: p.at, y: [p.value] })),
    skipped: 0,
    xText: (i) => formatFieldValue(ordered[i].at, "date"),
  };
}

export type MetricEmpty = "removed" | "untracked" | "no-history";

/** What the chart says when it has nothing to draw. */
export function metricEmptyMessage(reason: MetricEmpty, label: string, hasInputs: boolean): string {
  switch (reason) {
    case "removed":
      return "The value this chart plotted is no longer in the tool. Choose another in Build mode.";
    case "untracked":
      return `${label} no longer keeps a history. Turn on Keep history for it, or choose another value.`;
    case "no-history":
      return `No history of ${label} yet${hasInputs ? " for these inputs" : ""}. A reading is stored each time the lookup runs.`;
  }
}

/** The chart of stored history a block holds, if it holds one. */
export function metricSourceOf(block: ToolBlock): { spec: ChartSpec; source: MetricChartSource } | null {
  const spec = block.chart;
  return spec && spec.source.kind === "metric" ? { spec, source: spec.source } : null;
}

/** The block with its chart reading `choice`. It needs no call, so the call of a chart that had one is let go (choosing a call in Connect starts a list chart again). */
export function setChartMetric(block: ToolBlock, choice: Pick<MetricChoice, "blockId" | "fieldKey">): ToolBlock {
  const { callId: _call, ...rest } = block;
  return { ...rest, chart: { kind: block.chart?.kind ?? "line", source: { kind: "metric", blockId: choice.blockId, fieldKey: choice.fieldKey } } };
}
