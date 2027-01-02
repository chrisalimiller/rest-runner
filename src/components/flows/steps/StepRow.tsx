import { ArrowDown, ArrowUp, Check, X } from "lucide-react";
import { memo } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatMs as formatRunMs, statusTone } from "../../../lib/earlierSends";
import { formatMs } from "../../../lib/flows/flows";
import type { FlowItems } from "../../../lib/flows/items";
import { stepStatusCode } from "../../../lib/flows/flowReport";
import {
  checkPassedInStep,
  describeStep,
  keptValueFromStep,
  type StepEdit,
} from "../../../lib/flows/steps";
import type { Flow, FlowNode, FlowStep, RunRequestNode } from "../../../lib/flows/types";
import type { FlowProblem } from "../../../lib/flows/validate";
import { currentMasker } from "../../../lib/secrets";
import type { Vars } from "../../../lib/template";
import { OP_LABELS, SOURCE_LABELS, opNeedsValue } from "../../../lib/testing/assertions";
import { displayKeepPath } from "../../../lib/flows/values";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  SlidersIcon,
  TrashIcon,
} from "../../shell/Icons";
import { OverflowMenu } from "../../shell/OverflowMenu";
import { InlineFieldEditor, type InlineEditTarget } from "./InlineFieldEditor";

interface Props {
  flowId: string;
  flow: Flow;
  node: FlowNode;
  stepNumber: number;
  depth: number;
  isJoin?: boolean;
  hasFailedSide: boolean;
  items: FlowItems;
  envVars: Vars;
  environmentIds: string[];
  lastStep: FlowStep | null;
  running: boolean;
  selected: boolean;
  locked: boolean;
  hasError: boolean;
  problems: FlowProblem[];
  canMoveUp: boolean;
  canMoveDown: boolean;
  activeEditor: InlineEditTarget | null;
  onSelect: (nodeId: string) => void;
  onOpenEditor: (nodeId: string, field: string, itemId?: string) => void;
  onCloseEditor: (focusNodeId?: string) => void;
  onCommitFlow: (next: Flow, group?: string) => void;
  onEdit: (edit: StepEdit) => boolean;
  onMove: (nodeId: string, dir: "up" | "down") => void;
  onWrapIf: (nodeId: string) => void;
  onWrapLoop: (nodeId: string) => void;
  onAddBelow: (nodeId: string) => void;
  onAddFailedSide: (nodeId: string) => void;
  onAddBranch?: (nodeId: string) => void;
  onOpenSettings: (nodeId: string) => void;
  onNavigateRow: (nodeId: string, dir: 1 | -1) => void;
}

function methodClass(method?: string): string {
  const m = (method ?? "").toLowerCase();
  return m === "get" || m === "post" || m === "put" || m === "patch" || m === "delete" ? `m-${m}` : "m-other";
}

function assertionSubject(a: NonNullable<RunRequestNode["assertions"]>[number]): string {
  if (a.source === "json") return a.property.trim() || "a JSON path";
  if (a.source === "header") return a.property.trim() || "a header";
  return SOURCE_LABELS[a.source];
}

function assertionCheckName(a: NonNullable<RunRequestNode["assertions"]>[number]): string {
  const subject = assertionSubject(a);
  return opNeedsValue(a.op) ? `${subject} ${OP_LABELS[a.op]} ${a.expected}` : `${subject} ${OP_LABELS[a.op]}`;
}

