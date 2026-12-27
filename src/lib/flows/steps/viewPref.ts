import { isPlainObject, load, save } from "../../storage";

export type FlowViewMode = "steps" | "map";

export const FLOW_VIEWS_KEY = "rest-runner.flow-views";

function loadMap(): Record<string, FlowViewMode> {
  const raw = load<unknown>(FLOW_VIEWS_KEY, {});
  if (!isPlainObject(raw)) return {};
  const out: Record<string, FlowViewMode> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === "steps" || v === "map") out[k] = v;
  }
  return out;
}

export function getSavedFlowView(flowId: string): FlowViewMode | null {
  return loadMap()[flowId] ?? null;
}

export function setSavedFlowView(flowId: string, mode: FlowViewMode): void {
  const next = loadMap();
  if (next[flowId] === mode) return;
  next[flowId] = mode;
  save(FLOW_VIEWS_KEY, next);
}

/**
 * Picks which view a flow shows.
 * - Viewing a past run snapshot defaults to Map (until switched in this session).
 * - An explicit choice in this session wins.
 * - A crossing/non-editable flow opens on Map.
 * - An editable flow opens on its remembered view, defaulting to Steps.
 */
export function resolveFlowView(
  flowId: string,
  sessionView: FlowViewMode | null,
  editable: boolean,
  viewingRun: boolean,
  savedView: FlowViewMode | null = getSavedFlowView(flowId),
): FlowViewMode {
  if (sessionView !== null) return sessionView;
  if (viewingRun) return "map";
  if (!editable) return "map";
  return savedView ?? "steps";
}
