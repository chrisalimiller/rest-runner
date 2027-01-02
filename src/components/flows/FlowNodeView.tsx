import { Handle, NodeResizer, Position, useStore, type Node, type NodeProps } from "@xyflow/react";
import { Plus, RotateCw } from "lucide-react";
import { createContext, useContext } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { NODE_TYPE_LABELS } from "../../lib/flows/flows";
import { CANVAS_STATUS_LABELS, type CanvasStatus } from "../../lib/flows/nodeAccessibility";
import { COMPACT_ZOOM } from "../../lib/flows/view";
import { NODE_OUTPUTS, type FlowNode, type FlowOutput, type NoteNode } from "../../lib/flows/types";
import { Mark } from "../shell/Icons";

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

/**
 * Each sticky note's text, straight from the flow. React Flow hands node data over a render late, which would send
 * the caret to the end of a note being typed in.
 */
export const NoteTexts = createContext<ReadonlyMap<string, string>>(new Map());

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
    <div
      className={cn(
        "flow-node rounded-lg border border-border bg-card shadow-sm transition-colors",
        `type-${node.type}`,
        selected && "selected ring-1 ring-primary/60",
        status && `st-${status}`,
        problem && `has-${problem}`,
      )}
    >
      {node.type !== "start" && node.type !== "schedule" && <Handle type="target" position={Position.Left} id="in" className="flow-handle in" />}
      <div className="flow-node-head">
        <span className="flow-node-kind text-xs font-medium text-muted-foreground">
          {NODE_TYPE_LABELS[node.type]}
        </span>
        {retry > 0 && (
          <Badge variant="outline" className="flow-node-badge gap-0.5 px-1.5 py-0 text-[10px]" title={`Retries up to ${retry} time${retry === 1 ? "" : "s"}`}>
            <RotateCw className="size-2.5" aria-hidden /> {retry}
          </Badge>
        )}
        {node.type === "schedule" && !node.enabled && (
          <Badge variant="secondary" className="flow-node-badge px-1.5 py-0 text-[10px]" title="This schedule is turned off">
            off
          </Badge>
        )}
        {runs !== undefined && runs > 1 && (
          <Badge variant="secondary" className="flow-node-badge px-1.5 py-0 text-[10px]" title={`Ran ${runs} times in this run (a loop, a retry or a repeated branch)`}>
            {runs} runs
          </Badge>
        )}
        {node.type === "run-request" && checkCount > 0 && (
          <Badge variant="outline" className="flow-node-badge px-1.5 py-0 text-[10px]" title={`${checkCount} check${checkCount === 1 ? "" : "s"} on the response`}>
            {checkCount} check{checkCount === 1 ? "" : "s"}
          </Badge>
        )}
        {node.type === "run-request" && statusCode !== undefined && (
          <Badge
            variant={statusCode === null || statusCode >= 400 ? "destructive" : "success"}
            className={cn("flow-node-badge px-1.5 py-0 font-mono text-[10px]", `code-${statusCode === null ? "none" : statusCode >= 400 ? "bad" : "ok"}`)}
            title={statusCode === null ? "No response came back" : `Last response: ${statusCode}`}
          >
            {statusCode === null ? "ERR" : statusCode}
          </Badge>
        )}
        {problem && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className={cn("flow-node-problem", problem)} title={problemText}>
                !
              </span>
            </TooltipTrigger>
            {problemText && <TooltipContent side="top">{problemText}</TooltipContent>}
          </Tooltip>
        )}
        {status && <StatusMark status={status} />}
      </div>
      <div className="flow-node-label text-[13px] font-medium text-foreground" title={label}>
        {label}
      </div>
      {detail && (
        <div className="flow-node-detail mono text-[11px] text-muted-foreground" title={detail}>
          {detail}
        </div>
      )}
      <div className="flow-node-outputs">
        {outputs.map((o) => (
          <div key={o} className={`flow-node-output out-${o}`}>
            {OUTPUT_LABELS[o] && <span className="text-[11px] text-muted-foreground">{OUTPUT_LABELS[o]}</span>}
            {!actions.readOnly && addable?.includes(o) && (
              <Button
                type="button"
                variant="secondary"
                size="icon-xs"
                className={cn("flow-add nodrag nopan size-[18px] rounded-full p-0", hintAdd && "hint")}
                aria-label={`Add a step after ${label}${OUTPUT_LABELS[o] ? `, on ${OUTPUT_LABELS[o]}` : ""}`}
                title={hintAdd ? "Add a Run step after Start" : "Add a step"}
                onClick={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  actions.onAdd(node.id, o, { x: r.right, y: r.top });
                }}
              >
                <Plus className="size-3" />
              </Button>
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
  const text = useContext(NoteTexts).get(node.id) ?? node.text;
  return (
    <div className={cn("flow-note rounded-lg border border-border/90 bg-card/95 shadow-sm", selected && "selected")}>
      <NodeResizer
        isVisible={selected && !actions.readOnly}
        minWidth={120}
        minHeight={60}
        lineClassName="flow-note-resize-line"
        handleClassName="flow-note-resize-handle"
        onResizeEnd={(_e, p) => actions.onNoteResize(node.id, Math.round(p.width), Math.round(p.height))}
      />
      <div className="flow-note-grip" title="Drag to move" />
      <Textarea
        className="flow-note-text nodrag nowheel h-full min-h-0 resize-none border-0 bg-transparent p-2 text-[12px] leading-relaxed text-foreground shadow-none focus-visible:ring-0"
        value={text}
        placeholder="Write a note…"
        readOnly={actions.readOnly}
        onChange={(e) => actions.onNoteText(node.id, e.target.value)}
        aria-label="Sticky note"
        spellCheck
      />
    </div>
  );
}
