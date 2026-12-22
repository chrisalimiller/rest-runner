import { NODE_TYPE_LABELS } from "./flows";
import type { FlowNodeType, FlowStepStatus } from "./types";

export type CanvasStatus = FlowStepStatus | "running";

export const CANVAS_STATUS_LABELS: Record<CanvasStatus, string> = {
  running: "Running",
  passed: "Passed",
  failed: "Failed",
  done: "Done",
  cancelled: "Stopped",
};

export function flowNodeAccessibleName(type: FlowNodeType, title: string, result?: { status: CanvasStatus; statusCode?: number | null }): string {
  const kind = NODE_TYPE_LABELS[type];
  const name = title === kind ? kind : `${kind}, ${title}`;
  if (type === "note") return name;
  if (!result) return `${name}, No run result`;
  const status = CANVAS_STATUS_LABELS[result.status];
  const response = result.statusCode === null ? ", No response" : result.statusCode === undefined ? "" : `, HTTP ${result.statusCode}`;
  return `${name}, ${status}${response}`;
}
