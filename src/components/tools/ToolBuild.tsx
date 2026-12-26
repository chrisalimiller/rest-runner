import { Activity, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RequestLookup } from "../../lib/flows/flows";
import { newId } from "../../lib/ids";
import { addBlock, blankBlock, blockLabel, deleteBlock, duplicateBlock, saveBlockers } from "../../lib/tools/builder";
import { hasNewBlock, needsTabs } from "../../lib/tools/buildTabs";
import { inputChoices } from "../../lib/tools/engine";
import { captureDelete, isUndoShortcut, restoreDelete, type DeleteUndo } from "../../lib/tools/blockUndo";
import { isBlankTool } from "../../lib/tools/fromRequest";
import type { PickableRequest } from "../../lib/testing/requestSources";
import type { Suggestion } from "../../lib/tools/suggest";
import type { SessionState } from "../../lib/tools/session";
import type { BlockType, Tool, ToolBlock } from "../../lib/tools/types";
import { progressCounts } from "../../lib/tools/view";
import { useToast } from "../shell/Toast";
import { BlockPage } from "./BlockPage";
import { BuildBody, type BuildTab } from "./BuildBody";
import { CallsColumn } from "./CallsColumn";
import { ConnectDialog, type ConnectTarget } from "./ConnectDialog";
import { InputControl } from "./InputControl";
import { RunSampleButton, type SampleGuard } from "./RunSampleButton";
import { StarterViews } from "./StarterViews";
import { ToolSettingsDialog } from "./ToolSettingsDialog";
import type { BoardActions } from "./ToolBlocks";
import "./toolBuild.css";

export interface StarterHints {
  focusKey: number;
  askFor: string[];
  views: { list: Suggestion[]; shownIndex: number } | null;
}

interface Props {
  /** The tool being edited: the draft, or the saved tool when nothing was changed. */
  tool: Tool;
  /** Block to have selected when Build opens (from "Choose another request" on a card in Use mode). */
  initialSelectedId?: string | null;
  dirty: boolean;
  findRequest: RequestLookup;
  /** The Build mode session: sample input values and the answers of Run with sample. */
  state: SessionState;
  onChange: (tool: Tool) => void;
  onSave: () => void;
  onDiscard: () => void;
  onRunSample: (tool: Tool) => void;
  sampleGuard?: SampleGuard | null;
  sampleConfirmOpen?: boolean;
  blocked?: string;
  onStop: () => void;
  actions: Omit<BoardActions, "onRunKey">;
  starter?: StarterHints | null;
  onStarterView?: (index: number) => void;
  onStarterDismiss?: () => void;
  onStartFromRequest?: (r: PickableRequest) => void;
}

const UNDO_MS = 6000;

/** Below this window height, Build columns that would stack become tabs. */
const SHORT_WINDOW = "(max-height: 649px)";
/** The window width at which toolBuild.css stacks the columns. */
const NARROW_WINDOW = "(max-width: 1099px)";

/**
 * Build mode: a Calls list next to the block page. Edits go to a draft (see ToolsApp) and are kept by Save.
 * Run with sample runs the lookup with the sample inputs typed here, so every block fills with a real answer and
 * the Connect dialog can offer them to click.
 */