export const StepRow = memo(function StepRow({
  flowId,
  flow,
  node,
  stepNumber,
  depth,
  isJoin = false,
  hasFailedSide,
  items,
  envVars,
  environmentIds,
  lastStep,
  running,
  selected,
  locked,
  hasError,
  canMoveUp,
  canMoveDown,
  activeEditor,
  onSelect,
  onOpenEditor,
  onCloseEditor,
  onCommitFlow,
  onEdit,
  onMove,
  onWrapIf,
  onWrapLoop,
  onAddBelow,
  onAddFailedSide,
  onAddBranch,
  onOpenSettings,
  onNavigateRow,
}: Props) {
  const mask = currentMasker();
  const sentence = describeStep(node, items, stepNumber);
  const plainSentence = mask(sentence.main.parts.map((p) => p.text).join(""));
  const name = mask(node.label?.trim() ?? "");
  const statusCode = lastStep ? stepStatusCode(lastStep) : undefined;
  const badgeStatus = running ? "running" : lastStep ? lastStep.status : "";
  const isRunNode = "retry" in node;
  const supportsFailedSide = isRunNode || node.type === "join";

  const statusSummary = running
    ? "running"
    : typeof statusCode === "number"
      ? `${statusCode}, ${formatRunMs(lastStep!.durationMs)}`
      : lastStep
        ? `${lastStep.status}, ${formatRunMs(lastStep.durationMs)}`
        : "";

  const ariaLabel = `Step ${stepNumber}: ${plainSentence}${name ? `, named ${name}` : ""}${statusSummary ? `, ${statusSummary}` : ""}`;

  // Track take index as we walk main.parts for run-request
  let takeIndex = -1;
  const visibleTakeIndices: number[] = [];
  if (node.type === "run-request") {
    (node.takes ?? []).forEach((t, idx) => {
      if (t.name.trim()) visibleTakeIndices.push(idx);
    });
  }

  const openChip = (field: string, itemId?: string) => {
    if (locked) return;
    onSelect(node.id);
    onOpenEditor(node.id, field, itemId);
  };

  const menuItems = [
    ...(!isJoin ? [{ label: "Add step below", onSelect: () => onAddBelow(node.id), disabled: locked }] : []),
    ...(node.type === "run-request"
      ? [
          { label: "Keep a value", onSelect: () => openChip("keep"), disabled: locked },
          { label: "Set a value for this step", onSelect: () => openChip("take"), disabled: locked },
          { label: "Add a check", onSelect: () => openChip("assertion"), disabled: locked },
        ]
      : []),
    ...(isRunNode && node.retry.times === 0
      ? [{ label: "Add retry on failure", onSelect: () => openChip("retry"), disabled: locked }]
      : []),
    ...(supportsFailedSide && !hasFailedSide
      ? [{ label: `Add "If step ${stepNumber} failed"`, onSelect: () => onAddFailedSide(node.id), disabled: locked }]
      : []),
    ...(node.type === "parallel" && onAddBranch
      ? [{ label: "Add parallel branch", onSelect: () => onAddBranch(node.id), disabled: locked }]
      : []),
    ...(!isJoin
      ? [
          { label: "Move up", icon: <ArrowUpIcon />, onSelect: () => onMove(node.id, "up"), disabled: locked || !canMoveUp, separated: true },
          { label: "Move down", icon: <ArrowDownIcon />, onSelect: () => onMove(node.id, "down"), disabled: locked || !canMoveDown },
          { label: "Wrap in If", onSelect: () => onWrapIf(node.id), disabled: locked, separated: true },
          { label: "Wrap in Loop", onSelect: () => onWrapLoop(node.id), disabled: locked },
        ]
      : []),
    { label: "All step settings", icon: <SlidersIcon />, onSelect: () => onOpenSettings(node.id), separated: true },
    ...(!isJoin
      ? [{ label: "Delete step", icon: <TrashIcon />, onSelect: () => onEdit({ kind: "delete", nodeId: node.id }), danger: true, separated: true, disabled: locked }]
      : []),
  ];

  const handleCardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (e.altKey) {
        if (!locked && canMoveDown) onMove(node.id, "down");
      } else {
        onNavigateRow(node.id, 1);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (e.altKey) {
        if (!locked && canMoveUp) onMove(node.id, "up");
      } else {
        onNavigateRow(node.id, -1);
      }
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect(node.id);
    } else if (e.repeat) {
      // A held key acts once: focus moves to the next step, which would go as well.
      return;
    } else if ((e.key === "Delete" || e.key === "Backspace") && !locked && !isJoin) {
      e.preventDefault();
      onEdit({ kind: "delete", nodeId: node.id });
    }
  };

  return (
    <div className="step-row-wrap">
      <span className={`step-rail-badge ${badgeStatus ? `st-${badgeStatus}` : ""}`} aria-hidden>
        {stepNumber}
      </span>
      <div className="step-body">
        <div
          data-step-row={node.id}
          data-step-number={stepNumber}
          tabIndex={0}
          role="group"
          aria-label={ariaLabel}
          aria-current={running ? "step" : undefined}
          className={`step-card ${selected ? "selected" : ""} ${running ? "st-running" : ""} ${hasError ? "has-error" : ""}`}
          onClick={() => onSelect(node.id)}
          onKeyDown={handleCardKeyDown}
        >
          <div className="step-head-line">
            <div className="step-sentence" role="heading" aria-level={Math.min(6, depth + 2)}>
              {sentence.main.parts.map((part, idx) => {
                if (part.kind === "words") {
                  return <span key={idx} className="step-words">{mask(part.text)}</span>;
                }
                if (part.kind === "chip") {
                  const isPrimary = idx === 1 && selected;
                  return (
                    <Button
                      key={idx}
                      type="button"
                      variant="outline"
                      size="xs"
                      className={`step-chip h-auto whitespace-normal font-medium text-foreground ${isPrimary ? "selected-primary" : ""}`}
                      disabled={locked}
                      onClick={(e) => {
                        e.stopPropagation();
                        openChip(part.field, part.id);
                      }}
                    >
                      {part.method && <span className={`step-chip-method ${methodClass(part.method)}`}>{part.method}</span>}
                      <span className="step-chip-text">{mask(part.text)}</span>
                    </Button>
                  );
                }
                // kind === "value"
                let field = "value";
                let itemId: string | undefined;
                if (node.type === "run-request") {
                  takeIndex += 1;
                  field = "take";
                  itemId = String(visibleTakeIndices[takeIndex] ?? takeIndex);
                } else if (node.type === "if") {
                  field = "condition";
                } else if (node.type === "end-row") {
                  field = "reason";
                }
                return (
                  <Button
                    key={idx}
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="step-val h-auto whitespace-normal font-mono font-normal"
                    disabled={locked}
                    onClick={(e) => {
                      e.stopPropagation();
                      openChip(field, itemId);
                    }}
                  >
                    {mask(part.text) || "empty"}
                  </Button>
                );
              })}
              {name && <span className="step-name">{name}</span>}
            </div>

            {running ? (
              <Badge variant="info" className="step-running-badge gap-1.5 px-2 py-0 text-[10px]" role="status">
                <span className="pulse-dot" aria-hidden />
                Running
              </Badge>
            ) : lastStep ? (
              <span className="step-meta">
                {typeof statusCode === "number" ? (
                  <Badge variant={statusTone(statusCode) === "ok" ? "success" : statusTone(statusCode) === "bad" ? "destructive" : "warning"} className={cn("step-status-code font-mono text-[10px]", `tone-${statusTone(statusCode)}`)}>
                    {statusCode}
                  </Badge>
                ) : (
                  <Badge variant={lastStep.status === "failed" ? "destructive" : lastStep.status === "passed" ? "success" : "secondary"} className="step-status-code text-[10px]">
                    {lastStep.status === "failed" ? "Failed" : lastStep.status === "passed" ? "Passed" : "Done"}
                  </Badge>
                )}
                <span className="step-duration">{formatRunMs(lastStep.durationMs)}</span>
              </span>
            ) : null}

            <div className="step-actions" onClick={(e) => e.stopPropagation()}>
              {!isJoin && (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="step-action-btn size-6"
                    aria-label={`Move step ${stepNumber} up`}
                    title="Move up (Alt+Up)"
                    disabled={locked || !canMoveUp}
                    onClick={() => onMove(node.id, "up")}
                  >
                    <ArrowUp className="size-3" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="step-action-btn size-6"
                    aria-label={`Move step ${stepNumber} down`}
                    title="Move down (Alt+Down)"
                    disabled={locked || !canMoveDown}
                    onClick={() => onMove(node.id, "down")}
                  >
                    <ArrowDown className="size-3" />
                  </Button>
                </>
              )}
              <OverflowMenu label={`Step ${stepNumber} actions`} items={menuItems} />
            </div>
          </div>

          {/* Keeps, Checks, Retry sub-lines */}
          {((node.type === "run-request" && ((node.keeps?.length ?? 0) > 0 || (node.assertions?.length ?? 0) > 0)) ||
            (isRunNode && node.retry.times > 0)) && (
            <div className="step-details">
              {node.type === "run-request" && (node.keeps ?? []).map((keep) => {
                const kept = keptValueFromStep(lastStep, keep.name);
                const pathText = displayKeepPath(keep.path) || "a path";
                const varText = keep.name.trim() ? `{{${keep.name.trim()}}}` : "{{variable}}";
                return (
                  <div key={keep.id} className="step-keep-bar">
                    <span>Keep</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="step-val h-auto whitespace-normal font-mono font-normal"
                      disabled={locked}
                      aria-label={`Edit kept path ${pathText}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openChip("keep", keep.id);
                      }}
                    >
                      {pathText}
                    </Button>
                    <span>as</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="step-val h-auto whitespace-normal font-mono font-normal"
                      disabled={locked}
                      aria-label={`Edit kept variable ${keep.name || "name"}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openChip("keep", keep.id);
                      }}
                    >
                      {varText}
                    </Button>
                    {kept && kept.found && (
                      <span className="step-keep-was">
                        was <code>{JSON.stringify(mask(kept.value ?? ""))}</code> in the last run
                      </span>
                    )}
                    {kept && !kept.found && (
                      <span className="step-keep-was tone-bad">not found in the last run</span>
                    )}
                  </div>
                );
              })}

              {node.type === "run-request" && (node.assertions ?? []).map((check, ci) => {
                const subject = assertionSubject(check);
                const passed = check.enabled ? checkPassedInStep(lastStep, assertionCheckName(check), ci) : null;
                return (
                  <div key={check.id} className={`step-check-line ${check.enabled ? "" : "disabled"}`}>
                    <span className={`step-check-icon ${passed === true ? "passed" : passed === false ? "failed" : ""}`}>
                      {passed === false ? <X className="size-3" aria-label="Failed" /> : <Check className="size-3" aria-label={passed === true ? "Passed" : "Check"} />}
                    </span>
                    <span>Check</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="step-chip h-auto whitespace-normal font-medium text-foreground"
                      disabled={locked}
                      aria-label={`Edit check ${subject}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openChip("assertion", check.id);
                      }}
                    >
                      <span className="mono">{subject}</span>
                    </Button>
                    <span className="step-words">{OP_LABELS[check.op]}</span>
                    {opNeedsValue(check.op) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="step-val h-auto whitespace-normal font-mono font-normal"
                        disabled={locked}
                        aria-label={`Edit expected value for ${subject}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          openChip("assertion", check.id);
                        }}
                      >
                        {mask(check.expected) || "empty"}
                      </Button>
                    )}
                  </div>
                );
              })}

              {isRunNode && node.retry.times > 0 && (
                <div className="step-retry-line">
                  <span>{node.retry.delayMs ? "If it fails, wait" : "If it fails, try again, up to"}</span>
                  {node.retry.delayMs > 0 && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        className="step-chip h-auto whitespace-normal font-medium text-foreground"
                        disabled={locked}
                        aria-label="Edit retry delay"
                        onClick={(e) => {
                          e.stopPropagation();
                          openChip("retry.delayMs");
                        }}
                      >
                        {formatMs(node.retry.delayMs)}
                      </Button>
                      <span>and try again, up to</span>
                    </>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    className="step-chip h-auto whitespace-normal font-medium text-foreground"
                    disabled={locked}
                    aria-label="Edit retry count"
                    onClick={(e) => {
                      e.stopPropagation();
                      openChip("retry.times");
                    }}
                  >
                    {node.retry.times === 1 ? "1 time" : `${node.retry.times} times`}
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* Quick inline add controls when selected */}
          {selected && !locked && (node.type === "run-request" || isRunNode) && !activeEditor && (
            <div className="step-sub-adds" onClick={(e) => e.stopPropagation()}>
              {node.type === "run-request" && (
                <>
                  <Button type="button" variant="ghost" size="xs" className="step-sub-add h-auto font-normal" onClick={() => openChip("keep")}>+ Keep</Button>
                  <Button type="button" variant="ghost" size="xs" className="step-sub-add h-auto font-normal" onClick={() => openChip("take")}>+ Value</Button>
                  <Button type="button" variant="ghost" size="xs" className="step-sub-add h-auto font-normal" onClick={() => openChip("assertion")}>+ Check</Button>
                </>
              )}
              {isRunNode && node.retry.times === 0 && (
                <Button type="button" variant="ghost" size="xs" className="step-sub-add h-auto font-normal" onClick={() => openChip("retry")}>+ Retry</Button>
              )}
              {supportsFailedSide && !hasFailedSide && (
                <Button type="button" variant="ghost" size="xs" className="step-sub-add h-auto font-normal" onClick={() => onAddFailedSide(node.id)}>+ If failed</Button>
              )}
            </div>
          )}

          {/* Inline editor right under this step when open */}
          {activeEditor && activeEditor.nodeId === node.id && !locked && (
            <InlineFieldEditor
              key={`${activeEditor.nodeId}:${activeEditor.field}:${activeEditor.itemId ?? ""}`}
              flowId={flowId}
              flow={flow}
              node={node}
              target={activeEditor}
              items={items}
              envVars={envVars}
              environmentIds={environmentIds}
              onCommitFlow={onCommitFlow}
              onClose={() => onCloseEditor(node.id)}
              onOpenSettings={() => onOpenSettings(node.id)}
            />
          )}
        </div>
      </div>
    </div>
  );
});
