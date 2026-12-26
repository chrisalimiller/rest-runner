import { Handle, NodeResizer, Position, useStore, type Node, type NodeProps } from "@xyflow/react";
import { createContext, useContext, useState } from "react";
import { NODE_TYPE_LABELS } from "../../lib/flows/flows";
import { CANVAS_STATUS_LABELS, type CanvasStatus } from "../../lib/flows/nodeAccessibility";
import { COMPACT_ZOOM } from "../../lib/flows/view";
import { NODE_OUTPUTS, type FlowNode, type FlowOutput, type NoteNode } from "../../lib/flows/types";
import { Mark, RetryIcon } from "../shell/Icons";

export interface StepData extends Record<string, unknown> {
  node: FlowNode;
  label: string;
  detail: string;
  /** From the live run or the run being viewed. */
  status?: CanvasStatus;
  /** How many times this node ran in that run, when more than once. */
  runs?: number;
  /** Run request steps: the status of the last response, or null when none came back. */
  statusCode?: number | null;
  problem?: "error" | "warning";
  problemText?: string;
  /** Outputs that can take another wire: these get a "+". */
  addable?: FlowOutput[];
  /** An empty flow (only Start): its "+" is highlighted to say where to begin. */
  hintAdd?: boolean;
}

export type StepRFNode = Node<StepData, "step">;
export type NoteRFNode = Node<StepData, "note">;

/** Lets nodes on the canvas change the flow without rebuilding every node's data. */
export const CanvasActions = createContext<{
  onNoteText: (id: string, text: string) => void;
  onNoteResize: (id: string, width: number, height: number) => void;
  readOnly: boolean;
  /** Open the step picker for an output; `anchor` is where the "+" is on screen. */
  onAdd: (nodeId: string, output: FlowOutput, anchor: { x: number; y: number }) => void;
}>({ onNoteText: () => {}, onNoteResize: () => {}, readOnly: false, onAdd: () => {} });

const OUTPUT_LABELS: Record<FlowOutput, string> = {
  next: "",
  passed: "passed",
  failed: "failed",
  true: "true",
  false: "false",
  branches: "branches",
  row: "each row",
  done: "done",
};

function StatusMark({ status }: { status: CanvasStatus }) {
  if (status === "running") return <span className="flow-node-status running" aria-label={CANVAS_STATUS_LABELS[status]} />;
  const mark = status === "passed" || status === "done" ? "✓" : status === "failed" ? "✕" : "■";
  return (
    <span className={`flow-node-status ${status}`} aria-label={CANVAS_STATUS_LABELS[status]} title={CANVAS_STATUS_LABELS[status]}>
      <Mark glyph={mark} size={10} />
    </span>
  );
}

