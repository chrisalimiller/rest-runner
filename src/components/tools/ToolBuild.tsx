import { useCallback, useEffect, useRef, useState } from "react";
import type { Environment } from "../../lib/environments";
import type { RequestLookup } from "../../lib/flows/flows";
import { newId } from "../../lib/ids";
import { addBlock, blankBlock, blockLabel, deleteBlock, duplicateBlock, saveBlockers } from "../../lib/tools/builder";
import { captureDelete, isUndoShortcut, restoreDelete, type DeleteUndo } from "../../lib/tools/blockUndo";
import type { PickableRequest } from "../../lib/testing/requestSources";
import type { Suggestion } from "../../lib/tools/suggest";
import type { SessionState } from "../../lib/tools/session";
import type { BlockType, Tool, ToolBlock } from "../../lib/tools/types";
import { progressCounts } from "../../lib/tools/view";
import { useToast } from "../shell/Toast";
import { BlockPage } from "./BlockPage";
import { CallsColumn } from "./CallsColumn";
import { ConnectDialog, type ConnectTarget } from "./ConnectDialog";
import { InputControl } from "./InputControl";
import { StarterViews } from "./StarterViews";
import { ToolSettingsDialog } from "./ToolSettingsDialog";
import type { BoardActions } from "./ToolBlocks";
import "./toolBuild.css";

/** A tool just made from a request: where to put the cursor, what to ask for, and the views offered once the sample ran. */
export interface StarterHints {
  /** Changes each time a tool is made, so the first input is focused once per tool. */
  focusKey: number;
  /** Labels of the inputs to type before the sample can run; empty when it ran by itself. */
  askFor: string[];
  /** The views that fit the answer, with the one on the page; null until the sample has answered or after the block was edited. */
  views: { list: Suggestion[]; shown: number } | null;
}

interface Props {
  /** The tool being edited: the draft, or the saved tool when nothing was changed. */
  tool: Tool;
  /** Block to have selected when Build opens (from "Choose another request" on a card in Use mode). */
  initialSelectedId?: string | null;
  dirty: boolean;
  findRequest: RequestLookup;
  environments: Environment[];
  /** The Build mode session: sample input values and the answers of Run with sample. */
  state: SessionState;
  onChange: (tool: Tool) => void;
  onSave: () => void;
  onDiscard: () => void;
  onRunSample: (tool: Tool) => void;
  onStop: () => void;
  actions: Omit<BoardActions, "onRunKey">;
  starter?: StarterHints | null;
  onStarterView?: (index: number) => void;
  onStarterDismiss?: () => void;
  /** An empty page's "Start from a request". */
  onStartFromRequest?: (r: PickableRequest) => void;
}

/** How long the Undo toast stays after a block is deleted. */
const UNDO_MS = 6000;

/**
 * Build mode: a Calls list next to the block page. Edits go to a draft (see ToolsApp) and are kept by Save.
 * Run with sample runs the lookup with the sample inputs typed here, so every block fills with a real answer and
 * the Connect dialog can offer them to click.
 */