export function ToolBuild({ tool, initialSelectedId, dirty, findRequest, state, onChange, onSave, onDiscard, onRunSample, sampleGuard, sampleConfirmOpen, blocked, onStop, actions, starter, onStarterView, onStarterDismiss, onStartFromRequest }: Props) {
  const [selected, setSelected] = useState<string | null>(initialSelectedId ?? null);
  const [connect, setConnect] = useState<ConnectTarget | null>(null);
  const [settings, setSettings] = useState<"inputs" | "settings" | null>(null);
  // A blank tool's way to start is on the page.
  const [tab, setTab] = useState<BuildTab>(initialSelectedId || isBlankTool(tool) ? "page" : "calls");
  const [tabbed, setTabbed] = useState(false);
  const main = useRef<HTMLElement>(null);
  const focusedTab = useRef<BuildTab | null>(null);
  useLayoutEffect(() => {
    const short = window.matchMedia(SHORT_WINDOW);
    const narrow = window.matchMedia(NARROW_WINDOW);
    let was = false;
    const update = () => {
      const next = needsTabs({ shortWindow: short.matches, narrowWindow: narrow.matches, paneWidth: main.current!.clientWidth });
      if (next && !was) {
        // Chosen before the other column is hidden, which would drop its focus. A dialog hands focus back to where it was.
        const at = document.activeElement?.closest(".build-panel, [role=dialog]");
        const open = at?.matches("[role=dialog]") ? focusedTab.current : (at?.getAttribute("data-tab") as BuildTab | undefined);
        if (open) setTab(open);
      }
      was = next;
      setTabbed(next);
    };
    update();
    short.addEventListener("change", update);
    narrow.addEventListener("change", update);
    const pane = new ResizeObserver(update);
    pane.observe(main.current!);
    return () => {
      short.removeEventListener("change", update);
      narrow.removeEventListener("change", update);
      pane.disconnect();
    };
  }, []);
  // Show a block that arrives from elsewhere: Run with sample on a new starter, or Suggest views on a call.
  const shown = useRef(tool);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = tool;
    if (before.id === tool.id ? hasNewBlock(before.blocks, tool.blocks) : isBlankTool(tool)) setTab("page");
  }, [tool]);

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
  useEffect(() => {
    if (focusKey === undefined) return;
    sampleForm.current?.querySelector<HTMLElement>("input, select")?.focus();
  }, [focusKey]);
  const asking = !!starter && starter.askFor.length > 0 && !hasAny;

  const toast = useToast();
  const undoRef = useRef<DeleteUndo | null>(null);
  const toolRef = useRef(tool);
  const onChangeRef = useRef(onChange);
  const dialogOpenRef = useRef(false);
  toolRef.current = tool;
  onChangeRef.current = onChange;
  dialogOpenRef.current = connect !== null || settings !== null;
  useEffect(() => {
    undoRef.current = null;
  }, [tool.id]);
  const undoDelete = useCallback((expect?: DeleteUndo) => {
    const undo = undoRef.current;
    if (!undo || (expect && expect !== undo)) return;
    undoRef.current = null;
    onChangeRef.current({ ...toolRef.current, blocks: restoreDelete(toolRef.current.blocks, undo, toolRef.current.layout?.sections) });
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
    const sections = tool.layout?.sections;
    const undo = captureDelete(tool.blocks, id, sections);
    onChange({ ...tool, blocks: deleteBlock(tool.blocks, id, sections) });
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
  const addBlockOfType = (type: BlockType, sectionId?: string) => {
    const base = blankBlock(tool, type);
    const block: ToolBlock = sectionId ? { ...base, sectionId } : base;
    onChange({ ...tool, blocks: addBlock(tool.blocks, block, undefined, tool.layout?.sections) });
    setSelected(block.id);
    setConnect({ blockId: block.id });
  };

  return (
    <main
      ref={main}
      className="tool-main tool-build"
      onFocus={(e) => {
        const at = e.target.closest(".build-panel")?.getAttribute("data-tab") as BuildTab | undefined;
        if (at) focusedTab.current = at;
      }}
    >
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
          <InputControl key={i.name} input={i} value={state.inputs[i.name] ?? ""} onChange={(v) => actions.onInput(i.name, v)} onEnter={run} choices={inputChoices(i, state.results)} />
        ))}
        <RunSampleButton guard={sampleGuard} type="submit" className="send tool-lookup" disabled={!!blocked || state.running || blockers.length > 0 || noCalls} title={blocked ?? blockers[0]?.message ?? (noCalls ? "Add a lookup request first" : "Sends this tool's lookup requests with the sample values and fills every block")}>
          Run with sample
        </RunSampleButton>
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
          <StarterViews
            views={starter.views.list}
            shownIndex={starter.views.shownIndex}
            onChoose={(index) => {
              onStarterView(index);
              setTab("page");
            }}
            onDismiss={onStarterDismiss}
          />
        </div>
      )}
      <BuildBody
        tabbed={tabbed}
        tab={tab}
        onTab={setTab}
        calls={
          <CallsColumn
            tool={tool}
            findRequest={findRequest}
            results={state.results}
            onChange={onChange}
            onEditInputs={() => setSettings("inputs")}
            onFillIn={(callId) => setConnect({ callId })}
            onOpenRequest={actions.onOpenRequest}
          />
        }
        page={
          <BlockPage
            tool={tool}
            state={state}
            findRequest={findRequest}
            actions={boardActions}
            selectedId={selected}
            onSelect={setSelected}
            onConnect={(id) => setConnect({ blockId: id })}
            onBlocks={setBlocks}
            onTool={onChange}
            onAdd={addBlockOfType}
            onDuplicate={(id) => onChange({ ...tool, blocks: duplicateBlock(tool.blocks, id, newId(), tool.layout?.sections) })}
            onDelete={deleteWithUndo}
            onStartFromRequest={onStartFromRequest}
          />
        }
      />
      {connect && (
        <Activity mode={sampleConfirmOpen ? "hidden" : "visible"}>
          <ConnectDialog
            tool={tool}
            target={connect}
            findRequest={findRequest}
            state={state}
            blocked={blocked}
            sampleGuard={sampleGuard}
            onRunSample={onRunSample}
            onStop={onStop}
            onCancel={() => setConnect(null)}
            onDone={(next) => {
              onChange(next);
              setConnect(null);
            }}
          />
        </Activity>
      )}
      {settings && <ToolSettingsDialog tool={tool} focus={settings} onChange={onChange} onClose={() => setSettings(null)} />}
    </main>
  );
}
