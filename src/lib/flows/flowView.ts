import { createItemState } from "../itemState";
import { libraryStore, updateList } from "../library/libraryStore";
import { createUndoStack, pushUndo, redo, undo, type UndoStack } from "../undoStack";
import type { SendOutcome } from "../types";
import type { FlowViewMode } from "./steps/viewPref";
import type { StepPlace } from "./steps/editSteps";
import type { StepInputEntry } from "./steps/singleStep";
import type { Flow, FlowNode, FlowRun } from "./types";

/** In-progress text typed in Steps view so switching tabs never loses keystrokes. */
export interface StepsInlineDraft {
  /** Which node and field is currently open for inline editing, plus its unvalidated draft fields. */
  editor: {
    /** Counts the times Run asked for what a new form still lacks. */
    asked?: number;
    nodeId: string;
    field: string;
    itemId?: string;
    fields: Record<string, string>;
    error?: string | null;
    /** The flow and its history as the editor opened, so Escape can put them back. Changed in place. */
    opened?: {
      flow: Flow;
      stack: UndoStack<Flow> | null;
      /** The flow as this editor last left it. */
      last: Flow;
      changed: boolean;
      /** Something else changed the flow as well, so only this editor's part can be put back. */
      mixed: boolean;
      /** Left with Escape: a file that is still being read is not used. */
      left?: boolean;
    };
  } | null;
  /** Active composer text by serialized place key (e.g. "bottom", "after:n1", "side:n1:failed"). */
  composerText: Record<string, string>;
  /** Currently open inline insert/side composer, if any. */
  openComposer: { key: string; place: StepPlace; label: string; afterNodeId: string | null } | null;
  /** Pending structured prompt inside a composer (for set-var, loop, run-case, or wrap-loop). */
  prompt: {
    key: string;
    type: "set-var" | "loop" | "run-case" | "wrap-loop";
    place?: StepPlace;
    nodeId?: string;
    fields: Record<string, string>;
    error?: string | null;
  } | null;
}

export const EMPTY_STEPS_DRAFT: StepsInlineDraft = {
  editor: null,
  composerText: {},
  openComposer: null,
  prompt: null,
};

export interface SingleStepResult {
  sentAt: string;
  outcome: SendOutcome;
  envName: string;
  /** The values that send used. */
  inputs: StepInputEntry[];
}

export interface FlowView {
  selectedId: string | null;
  /** Changes when the canvas must drop its own selection. */
  deselectNonce: number;
  /** The step the canvas moves to next. */
  focusNodeId: string | null;
  /** A saved run shown on the canvas: its flow as it was, read-only. */
  viewed: FlowRun | null;
  /** The saved run whose report is shown instead of the flow. */
  reportId: string | null;
  notice: string | null;
  /** Undo and redo of edits: snapshots of the whole flow. */
  stack: UndoStack<Flow> | null;
  /** Session view choice ("steps" or "map"), or null to follow editable/remembered default. */
  view: FlowViewMode | null;
  /** In Steps view, whether the right panel shows full NodeSettings instead of step run details. */
  settingsOpen: boolean;
  /** Draft inputs in Steps view, kept across tab switches. */
  stepsDraft: StepsInlineDraft;
  /** Latest "Send just this step" result per nodeId in this session. */
  singleResults: Record<string, SingleStepResult>;
  /** Why "Send just this step" did not send, per nodeId. */
  singleErrors: Record<string, string>;
}

/** What the editor of each flow remembers while the app is open. */
export const flowViews = createItemState<FlowView>({
  selectedId: null,
  deselectNonce: 0,
  focusNodeId: null,
  viewed: null,
  reportId: null,
  notice: null,
  stack: null,
  view: null,
  settingsOpen: false,
  stepsDraft: EMPTY_STEPS_DRAFT,
  singleResults: {},
  singleErrors: {},
});

/**
 * Persists keystroke-level draft text for Steps without notifying subscribers,
 * so typing in one field never re-renders the entire flow list, while switching tabs keeps every character.
 */
