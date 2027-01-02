import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { checkCsvFile, parseCsv } from "../../../lib/csv";
import { newNode } from "../../../lib/flows/flows";
import { EMPTY_STEPS_DRAFT, findFlow, flowViews, setPromptFieldsSilent, type StepsInlineDraft } from "../../../lib/flows/flowView";
import type { FlowItems } from "../../../lib/flows/items";
import {
  adjacentMovePlace,
  describeStep,
  describeStepEnd,
  describeStepSide,
  editSteps,
  flattenStepOrder,
  lastStepForNode,
  makeLoopNode,
  tailPlace,
  type ReadStepsResult,
  type StepBlock,
  type StepEdit,
  type StepList,
  type StepPlace,
} from "../../../lib/flows/steps";
import type { Flow, FlowNode, FlowOutput, IfNode, ScheduleNode } from "../../../lib/flows/types";
import type { FlowProblem } from "../../../lib/flows/validate";
import { currentMasker } from "../../../lib/secrets";
import type { Vars } from "../../../lib/template";
import { PlayFilledIcon } from "../../shell/Icons";
import { useToast } from "../../shell/Toast";
import type { FlowRunView } from "../FlowRunPanel";
import { CsvTextBox } from "./CsvTextBox";
import { InlineFieldEditor, initialInlineFields, settleEditor } from "./InlineFieldEditor";
import { StepComposer } from "./StepComposer";
import { StepRow } from "./StepRow";
import { StepsOutline } from "./StepsOutline";
import { compileSteps } from "../../../lib/flows/steps/writeSteps";
import "./steps.css";

interface Props {
  flowId: string;
  flow: Flow;
  model: ReadStepsResult;
  items: FlowItems;
  envVars: Vars;
  environmentId: string | null;
  environmentIds: string[];
  shownRun: FlowRunView | null;
  problems: FlowProblem[];
  selectedId: string | null;
  locked: boolean;
  readOnly: boolean;
  stepsDraft: StepsInlineDraft;
  onSelect: (nodeId: string | null) => void;
  onCommitFlow: (next: Flow, group?: string) => void;
  onUndo: () => void;
  onRun: () => void;
  canRun: boolean;
  onNotice: (text: string | null) => void;
  onOpenSettings: (nodeId: string) => void;
  onSwitchToMap: () => void;
  /** A step chosen elsewhere, such as in a warning: it is brought into view. */
  focusNodeId: string | null;
  onFocused: () => void;
}

function placeKey(place: StepPlace): string {
  if (place.kind === "first") return "first";
  if (place.kind === "after") return `after:${place.nodeId}`;
  return `side:${place.nodeId}:${place.output}`;
}