export function ToolBuild({ tool, initialSelectedId, dirty, findRequest, environments, state, onChange, onSave, onDiscard, onRunSample, onStop, actions, starter, onStarterView, onStarterDismiss, onStartFromRequest }: Props) {
  const [selected, setSelected] = useState<string | null>(initialSelectedId ?? null);
  const [connect, setConnect] = useState<ConnectTarget | null>(null);
  const [settings, setSettings] = useState<"inputs" | "settings" | null>(null);

  const blockers = saveBlockers(tool, findRequest);
  const counts = progressCounts(tool, state.results, state.sending);
  const hasAny = Object.keys(state.results).length > 0 || state.running;
  const shownInInputBlocks = new Set(tool.blocks.filter((b) => b.type === "input").map((b) => b.inputName));
  const barInputs = tool.inputs.filter((i) => !shownInInputBlocks.has(i.name));
  const run = () => onRunSample(tool);
  const boardActions: BoardActions = { ...actions, onRunKey: run };
  const noCalls = tool.calls.filter((c) => !c.write).length === 0;
  const sampleForm = useRef<HTMLFormElement>(null);
  const focusKey = starter?.focusKey;
  // A tool made from a request opens with the cursor in its first input, ready for a sample value.
  useEffect(() => {
    if (focusKey === undefined) return;
    sampleForm.current?.querySelector<HTMLElement>("input, select")?.focus();
  }, [focusKey]);
  const asking = !!starter && starter.askFor.length > 0 && !hasAny;

  // Deleting a block keeps one Undo slot (the last delete), in memory only. The toast's Undo button and Ctrl/Cmd+Z both use it.
  const toast = useToast();
  const undoRef = useRef<DeleteUndo | null>(null);
  const toolRef = useRef(tool);
  const onChangeRef = useRef(onChange);
  const dialogOpenRef = useRef(false);
  toolRef.current = tool;
  onChangeRef.current = onChange;
  dialogOpenRef.current = connect !== null || settings !== null;
  // A pending Undo belongs to one tool: another tool's blocks must never get it.
  useEffect(() => {
    undoRef.current = null;
  }, [tool.id]);
  const undoDelete = useCallback((expect?: DeleteUndo) => {
    const undo = undoRef.current;
    if (!undo || (expect && expect !== undo)) return;
    undoRef.current = null;
    onChangeRef.current({ ...toolRef.current, blocks: restoreDelete(toolRef.current.blocks, undo) });
    setSelected(undo.block.id);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!undoRef.current || dialogOpenRef.current || !isUndoShortcut(e)) return;
      e.preventDefault();
      undoDelete();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      undoRef.current = null;
    };
  }, [undoDelete]);
  const deleteWithUndo = (id: string) => {
    const undo = captureDelete(tool.blocks, id);
    onChange({ ...tool, blocks: deleteBlock(tool.blocks, id) });
    if (selected === id) setSelected(null);
    if (!undo) return;
    undoRef.current = undo;
    toast.show({
      message: `Deleted ${undo.block.title || blockLabel(undo.block.type)}`,
      ms: UNDO_MS,
      onUndo: () => undoDelete(undo),
      onExpire: () => {
        if (undoRef.current === undo) undoRef.current = null;
      },
    });
  };
  const setBlocks = (blocks: ToolBlock[]) => onChange({ ...tool, blocks });
  const addBlockOfType = (type: BlockType) => {
    const block = blankBlock(tool, type);
    onChange({ ...tool, blocks: addBlock(tool.blocks, block) });
    setSelected(block.id);
    setConnect({ blockId: block.id });
  };

  return (
    <main className="tool-main tool-build">
      <div className="tool-head build-head">
        <div className="tool-title">
          <h2>{tool.name || "(unnamed)"}</h2>
          {tool.description && <p className="muted small">{tool.description}</p>}
        </div>
        <div className="build-actions">
          {dirty && (
            <span className="build-dirty small" role="status">
              Unsaved changes
            </span>
          )}
          <button type="button" className="secondary" onClick={() => setSettings("settings")}>
            Settings
          </button>
          <button type="button" className="secondary" onClick={onDiscard} disabled={!dirty}>
            Discard
          </button>
          <button type="button" className={`secondary build-save ${dirty ? "dirty" : ""}`} onClick={onSave} disabled={!dirty || blockers.length > 0} title={blockers[0]?.message ?? (dirty ? "Keep this tool" : "Nothing to save")}>
            Save
          </button>
        </div>
      </div>
      {blockers.length > 0 && (
        <ul className="build-problems" role="alert">
          {blockers.map((p, i) => (
            <li key={i} className="tone-bad">
              {p.message} {p.code === "cycle" ? "This tool cannot be saved until that is fixed." : "Fix it to save."}
            </li>
          ))}
        </ul>
      )}
      <form
        ref={sampleForm}
        className="tool-inputs build-sample"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
        aria-label="Run with sample"
      >
        {barInputs.map((i) => (
          <InputControl key={i.name} input={i} value={state.inputs[i.name] ?? ""} onChange={(v) => actions.onInput(i.name, v)} onEnter={run} />
        ))}
        <button type="submit" className="send tool-lookup" disabled={state.running || blockers.length > 0 || noCalls} title={blockers[0]?.message ?? (noCalls ? "Add a lookup request first" : "Sends this tool's lookup requests with the sample values and fills every block")}>
          Run with sample
        </button>
        {state.running && (
          <button type="button" className="send cancel" onClick={onStop}>
            Stop
          </button>
        )}
        <span className="muted small build-sample-note" role="status">
          {asking && !state.running
            ? `Type ${starter.askFor.join(", ")}, then press Run with sample. This tool is not saved yet.`
            : state.running
            ? state.pending.length > 0
              ? "Waiting for you to pick a row in the table, or press Stop."
              : "Running…"
            : hasAny
              ? `${counts.done} of ${counts.total} calls done${state.stopped ? " · stopped" : ""}. Write calls are never sent from here.`
              : "Sample values are only for building. Nothing is saved with the tool."}
        </span>
      </form>
      {state.error && (
        <p className="tool-error tone-bad" role="alert">
          {state.error}
        </p>
      )}
      {starter?.views && onStarterView && onStarterDismiss && (
        <div className="starter-views-wrap">
          <StarterViews views={starter.views.list} shown={starter.views.shown} onChoose={onStarterView} onDismiss={onStarterDismiss} />
        </div>
      )}
      <div className="build-body">
        <CallsColumn
          tool={tool}
          findRequest={findRequest}
          results={state.results}
          onChange={onChange}
          onEditInputs={() => setSettings("inputs")}
          onFillIn={(callId) => setConnect({ callId })}
          onOpenRequest={actions.onOpenRequest}
        />
        <BlockPage
          tool={tool}
          state={state}
          findRequest={findRequest}
          actions={boardActions}
          selectedId={selected}
          onSelect={setSelected}
          onConnect={(id) => setConnect({ blockId: id })}
          onBlocks={setBlocks}
          onAdd={addBlockOfType}
          onDuplicate={(id) => onChange({ ...tool, blocks: duplicateBlock(tool.blocks, id, newId()) })}
          onDelete={deleteWithUndo}
          onStartFromRequest={onStartFromRequest}
        />
      </div>
      {connect && (
        <ConnectDialog
          tool={tool}
          target={connect}
          findRequest={findRequest}
          state={state}
          onRunSample={onRunSample}
          onStop={onStop}
          onCancel={() => setConnect(null)}
          onDone={(next) => {
            onChange(next);
            setConnect(null);
          }}
        />
      )}
      {settings && <ToolSettingsDialog tool={tool} environments={environments} focus={settings} onChange={onChange} onClose={() => setSettings(null)} />}
    </main>
  );
}