export function setComposerTextSilent(flowId: string, key: string, value: string): void {
  const current = flowViews.get(flowId);
  if (current.stepsDraft === EMPTY_STEPS_DRAFT) {
    flowViews.set(flowId, { stepsDraft: { ...EMPTY_STEPS_DRAFT, composerText: { [key]: value } } });
    return;
  }
  // A new object: a draft that was only copied still shares this one with every other flow.
  current.stepsDraft.composerText = { ...current.stepsDraft.composerText, [key]: value };
}

export function setInlineEditorFieldsSilent(flowId: string, fields: Record<string, string>, error?: string | null): void {
  const editor = flowViews.get(flowId).stepsDraft.editor;
  if (!editor) return;
  editor.fields = fields;
  if (error !== undefined) editor.error = error;
}

export function setPromptFieldsSilent(flowId: string, fields: Record<string, string>, error?: string | null): void {
  const prompt = flowViews.get(flowId).stepsDraft.prompt;
  if (!prompt) return;
  prompt.fields = fields;
  if (error !== undefined) prompt.error = error;
}

export const findFlow = (id: string) => libraryStore.get().flows.find((f) => f.id === id);

export const closeStep = (id: string) => flowViews.set(id, (v) => ({ selectedId: null, deselectNonce: v.deselectNonce + 1 }));

/** Shows the flow itself, on one step when given. */
export const showFlow = (id: string, nodeId?: string) => flowViews.set(id, { viewed: null, reportId: null, selectedId: nodeId ?? null, ...(nodeId ? { focusNodeId: nodeId } : {}) });

/** An edit made by the person: saved, and recorded so it can be undone. `group` merges a burst of typing into one step. */
export function editFlow(next: Flow, group?: string, options?: { onlyIfStored?: boolean }): boolean {
  const before = findFlow(next.id) ?? next;
  const { stored } = libraryStore.update((now) => ({ ...now, flows: now.flows.map((f) => (f.id === next.id ? next : f)) }), options);
  if (stored || !options?.onlyIfStored) {
    flowViews.set(next.id, ({ stack }) => ({ stack: pushUndo(stack ?? createUndoStack(before), next, { group }) }));
  }
  return stored;
}

/** Takes back the edits of an editor that was left with Escape: no Undo step stays for them. */
export function revertTo(flow: Flow, stack: UndoStack<Flow> | null): void {
  updateList("flows", (list) => list.map((f) => (f.id === flow.id ? flow : f)));
  flowViews.set(flow.id, { stack: stack && { ...stack, lastGroup: null } });
}

/** Closes what is open in Steps at a step that is gone, so no half-typed form waits for it. */
export function forgetStepForms(flowId: string, nodeId: string): void {
  const draft = flowViews.get(flowId).stepsDraft;
  const editor = draft.editor?.nodeId === nodeId ? null : draft.editor;
  const prompt = draft.prompt?.nodeId === nodeId || (draft.prompt?.place && "nodeId" in draft.prompt.place && draft.prompt.place.nodeId === nodeId) ? null : draft.prompt;
  const openComposer = draft.openComposer && "nodeId" in draft.openComposer.place && draft.openComposer.place.nodeId === nodeId ? null : draft.openComposer;
  if (editor !== draft.editor || prompt !== draft.prompt || openComposer !== draft.openComposer) flowViews.set(flowId, { stepsDraft: { ...draft, editor, prompt, openComposer } });
  if (flowViews.get(flowId).selectedId === nodeId) closeStep(flowId);
}

/** For what arrives later, such as a file that was read: changes one step of the flow as it is by then. Nothing when it is gone. */
export function editStep(flowId: string, nodeId: string, change: (node: FlowNode) => FlowNode): void {
  const flow = findFlow(flowId);
  if (!flow?.nodes.some((n) => n.id === nodeId)) return;
  editFlow({ ...flow, nodes: flow.nodes.map((n) => (n.id === nodeId ? change(n) : n)) }, `node:${nodeId}`);
}

export function stepHistory(id: string, direction: "undo" | "redo"): void {
  const { stack, selectedId } = flowViews.get(id);
  const next = stack && (direction === "undo" ? undo(stack) : redo(stack));
  if (!next || next === stack) return;
  flowViews.set(id, { stack: next });
  updateList("flows", (list) => list.map((f) => (f.id === id ? next.present : f)));
  if (selectedId && !next.present.nodes.some((n) => n.id === selectedId)) closeStep(id);
}