/** Every runnable node: a card with an input on the left and its outputs on the right. */
export function StepNodeView({ data, selected }: NodeProps<StepRFNode>) {
  const { node, label, detail, status, runs, statusCode, problem, problemText, addable, hintAdd } = data;
  const actions = useContext(CanvasActions);
  const outputs = NODE_OUTPUTS[node.type];
  const checkCount = node.type === "run-request" ? (node.assertions ?? []).filter((a) => a.enabled).length : 0;
  const retry = "retry" in node && node.retry.times > 0 ? node.retry.times : 0;
  // Zoomed far out, a card keeps only its colour and name, drawn big enough to read. 0 means normal size.
  const compactZoom = useStore((s) => (s.transform[2] < COMPACT_ZOOM ? Math.max(0.2, Math.round(s.transform[2] * 20) / 20) : 0));
  if (compactZoom > 0) {
    return (
      <div className={`flow-node compact type-${node.type} ${selected ? "selected" : ""} ${status ? `st-${status}` : ""} ${problem ? `has-${problem}` : ""}`}>
        {node.type !== "start" && node.type !== "schedule" && <Handle type="target" position={Position.Left} id="in" className="flow-handle in" />}
        <div className="flow-node-compact-label" style={{ fontSize: Math.min(26, Math.round(13 / compactZoom)) }} title={label}>
          {status && <StatusMark status={status} />}
          <span>{label}</span>
        </div>
        <div className="flow-node-outputs">
          {outputs.map((o) => (
            <div key={o} className={`flow-node-output out-${o}`}>
              <Handle type="source" position={Position.Right} id={o} className={`flow-handle out-${o}`} />
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className={`flow-node type-${node.type} ${selected ? "selected" : ""} ${status ? `st-${status}` : ""} ${problem ? `has-${problem}` : ""}`}>
      {node.type !== "start" && node.type !== "schedule" && <Handle type="target" position={Position.Left} id="in" className="flow-handle in" />}
      <div className="flow-node-head">
        <span className="flow-node-kind">{NODE_TYPE_LABELS[node.type]}</span>
        {retry > 0 && (
          <span className="flow-node-badge" title={`Retries up to ${retry} time${retry === 1 ? "" : "s"}`}>
            <RetryIcon size={10} label="↻" /> {retry}
          </span>
        )}
        {node.type === "schedule" && !node.enabled && (
          <span className="flow-node-badge" title="This schedule is turned off">
            off
          </span>
        )}
        {runs !== undefined && runs > 1 && (
          <span className="flow-node-badge" title={`Ran ${runs} times in this run (a loop, a retry or a repeated branch)`}>
            {runs} runs
          </span>
        )}
        {node.type === "run-request" && checkCount > 0 && (
          <span className="flow-node-badge" title={`${checkCount} check${checkCount === 1 ? "" : "s"} on the response`}>
            {checkCount} check{checkCount === 1 ? "" : "s"}
          </span>
        )}
        {node.type === "run-request" && statusCode !== undefined && (
          <span className={`flow-node-badge code-${statusCode === null ? "none" : statusCode >= 400 ? "bad" : "ok"}`} title={statusCode === null ? "No response came back" : `Last response: ${statusCode}`}>
            {statusCode === null ? "ERR" : statusCode}
          </span>
        )}
        {problem && (
          <span className={`flow-node-problem ${problem}`} title={problemText}>
            !
          </span>
        )}
        {status && <StatusMark status={status} />}
      </div>
      <div className="flow-node-label" title={label}>
        {label}
      </div>
      {detail && (
        <div className="flow-node-detail mono" title={detail}>
          {detail}
        </div>
      )}
      <div className="flow-node-outputs">
        {outputs.map((o) => (
          <div key={o} className={`flow-node-output out-${o}`}>
            {OUTPUT_LABELS[o] && <span>{OUTPUT_LABELS[o]}</span>}
            {!actions.readOnly && addable?.includes(o) && (
              <button
                className={`flow-add nodrag nopan ${hintAdd ? "hint" : ""}`}
                aria-label={`Add a step after ${label}${OUTPUT_LABELS[o] ? `, on ${OUTPUT_LABELS[o]}` : ""}`}
                title={hintAdd ? "Add a Run step after Start" : "Add a step"}
                onClick={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  actions.onAdd(node.id, o, { x: r.right, y: r.top });
                }}
              >
                +
              </button>
            )}
            <Handle type="source" position={Position.Right} id={o} className={`flow-handle out-${o}`} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A sticky note: free text, resizable, never run. */
export function NoteNodeView({ data, selected }: NodeProps<NoteRFNode>) {
  const node = data.node as NoteNode;
  const actions = useContext(CanvasActions);
  // React Flow hands the new text back a render late, which would send the caret to the end.
  const [draft, setDraft] = useState({ from: node.text, text: node.text });
  if (draft.from !== node.text) setDraft({ from: node.text, text: node.text });
  return (
    <div className={`flow-note ${selected ? "selected" : ""}`}>
      <NodeResizer
        isVisible={selected && !actions.readOnly}
        minWidth={120}
        minHeight={60}
        lineClassName="flow-note-resize-line"
        handleClassName="flow-note-resize-handle"
        onResizeEnd={(_e, p) => actions.onNoteResize(node.id, Math.round(p.width), Math.round(p.height))}
      />
      <div className="flow-note-grip" title="Drag to move" />
      <textarea
        className="flow-note-text nodrag nowheel"
        value={draft.text}
        placeholder="Write a note…"
        readOnly={actions.readOnly}
        onChange={(e) => {
          setDraft({ from: node.text, text: e.target.value });
          actions.onNoteText(node.id, e.target.value);
        }}
        aria-label="Sticky note"
        spellCheck
      />
    </div>
  );
}