export function StepsView({
  flowId,
  flow,
  model,
  items,
  envVars,
  environmentId,
  environmentIds,
  shownRun,
  problems,
  selectedId,
  locked,
  readOnly,
  stepsDraft,
  onSelect,
  onCommitFlow,
  onUndo,
  onRun,
  canRun,
  onNotice,
  onOpenSettings,
  onSwitchToMap,
  focusNodeId,
  onFocused,
}: Props) {
  const viewRef = useRef<HTMLElement>(null);
  const wrapFileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const effectiveLocked = locked || readOnly;

  const nodeById = useMemo(() => new Map(flow.nodes.map((n) => [n.id, n])), [flow.nodes]);
  const errorNodeIds = useMemo(
    () => new Set(problems.filter((p) => p.level === "error" && p.nodeId).map((p) => p.nodeId!)),
    [problems],
  );
  const runningSet = useMemo(
    () => new Set(shownRun?.running ? shownRun.runningNodeIds : []),
    [shownRun?.running, shownRun?.runningNodeIds],
  );

  const flatOrder = useMemo(
    () => (model.editable ? flattenStepOrder(model.steps) : []),
    [model],
  );
  const locations = useMemo(() => (model.editable ? compileSteps(flow, model).locations : null), [flow, model]);
  const orderById = useMemo(() => new Map(flatOrder.map((e) => [e.nodeId, e])), [flatOrder]);

  const setDraft = useCallback(
    (patch: Partial<StepsInlineDraft>) => {
      const cur = flowViews.get(flowId).stepsDraft;
      flowViews.set(flowId, { stepsDraft: { ...EMPTY_STEPS_DRAFT, ...cur, ...patch } });
    },
    [flowId],
  );

  // Focus moves when the change that asked for it is drawn, so a late move cannot take it from an editor.
  const pendingFocus = useRef<{ nodeId: string | null; quiet: boolean; middle: boolean } | null>(null);
  const [focusAsked, askFocus] = useReducer((n: number) => n + 1, 0);
  const focusStepRow = useCallback((nodeId: string | null, quiet = false, middle = false) => {
    pendingFocus.current = { nodeId, quiet, middle };
    askFocus();
  }, []);
  useEffect(() => {
    if (!focusNodeId) return;
    // From elsewhere: not at the bottom edge, where a notice of what was just done lies.
    if (orderById.has(focusNodeId)) focusStepRow(focusNodeId, false, true);
    onFocused();
  }, [focusNodeId, orderById, focusStepRow, onFocused]);
  useLayoutEffect(() => {
    const wanted = pendingFocus.current;
    const root = viewRef.current;
    if (!wanted || !root) return;
    pendingFocus.current = null;
    const row = wanted.nodeId ? root.querySelector<HTMLElement>(`[data-step-row="${CSS.escape(wanted.nodeId)}"]`) : null;
    if (row) {
      row.scrollIntoView({ block: wanted.middle ? "center" : "nearest" });
      row.focus({ preventScroll: true });
    } else {
      const box = root.querySelector<HTMLElement>(".steps-bottom-composer input");
      // After a delete the list stays closed, or Enter would add its first suggestion.
      if (box && wanted.quiet) box.dataset.quiet = "true";
      box?.focus();
      if (box) delete box.dataset.quiet;
    }
  }, [focusAsked]);

  const applyEdit = useCallback(
    (edit: StepEdit): boolean => {
      if (effectiveLocked) return false;
      // Asked now: leaving a form by this click may just have added to the flow.
      const result = editSteps(findFlow(flowId) ?? flow, edit, items);
      if (!result.ok) {
        onNotice(result.why);
        return false;
      }
      onNotice(null);
      onCommitFlow(result.flow);
      setDraft({ openComposer: null, prompt: null });

      // Undo takes back the newest edit. After another one, that is no longer what this notice is about.
      const undoThis = () => {
        if (findFlow(flowId) === result.flow) onUndo();
        else onNotice("The flow has changed since. Use Undo at the top.");
      };
      if (result.dropped.length > 0) {
        toast.show({ message: result.dropped.join(" "), onUndo: undoThis });
      } else if (edit.kind === "delete") {
        toast.show({ message: "Deleted step.", onUndo: undoThis });
      } else if (edit.kind === "wrap") {
        toast.show({ message: `Wrapped the step in ${edit.node.type === "if" ? "an If" : "a Loop"}.`, onUndo: undoThis });
      }

      if (result.focus && result.flow.nodes.some((n) => n.id === result.focus && n.type !== "start" && n.type !== "schedule")) {
        onSelect(result.focus);
        focusStepRow(result.focus);
      } else {
        if (edit.kind === "delete" && selectedId === edit.nodeId) onSelect(null);
        focusStepRow(null, edit.kind === "delete");
      }
      return true;
    },
    [effectiveLocked, flowId, flow, items, onNotice, onCommitFlow, setDraft, toast, onUndo, onSelect, focusStepRow, selectedId],
  );

  const handleOpenEditor = useCallback(
    (nodeId: string, field: string, itemId?: string) => {
      const node = nodeById.get(nodeId);
      if (!node || effectiveLocked) return;
      const open = flowViews.get(flowId).stepsDraft.editor;
      // Its own chip again: Escape still goes back to how the step was when the editor opened.
      if (open?.nodeId === nodeId && open.field === field && open.itemId === itemId) return;
      const now = findFlow(flowId) ?? flow;
      setDraft({
        editor: {
          nodeId,
          field,
          itemId,
          fields: initialInlineFields(now.nodes.find((n) => n.id === nodeId) ?? node, field, itemId),
          error: null,
          opened: { flow: now, stack: flowViews.get(flowId).stack, last: now, changed: false, mixed: false },
        },
      });
    },
    [flowId, flow, nodeById, effectiveLocked, setDraft],
  );

  // A click elsewhere keeps the change. Seen before the click acts, so that what it does starts from the flow with it.
  // Undo and Redo, at the top and in a notice, are about what is in the flow already.
  useEffect(() => {
    if (effectiveLocked) return;
    let fromForm = false;
    const inForm = (e: Event) => e.target instanceof Element && e.target.closest(".step-inline-editor") !== null;
    const onDown = (e: Event) => void (fromForm = inForm(e));
    const onClick = (e: MouseEvent) => {
      // Text selected in the form and let go outside it is not a click elsewhere.
      const dragged = fromForm && e.detail > 0;
      fromForm = false;
      if (dragged || inForm(e) || (e.target as Element).closest("[data-history], .toast")) return;
      settleEditor(flowId, items, environmentIds);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("click", onClick, true);
    };
  }, [effectiveLocked, flowId, items, environmentIds]);

  const handleCloseEditor = useCallback(
    (focusNodeId?: string) => {
      setDraft({ editor: null });
      if (focusNodeId) focusStepRow(focusNodeId);
    },
    [setDraft, focusStepRow],
  );

  const handleMove = useCallback(
    (nodeId: string, dir: "up" | "down") => {
      const entry = orderById.get(nodeId);
      if (!entry) return;
      const place = adjacentMovePlace(entry, dir);
      if (!place) return;
      applyEdit({ kind: "move", nodeId, place });
    },
    [orderById, applyEdit],
  );

  const handleWrapIf = useCallback(
    (nodeId: string) => {
      applyEdit({ kind: "wrap", nodeIds: [nodeId], node: newNode("if") as IfNode });
    },
    [applyEdit],
  );

  const wrapLoopPrompt = stepsDraft.prompt?.type === "wrap-loop" ? stepsDraft.prompt : null;
  const [wrapCsvFields, setWrapCsvFields] = useState<Record<string, string>>(() => wrapLoopPrompt?.fields ?? { name: "rows.csv", text: "" });
  const [wrapCsvError, setWrapCsvError] = useState<string | null>(() => wrapLoopPrompt?.error ?? null);

  const handleWrapLoop = useCallback(
    (nodeId: string) => {
      const fields = { name: "rows.csv", text: "" };
      setWrapCsvFields(fields);
      setWrapCsvError(null);
      setDraft({
        prompt: { key: `wrap:${nodeId}`, type: "wrap-loop", nodeId, fields, error: null },
      });
    },
    [setDraft],
  );

  const commitWrapLoop = () => {
    if (!wrapLoopPrompt?.nodeId) return;
    const name = (wrapCsvFields.name ?? "").trim() || "rows.csv";
    const text = wrapCsvFields.text ?? "";
    if (!text.trim()) {
      setWrapCsvError("Load a CSV file or paste CSV rows with a header row.");
      setPromptFieldsSilent(flowId, wrapCsvFields, "Load a CSV file or paste CSV rows with a header row.");
      return;
    }
    const problem = checkCsvFile(name, text);
    if (problem) {
      setWrapCsvError(problem);
      setPromptFieldsSilent(flowId, wrapCsvFields, problem);
      return;
    }
    if (parseCsv(text).headers.length === 0) {
      setWrapCsvError(`${name} has no header row.`);
      return;
    }
    applyEdit({ kind: "wrap", nodeIds: [wrapLoopPrompt.nodeId], node: makeLoopNode(name, text) });
  };

  const openInlineComposer = useCallback(
    (place: StepPlace, label: string, afterNodeId: string | null) => {
      if (effectiveLocked) return;
      setDraft({ openComposer: { key: placeKey(place), place, label, afterNodeId } });
    },
    [effectiveLocked, setDraft],
  );

  const handleAddBelow = useCallback(
    (nodeId: string) => {
      openInlineComposer({ kind: "after", nodeId }, "Add step below", nodeId);
    },
    [openInlineComposer],
  );

  const handleAddFailedSide = useCallback(
    (nodeId: string) => {
      openInlineComposer({ kind: "side", nodeId, output: "failed" }, "What happens if this step fails?", nodeId);
    },
    [openInlineComposer],
  );

  const handleOpenSide = useCallback(
    (nodeId: string, output: "failed" | "passed") => {
      openInlineComposer({ kind: "side", nodeId, output }, `What happens if this step ${output}?`, nodeId);
    },
    [openInlineComposer],
  );

  const handleAddBranch = useCallback(
    (nodeId: string) => {
      applyEdit({ kind: "branch", nodeId, node: { ...(newNode("wait") as Extract<FlowNode, { type: "wait" }>), ms: 1000 } });
    },
    [applyEdit],
  );

  const handleNavigateRow = useCallback(
    (nodeId: string, dir: 1 | -1) => {
      const idx = flatOrder.findIndex((e) => e.nodeId === nodeId);
      if (idx === -1) return;
      const next = flatOrder[idx + dir];
      if (next) focusStepRow(next.nodeId);
      else if (dir === 1) focusStepRow(null);
    },
    [flatOrder, focusStepRow],
  );

  if (!model.editable) {
    return (
      <StepsOutline
        flow={flow}
        items={items}
        why={model.why}
        outline={model.outline}
        selectedId={selectedId}
        onSelect={(id) => onSelect(id)}
        onSwitchToMap={onSwitchToMap}
      />
    );
  }

  const { numbers, triggers, steps } = model;
  const triggerNodes = triggers.map((id) => nodeById.get(id)).filter((n): n is FlowNode => Boolean(n));
  const startTrigger = triggerNodes.find((n) => n.type === "start");
  const scheduleTriggers = triggerNodes.filter((n): n is ScheduleNode => n.type === "schedule");
  const bottom = tailPlace(steps, { kind: "first" });

  const renderInlineComposerIfOpen = (place: StepPlace) => {
    const key = placeKey(place);
    const active = stepsDraft.openComposer;
    if (!active || active.key !== key) return null;
    return (
      <div className="step-row-wrap" key={`composer-${key}`}>
        <span className="step-rail-badge add" aria-hidden>+</span>
        <StepComposer
          flowId={flowId}
          flow={flow}
          composerKey={key}
          place={active.place}
          afterNodeId={active.afterNodeId}
          items={items}
          envVars={envVars}
          environmentId={environmentId}
          locked={effectiveLocked}
          autoFocus
          placeholder={active.label}
          ariaLabel={active.label}
          onEdit={applyEdit}
          onOpenSide={handleOpenSide}
          onCancel={() => {
            setDraft({ openComposer: null });
            focusStepRow(active.afterNodeId);
          }}
        />
      </div>
    );
  };

  const renderSide = (
    sideKey: string,
    ownerNodeId: string,
    output: FlowOutput,
    list: StepList,
    depth: number,
    inLoop: boolean,
    loopNodeId: string | null,
    title: string,
    extraNote?: string | null,
    swapNodeId?: string,
  ) => {
    const sideTail = tailPlace(list, { kind: "side", nodeId: ownerNodeId, output });
    const endLine = describeStepEnd(list.then, { inLoop, output });
    const endText = endLine ? endLine.parts.map((p) => p.text).join("") : null;

    // The wire at the end of a side can be switched. In a loop: end the row, or go to the next one. A handled
    // failure outside a loop: end the path, or go on to the step after the one that failed.
    const onward = !inLoop && output === "failed" ? (locations?.get(ownerNodeId)?.next ?? null) : null;
    const terminalTarget = (() => {
      if (inLoop ? !loopNodeId || output === "branches" || list.then === "continue" : !onward) return null;
      if (list.blocks.length === 0) return { nodeId: ownerNodeId, output };
      const last = list.blocks.at(-1)!;
      const lastId = last.kind === "parallel" ? last.joinId : last.nodeId;
      if (!lastId) return null;
      const lastNode = nodeById.get(lastId);
      // Its passed wire leads into a side of its own.
      if (!lastNode || ((last.kind === "step" || last.kind === "parallel") && last.ifPassed)) return null;
      const out: FlowOutput | null =
        lastNode.type === "loop" ? "done"
        : lastNode.type === "run-request" || lastNode.type === "run-suite" || lastNode.type === "run-case" || lastNode.type === "join" ? "passed"
        : lastNode.type === "wait" || lastNode.type === "set-var" ? "next"
        : null;
      return out ? { nodeId: lastId, output: out } : null;
    })();

    return (
      <section key={sideKey} className={`step-side side-${output}`} aria-label={title}>
        <div className="step-side-head">
          <span>{title}</span>
          {extraNote && <span className="step-side-note">{extraNote}</span>}
          {swapNodeId && !effectiveLocked && (
            <Button
              type="button"
              variant="link"
              size="xs"
              className="link-btn small h-auto p-0"
              onClick={() => applyEdit({ kind: "swap-sides", nodeId: swapNodeId })}
            >
              Swap sides
            </Button>
          )}
        </div>

        {list.blocks.length > 0 && renderList(list, { kind: "side", nodeId: ownerNodeId, output }, depth, inLoop, loopNodeId)}

        {(endText || (onward && terminalTarget && !effectiveLocked)) && (
          <div className="step-side-end">
            {endText && <span>{endText}</span>}
            {terminalTarget && !effectiveLocked && (
              <Button
                type="button"
                variant="link"
                size="xs"
                className="link-btn small h-auto p-0"
                onClick={() =>
                  applyEdit({
                    kind: "change-side",
                    nodeId: terminalTarget.nodeId,
                    output: terminalTarget.output,
                    target: inLoop ? (list.then === "loop-back" ? null : loopNodeId) : list.then === "continue" ? null : onward,
                  })
                }
              >
                {inLoop
                  ? list.then === "loop-back" ? "Skip row instead" : "Continue to next row instead"
                  : list.then === "continue" ? "End the path here instead" : "Go on to the next step instead"}
              </Button>
            )}
          </div>
        )}

        {renderInlineComposerIfOpen(sideTail.place)}
        {!effectiveLocked && (!stepsDraft.openComposer || stepsDraft.openComposer.key !== placeKey(sideTail.place)) && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="step-side-add h-auto font-normal"
            onClick={() => openInlineComposer(sideTail.place, `Add step in "${title}"`, sideTail.afterNodeId)}
          >
            + Add step
          </Button>
        )}
      </section>
    );
  };

  const renderBlock = (block: StepBlock, index: number, siblings: readonly StepBlock[], depth: number, inLoop: boolean, loopNodeId: string | null) => {
    const node = nodeById.get(block.nodeId);
    if (!node) return null;
    const stepNum = numbers.get(block.nodeId) ?? index + 1;
    const entry = orderById.get(block.nodeId);
    const lastStep = lastStepForNode(shownRun?.steps, block.nodeId);
    const hasFailedSide = (block.kind === "step" || block.kind === "parallel") && block.ifFailed !== null;
    const failedNotNeeded = lastStep && lastStep.status === "passed" ? "not needed last time" : null;
    const afterPlace: StepPlace = { kind: "after", nodeId: block.nodeId };

    return (
      <li key={block.nodeId}>
        <StepRow
          flowId={flowId}
          flow={flow}
          node={node}
          stepNumber={stepNum}
          depth={depth}
          hasFailedSide={hasFailedSide}
          items={items}
          envVars={envVars}
          environmentIds={environmentIds}
          lastStep={lastStep}
          running={runningSet.has(block.nodeId)}
          selected={selectedId === block.nodeId}
          locked={effectiveLocked}
          hasError={errorNodeIds.has(block.nodeId)}
          problems={problems}
          canMoveUp={entry ? adjacentMovePlace(entry, "up") !== null : false}
          canMoveDown={entry ? adjacentMovePlace(entry, "down") !== null : false}
          activeEditor={stepsDraft.editor?.nodeId === block.nodeId ? stepsDraft.editor : null}
          onSelect={onSelect}
          onOpenEditor={handleOpenEditor}
          onCloseEditor={handleCloseEditor}
          onCommitFlow={onCommitFlow}
          onEdit={applyEdit}
          onMove={handleMove}
          onWrapIf={handleWrapIf}
          onWrapLoop={handleWrapLoop}
          onAddBelow={handleAddBelow}
          onAddFailedSide={handleAddFailedSide}
          onAddBranch={block.kind === "parallel" ? handleAddBranch : undefined}
          onOpenSettings={onOpenSettings}
          onNavigateRow={handleNavigateRow}
        />

        {/* Inline Wrap-in-Loop CSV prompt */}
        {wrapLoopPrompt?.nodeId === block.nodeId && !effectiveLocked && (
          <div className="step-row-wrap">
            <span className="step-rail-badge" aria-hidden>L</span>
            <div
              className="step-inline-editor"
              role="group"
              aria-label="Wrap step in Loop over CSV"
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setDraft({ prompt: null });
                  focusStepRow(block.nodeId);
                }
              }}
            >
              <div className="step-inline-editor-row">
                <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
                  <span>CSV name</span>
                  <Input
                    className="h-7 text-xs"
                    value={wrapCsvFields.name ?? "rows.csv"}
                    onChange={(e) => {
                      const next = { ...wrapCsvFields, name: e.target.value };
                      setWrapCsvFields(next);
                      setWrapCsvError(null);
                      setPromptFieldsSilent(flowId, next, null);
                    }}
                  />
                </Label>
                <Button type="button" variant="secondary" size="sm" onClick={() => wrapFileRef.current?.click()}>
                  Load CSV file...
                </Button>
                <input
                  ref={wrapFileRef}
                  type="file"
                  accept=".csv,.tsv,.txt,text/csv"
                  hidden
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const text = await file.text();
                    const next = { name: file.name, text };
                    setWrapCsvFields(next);
                    setWrapCsvError(null);
                    setPromptFieldsSilent(flowId, next, null);
                    e.target.value = "";
                  }}
                />
              </div>
              <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
                <span>CSV rows (first line is headers)</span>
                <CsvTextBox
                  value={wrapCsvFields.text ?? ""}
                  placeholder={"id,name\n1,Ada\n2,Alan"}
                  invalid={Boolean(wrapCsvError)}
                  onChange={(text) => {
                    const next = { ...wrapCsvFields, text };
                    setWrapCsvFields(next);
                    setWrapCsvError(null);
                    setPromptFieldsSilent(flowId, next, null);
                  }}
                />
              </Label>
              {wrapCsvError && <p className="step-inline-error" role="status">{wrapCsvError}</p>}
              <div className="step-inline-actions flex items-center gap-1.5">
                <Button type="button" variant="secondary" size="sm" onClick={() => { setDraft({ prompt: null }); focusStepRow(block.nodeId); }}>
                  Cancel
                </Button>
                <Button type="button" size="sm" onClick={commitWrapLoop}>
                  Wrap in Loop
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Sides for step / if / loop / parallel */}
        {block.kind === "step" && (block.ifPassed || block.ifFailed) && (
          <div className="step-sides" style={{ paddingLeft: "36px" }}>
            {block.ifPassed && renderSide(
              `${block.nodeId}:passed`,
              block.nodeId,
              "passed",
              block.ifPassed,
              depth + 1,
              inLoop,
              loopNodeId,
              describeStepSide("passed", stepNum).parts.map((p) => p.text).join(""),
              lastStep?.status === "failed" ? "not run last time" : null,
              block.ifFailed ? block.nodeId : undefined,
            )}
            {block.ifFailed && renderSide(
              `${block.nodeId}:failed`,
              block.nodeId,
              "failed",
              block.ifFailed,
              depth + 1,
              inLoop,
              loopNodeId,
              describeStepSide("failed", stepNum).parts.map((p) => p.text).join(""),
              failedNotNeeded,
            )}
          </div>
        )}

        {block.kind === "step" && renderInlineComposerIfOpen({ kind: "side", nodeId: block.nodeId, output: "failed" })}

        {block.kind === "if" && (
          <div className="step-sides" style={{ paddingLeft: "36px" }}>
            {renderSide(
              `${block.nodeId}:true`,
              block.nodeId,
              "true",
              block.then,
              depth + 1,
              inLoop,
              loopNodeId,
              "Then",
              lastStep?.output === "false" ? "not taken last time" : null,
              block.nodeId,
            )}
            {renderSide(
              `${block.nodeId}:false`,
              block.nodeId,
              "false",
              block.otherwise,
              depth + 1,
              inLoop,
              loopNodeId,
              "Otherwise",
              lastStep?.output === "true" ? "not taken last time" : null,
            )}
          </div>
        )}

        {block.kind === "loop" && (
          <div className="step-sides" style={{ paddingLeft: "36px" }}>
            {renderSide(
              `${block.nodeId}:row`,
              block.nodeId,
              "row",
              block.each,
              depth + 1,
              true,
              block.nodeId,
              "For each row",
              lastStep?.rowOutcomes ? `${lastStep.rowOutcomes.filter((r) => r.result === "passed").length} of ${lastStep.rowOutcomes.length} rows passed` : null,
            )}
          </div>
        )}

        {block.kind === "parallel" && (
          <div className="step-sides" style={{ paddingLeft: "36px" }}>
            {block.branches.map((branch, bi) => {
              const branchTail = tailPlace(branch, { kind: "side", nodeId: block.nodeId, output: "branches" });
              const branchTitle = `Branch ${bi + 1}`;
              return (
                <section key={`${block.nodeId}:b:${bi}`} className="step-side side-branches" aria-label={branchTitle}>
                  <div className="step-side-head">
                    <span>{branchTitle}</span>
                  </div>
                  {branch.blocks.length > 0 && renderList(branch, { kind: "side", nodeId: block.nodeId, output: "branches" }, depth + 1, inLoop, loopNodeId)}
                  {branch.blocks.length > 0 && renderInlineComposerIfOpen(branchTail.place)}
                  {branch.blocks.length > 0 && !effectiveLocked && (!stepsDraft.openComposer || stepsDraft.openComposer.key !== placeKey(branchTail.place)) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="step-side-add h-auto font-normal"
                      onClick={() => openInlineComposer(branchTail.place, `Add step in ${branchTitle}`, branchTail.afterNodeId)}
                    >
                      + Add step
                    </Button>
                  )}
                </section>
              );
            })}
            {!effectiveLocked && (
              <Button type="button" variant="ghost" size="xs" className="step-side-add h-auto font-normal" onClick={() => handleAddBranch(block.nodeId)}>
                + Add branch
              </Button>
            )}
          </div>
        )}

        {/* Display the Parallel's Join row with its number (Review 13a point 4) */}
        {block.kind === "parallel" && block.joinId && (() => {
          const joinNode = nodeById.get(block.joinId);
          if (!joinNode) return null;
          const joinNum = numbers.get(block.joinId) ?? stepNum + 1;
          const joinLast = lastStepForNode(shownRun?.steps, block.joinId);
          return (
            <>
              <StepRow
                flowId={flowId}
                flow={flow}
                node={joinNode}
                stepNumber={joinNum}
                depth={depth}
                isJoin
                hasFailedSide={block.ifFailed !== null}
                items={items}
                envVars={envVars}
                environmentIds={environmentIds}
                lastStep={joinLast}
                running={runningSet.has(block.joinId)}
                selected={selectedId === block.joinId}
                locked={effectiveLocked}
                hasError={errorNodeIds.has(block.joinId)}
                problems={problems}
                canMoveUp={false}
                canMoveDown={false}
                activeEditor={null}
                onSelect={onSelect}
                onOpenEditor={handleOpenEditor}
                onCloseEditor={handleCloseEditor}
                onCommitFlow={onCommitFlow}
                onEdit={applyEdit}
                onMove={handleMove}
                onWrapIf={handleWrapIf}
                onWrapLoop={handleWrapLoop}
                onAddBelow={handleAddBelow}
                onAddFailedSide={handleAddFailedSide}
                onOpenSettings={onOpenSettings}
                onNavigateRow={handleNavigateRow}
              />
              {(block.ifPassed || block.ifFailed) && (
                <div className="step-sides" style={{ paddingLeft: "36px" }}>
                  {block.ifPassed && renderSide(
                    `${block.joinId}:passed`,
                    block.joinId,
                    "passed",
                    block.ifPassed,
                    depth + 1,
                    inLoop,
                    loopNodeId,
                    describeStepSide("passed", joinNum).parts.map((p) => p.text).join(""),
                    joinLast?.status === "failed" ? "not run last time" : null,
                    block.ifFailed ? block.joinId : undefined,
                  )}
                  {block.ifFailed && renderSide(
                    `${block.joinId}:failed`,
                    block.joinId,
                    "failed",
                    block.ifFailed,
                    depth + 1,
                    inLoop,
                    loopNodeId,
                    describeStepSide("failed", joinNum).parts.map((p) => p.text).join(""),
                    joinLast?.status === "passed" ? "not needed last time" : null,
                  )}
                </div>
              )}
              {renderInlineComposerIfOpen({ kind: "side", nodeId: block.joinId, output: "failed" })}
            </>
          );
        })()}

        {/* Insert-between composer gap (between two steps) */}
        {index < siblings.length - 1 && (
          <>
            {renderInlineComposerIfOpen(afterPlace)}
            {!effectiveLocked && (!stepsDraft.openComposer || stepsDraft.openComposer.key !== placeKey(afterPlace)) && (
              <div className="step-insert-gap">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="step-insert-btn h-auto font-normal"
                  aria-label={`Insert step after step ${stepNum}`}
                  onClick={() => openInlineComposer(afterPlace, `Insert step after step ${stepNum}`, block.nodeId)}
                >
                  + Insert step
                </Button>
              </div>
            )}
          </>
        )}
      </li>
    );
  };

  const renderList = (list: StepList, _listStart: StepPlace, depth = 0, inLoop = false, loopNodeId: string | null = null) => (
    <ol className="steps-list" aria-label={depth === 0 ? "Steps" : "Nested steps"}>
      {list.blocks.map((b, i) => renderBlock(b, i, list.blocks, depth, inLoop, loopNodeId))}
    </ol>
  );

  return (
    <section ref={viewRef} className="steps-view" aria-label="Flow steps">
      <div className="steps-container">
        {/* Trigger row(s) */}
        {startTrigger && (
          <div className="step-row-wrap step-trigger-row">
            <span className="step-rail-badge trigger" aria-hidden>
              <PlayFilledIcon size={10} />
            </span>
            <div className="step-body">
              <div className="step-head-line">
                <div className="step-sentence">
                  <span className="step-words">Start when I press</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    className="step-chip h-auto font-medium text-foreground"
                    disabled={effectiveLocked || !canRun}
                    onClick={onRun}
                    title={canRun ? "Run the flow" : "Fix flow errors first"}
                  >
                    Run
                  </Button>
                  {!effectiveLocked && (
                    <>
                      <span className="step-words">or</span>
                      <Button
                        type="button"
                        variant="link"
                        size="xs"
                        className="link-btn h-auto p-0"
                        onClick={() => applyEdit({ kind: "schedule", node: newNode("schedule", { x: 0, y: 0 }, environmentId) as ScheduleNode })}
                      >
                        add a schedule
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {scheduleTriggers.map((sched) => {
          const text = describeStep(sched, items).main.parts;
          return (
            <div key={sched.id} className="step-row-wrap step-trigger-row">
              <span className="step-rail-badge trigger" aria-hidden>
                <PlayFilledIcon size={10} />
              </span>
              <div className="step-body">
                <div className="step-head-line">
                  <div className="step-sentence">
                    {text.map((part, pi) =>
                      part.kind === "chip" ? (
                        <Button
                          key={pi}
                          type="button"
                          variant="outline"
                          size="xs"
                          className="step-chip h-auto font-medium text-foreground"
                          disabled={effectiveLocked}
                          onClick={() => {
                            onSelect(sched.id);
                            handleOpenEditor(sched.id, "schedule");
                          }}
                        >
                          {part.text}
                        </Button>
                      ) : (
                        <span key={pi} className="step-words">{part.text}</span>
                      ),
                    )}
                    {sched.label?.trim() && <span className="step-name">{currentMasker()(sched.label.trim())}</span>}
                  </div>
                </div>
                {stepsDraft.editor?.nodeId === sched.id && !effectiveLocked && (
                  <InlineFieldEditor
                    key={sched.id}
                    flowId={flowId}
                    flow={flow}
                    node={sched}
                    target={stepsDraft.editor}
                    items={items}
                    envVars={envVars}
                    environmentIds={environmentIds}
                    onCommitFlow={onCommitFlow}
                    onClose={() => {
                      handleCloseEditor();
                      requestAnimationFrame(() => viewRef.current?.querySelector<HTMLElement>(".step-trigger-row button.step-chip:last-of-type")?.focus());
                    }}
                    onOpenSettings={() => onOpenSettings(sched.id)}
                  />
                )}
              </div>
            </div>
          );
        })}

        {/* Main step list */}
        {steps.blocks.length === 0 && (
          <p className="step-empty-hint">No steps yet. Type below to add a saved request, suite, wait, or loop.</p>
        )}
        {steps.blocks.length > 0 && renderList(steps, { kind: "first" })}

        {/* Bottom "What happens next?" composer */}
        {!readOnly && (
          <div className="step-row-wrap step-composer-row steps-bottom-composer">
            <span className="step-rail-badge add" aria-hidden>+</span>
            <StepComposer
              flowId={flowId}
              flow={flow}
              composerKey="bottom"
              place={bottom.place}
              afterNodeId={bottom.afterNodeId}
              items={items}
              envVars={envVars}
              environmentId={environmentId}
              locked={effectiveLocked}
              onEdit={applyEdit}
              onOpenSide={handleOpenSide}
            />
          </div>
        )}
      </div>
    </section>
  );
}
