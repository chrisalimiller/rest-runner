import { memo, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, Search } from "lucide-react";
import { locate } from "../../lib/collections";
import type { Environment } from "../../lib/environments";
import { editFlow, forgetStepForms } from "../../lib/flows/flowView";
import type { Flow, FlowEdge, FlowNode } from "../../lib/flows/types";
import { whyNotDeletable } from "../../lib/library/itemActions";
import { libraryStore, type LibraryState } from "../../lib/library/libraryStore";
import { navigate } from "../../lib/library/navigate";
import { rowKey } from "../../lib/library/libraryTree";
import { expand } from "../../lib/library/treeView";
import {
  addRequestToFlow,
  addRequestToSuite,
  addRequestToTool,
  createFlowWithRequest,
  createSuiteWithRequest,
  createToolWithRequest,
  flowPlaces,
  removeAddedCall,
  removeAddedCase,
  removeAddedFlowStep,
  type FlowPlace,
  type FlowPlaces,
} from "../../lib/library/useIn";
import { requestFinder, resolveSuites } from "../../lib/testing/caseRequest";
import { changeTools, forgetTool, isToolDirty, patchTool, savedTool, toolViews } from "../../lib/tools/toolView";
import type { RequestDef } from "../../lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { FlowsIcon, TestingIcon, ToolsIcon } from "../shell/Icons";
import { useToast } from "../shell/Toast";
import "./whereUsed.css";

const stepText = (node: FlowNode) => JSON.stringify({ ...node, position: null });
const wireText = (wires: readonly FlowEdge[]) => JSON.stringify(wires.map((w) => `${w.source} ${w.sourceHandle} ${w.target}`).sort());

interface Props {
  /** Id of the saved request or example. */
  requestId: string;
  /** Whether this id is an example (for navigating back on Undo). */
  isExample: boolean;
  /** Project where the saved request lives, used for new items. */
  projectId?: string;
  activeEnv: Environment | null;
}

function savedRequestDef(requestId: string): RequestDef | null {
  const found = locate(libraryStore.get().collections, requestId);
  if (found?.kind === "request") return found.node.request;
  if (found?.kind === "example") return found.example.request;
  return null;
}

/**
 * "+ Use this request in..." button and popover: adds the saved request to a new or existing suite
 * (as a linked case), flow (at the end or after a chosen step when readable as steps), or tool (as a call),
 * opens the destination, and offers Undo in a toast.
 */
export const UseIn = memo(function UseIn({ requestId, isExample, projectId, activeEnv }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pickFlow, setPickFlow] = useState<({ flow: Flow } & FlowPlaces) | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const library = useSyncExternalStore(libraryStore.subscribe, libraryStore.get);
  const toast = useToast();

  const close = (restoreFocus = false) => {
    setOpen(false);
    setQuery("");
    setPickFlow(null);
    if (restoreFocus) window.setTimeout(() => triggerRef.current?.focus(), 0);
  };

  const projectNames = useMemo(() => new Map(library.projects.map((p) => [p.id, p.name])), [library.projects]);
  const showProjects = library.projects.length > 1;
  const q = query.trim().toLowerCase();
  const matches = (name: string, proj?: string) => !q || name.toLowerCase().includes(q) || (proj ? proj.toLowerCase().includes(q) : false);

  const suites = useMemo(
    () => library.suites.filter((s) => matches(s.name, s.projectId ? projectNames.get(s.projectId) : undefined)),
    [library.suites, projectNames, q],
  );
  const flows = useMemo(
    () => library.flows.filter((f) => matches(f.name, f.projectId ? projectNames.get(f.projectId) : undefined)),
    [library.flows, projectNames, q],
  );
  const tools = useMemo(
    () => library.tools.filter((t) => matches(t.name, t.projectId ? projectNames.get(t.projectId) : undefined)),
    [library.tools, projectNames, q],
  );
  const showSearch = library.suites.length + library.flows.length + library.tools.length >= 4;

  const backTarget = () => navigate({ kind: isExample ? "example" : "request", id: requestId });

  const undoNew = (list: "suites" | "flows" | "tools", added: LibraryState[typeof list][number]) => {
    const current = libraryStore.get()[list].find((item) => item.id === added.id);
    if (!current) return;
    const kind = list === "suites" ? "suite" : list === "flows" ? "flow" : "tool";
    if (current !== added || (kind === "tool" && (isToolDirty(added.id) || toolViews.get(added.id).recents.length > 0))) {
      toast.show({ message: `Kept "${current.name}" because it changed after it was created.` });
      return;
    }
    const busy = whyNotDeletable(kind, added.id);
    if (busy) {
      toast.show({ message: `Could not undo creating "${current.name}". ${busy}.` });
      return false;
    }
    const remove = (now: LibraryState) => ({ ...now, [list]: now[list].filter((item) => item.id !== added.id) });
    const options = { onlyIfStored: true };
    const stored = kind === "tool" ? changeTools(remove, options) : libraryStore.update(remove, options).stored;
    if (!stored) {
      toast.show({ message: `Could not undo creating "${current.name}": local storage is full.` });
      return false;
    }
    if (kind === "tool") forgetTool(added.id)(false);
    backTarget();
  };

  const addToNewSuite = () => {
    const def = savedRequestDef(requestId);
    if (!def) return;
    const now = libraryStore.get();
    const { suite, testCase } = createSuiteWithRequest(def, requestId, now.suites.map((s) => s.name), projectId);
    const { stored } = libraryStore.update((cur) => ({ ...cur, suites: [...cur.suites, suite] }), { onlyIfStored: true });
    close(false);
    if (!stored) return toast.show({ message: "Could not create the suite: local storage is full." });
    if (suite.projectId) expand(rowKey("project", suite.projectId));
    navigate({ kind: "suite", id: suite.id, caseId: testCase.id });
    const added = libraryStore.get().suites.find((s) => s.id === suite.id) ?? suite;
    toast.show({
      message: `Added "${def.name || "Untitled request"}" to new suite "${suite.name}"`,
      onUndo: () => undoNew("suites", added),
    });
  };

  const addToExistingSuite = (suiteId: string) => {
    const def = savedRequestDef(requestId);
    const target = libraryStore.get().suites.find((s) => s.id === suiteId);
    if (!def || !target) return;
    const { suite, testCase } = addRequestToSuite(target, def, requestId);
    const { stored } = libraryStore.update(
      (cur) => ({ ...cur, suites: cur.suites.map((s) => (s.id === suiteId ? suite : s)) }),
      { onlyIfStored: true },
    );
    close(false);
    if (!stored) return toast.show({ message: `Could not add to "${target.name}": local storage is full.` });
    navigate({ kind: "suite", id: suiteId, caseId: testCase.id });
    toast.show({
      message: `Added "${def.name || "Untitled request"}" to suite "${target.name}"`,
      onUndo: () => {
        const added = libraryStore.get().suites.find((s) => s.id === suiteId)?.cases.find((c) => c.id === testCase.id);
        if (!added) return;
        if (JSON.stringify({ ...testCase, ...added }) !== JSON.stringify(testCase)) {
          toast.show({ message: `Kept the case "${added.name}" because it was edited since it was added.` });
          return;
        }
        const { stored } = libraryStore.update(
          (cur) => ({ ...cur, suites: cur.suites.map((s) => (s.id === suiteId ? removeAddedCase(s, testCase.id) : s)) }),
          { onlyIfStored: true },
        );
        if (!stored) {
          toast.show({ message: "Could not undo adding to the suite: local storage is full." });
          return false;
        }
      },
    });
  };

  const addToNewFlow = () => {
    const def = savedRequestDef(requestId);
    if (!def) return;
    const now = libraryStore.get();
    const { flow, node } = createFlowWithRequest(def, requestId, now.flows.map((f) => f.name), projectId);
    const { stored } = libraryStore.update((cur) => ({ ...cur, flows: [...cur.flows, flow] }), { onlyIfStored: true });
    close(false);
    if (!stored) return toast.show({ message: "Could not create the flow: local storage is full." });
    if (flow.projectId) expand(rowKey("project", flow.projectId));
    navigate({ kind: "flow", id: flow.id, nodeId: node.id });
    const added = libraryStore.get().flows.find((f) => f.id === flow.id) ?? flow;
    toast.show({
      message: `Added "${def.name || "Untitled request"}" to new flow "${flow.name}"`,
      onUndo: () => undoNew("flows", added),
    });
  };

  const commitToFlow = (flowId: string, place: FlowPlace) => {
    const def = savedRequestDef(requestId);
    const before = libraryStore.get().flows.find((f) => f.id === flowId);
    if (!def || !before) return;
    const made = addRequestToFlow(before, requestId, place);
    if (!made) {
      close(true);
      return toast.show({ message: `"${before.name || "(unnamed)"}" has changed. Choose the place again.` });
    }
    const { flow: next, node } = made;
    const stored = editFlow(next, undefined, { onlyIfStored: true });
    close(!stored);
    if (!stored) return toast.show({ message: `Could not add to "${before.name || "(unnamed)"}": local storage is full.` });
    const added = next.nodes.find((n) => n.id === node.id);
    const addedWires = next.edges.filter((e) => e.source === node.id || e.target === node.id);
    navigate({ kind: "flow", id: flowId, nodeId: node.id });
    toast.show({
      message: `Added "${def.name || "Untitled request"}" to flow "${before.name || "(unnamed)"}"`,
      onUndo: () => {
        const cur = libraryStore.get().flows.find((f) => f.id === flowId);
        const step = cur?.nodes.find((n) => n.id === node.id);
        if (!cur || !step) return;
        const wires = cur.edges.filter((e) => e.source === node.id || e.target === node.id);
        // By value: an edit elsewhere in Steps may write the flow anew, and tidying moves steps.
        if (stepText(step) !== stepText(added!) || wireText(wires) !== wireText(addedWires)) {
          toast.show({ message: "Kept the flow step because it or its wires changed after it was added." });
          return;
        }
        const undone = cur === next ? before : removeAddedFlowStep(cur, node.id);
        if (!editFlow(undone, undefined, { onlyIfStored: true })) {
          toast.show({ message: "Could not undo adding to the flow: local storage is full." });
          return false;
        }
        forgetStepForms(flowId, node.id);
      },
    });
  };

  const chooseFlow = (flow: Flow) => {
    const now = libraryStore.get();
    const resolved = resolveSuites(now.suites, now.collections);
    const find = requestFinder(now.collections);
    const places = flowPlaces(flow, resolved, find);
    // With one place only there is nothing to ask.
    if (places.end && places.steps.length === 0) commitToFlow(flow.id, places.end);
    else setPickFlow({ flow, ...places });
  };

  const addToNewTool = () => {
    const def = savedRequestDef(requestId);
    if (!def) return;
    const now = libraryStore.get();
    const { tool } = createToolWithRequest(def, requestId, activeEnv, now.tools.map((t) => t.name), projectId);
    const stored = changeTools((cur) => ({ ...cur, tools: [...cur.tools, tool] }), { onlyIfStored: true });
    close(false);
    if (!stored) return toast.show({ message: "Could not create the tool: local storage is full." });
    if (tool.projectId) expand(rowKey("project", tool.projectId));
    toolViews.set(tool.id, { revealCall: tool.calls[0].id });
    navigate({ kind: "tool", id: tool.id, editing: true });
    const added = libraryStore.get().tools.find((t) => t.id === tool.id) ?? tool;
    toast.show({
      message: `Added "${def.name || "Untitled request"}" to new tool "${tool.name}"`,
      onUndo: () => undoNew("tools", added),
    });
  };

  const addToExistingTool = (toolId: string) => {
    const def = savedRequestDef(requestId);
    const target = libraryStore.get().tools.find((t) => t.id === toolId);
    if (!def || !target) return;
    const { call } = addRequestToTool(target, def, requestId);
    const stored = patchTool(toolId, (t) => ({ ...t, calls: [...t.calls, call] }), { onlyIfStored: true });
    close(!stored);
    if (!stored) return toast.show({ message: `Could not add to "${target.name || "(unnamed)"}": local storage is full.` });
    toolViews.set(toolId, { revealCall: call.id });
    navigate({ kind: "tool", id: toolId, editing: true });
    toast.show({
      message: `Added "${def.name || "Untitled request"}" to tool "${target.name || "(unnamed)"}"`,
      onUndo: () => {
        const changed = [savedTool(toolId), toolViews.get(toolId).draft].some((tool) => {
          if (!tool) return false;
          const added = tool.calls.find((c) => c.id === call.id);
          if (!added) return false;
          if (JSON.stringify({ ...call, ...added }) !== JSON.stringify(call)) return true;
          const undone = removeAddedCall(tool, call.id);
          return undone.blocks.some((block, i) => block !== tool.blocks[i]) || undone.calls.some((c) => !tool.calls.includes(c));
        });
        if (changed) {
          toast.show({ message: "Kept the tool call because it was edited or used by other parts of the tool." });
          return;
        }
        if (!patchTool(toolId, (t) => removeAddedCall(t, call.id), { onlyIfStored: true })) {
          toast.show({ message: "Could not undo adding to the tool: local storage is full." });
          return false;
        }
      },
    });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Tab") {
      close(false);
      return;
    }
    const buttons = [...(panelRef.current?.querySelectorAll<HTMLButtonElement>(".use-in-list button:not(:disabled)") ?? [])];
    if (buttons.length === 0) return;
    const active = document.activeElement as HTMLElement | null;
    if (active?.tagName === "INPUT") {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        buttons[0]?.focus();
      }
      return;
    }
    const i = buttons.indexOf(active as HTMLButtonElement);
    let to = -1;
    if (e.key === "ArrowDown") to = (i + 1) % buttons.length;
    else if (e.key === "ArrowUp") to = (i - 1 + buttons.length) % buttons.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = buttons.length - 1;
    if (to >= 0) {
      e.preventDefault();
      buttons[to]?.focus();
    }
  };

  const hasMatches = !q || suites.length > 0 || flows.length > 0 || tools.length > 0;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) close(false);
        else setOpen(true);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          size="xs"
          className="use-in-btn gap-1 text-muted-foreground hover:text-foreground"
          title="Add this saved request to a suite, flow or tool"
        >
          + Use this request in…
          <ChevronDown className="size-3" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={panelRef}
        align="end"
        sideOffset={4}
        className="w-[min(320px,calc(100vw-24px))] max-h-[min(400px,calc(100vh-72px))] p-1.5 flex flex-col gap-1"
        aria-label="Use this request in"
        onEscapeKeyDown={(e) => {
          if (pickFlow) {
            e.preventDefault();
            setPickFlow(null);
          }
        }}
        onKeyDown={onKeyDown}
      >
        {pickFlow ? (
          <>
            <div className="flex items-center gap-2 px-1 pb-1.5 border-b border-border/70">
              <Button type="button" variant="ghost" size="xs" className="h-6 px-1.5 gap-1" onClick={() => setPickFlow(null)}>
                <ArrowLeft className="size-3" aria-hidden /> Back
              </Button>
              <span className="flex-1 min-w-0 truncate text-xs font-semibold text-foreground" title={pickFlow.flow.name}>
                {pickFlow.flow.name || "(unnamed flow)"}
              </span>
            </div>
            <div className="use-in-list">
              {pickFlow.end && (
                <Button variant="ghost" size="sm" className="use-in-item use-in-item-new h-auto w-full justify-start font-medium" onClick={() => commitToFlow(pickFlow.flow.id, pickFlow.end!)}>
                  <span className="use-in-item-name">At the end</span>
                </Button>
              )}
              {pickFlow.steps.map((s) => (
                <Button key={s.nodeId} variant="ghost" size="sm" className="use-in-item h-auto w-full justify-start font-normal" onClick={() => commitToFlow(pickFlow.flow.id, { after: s.nodeId })}>
                  <span className="use-in-item-name" title={`After step ${s.stepNumber}: ${s.label}`}>
                    After step {s.stepNumber}: {s.label}
                  </span>
                </Button>
              ))}
              {!pickFlow.end && pickFlow.steps.length === 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="use-in-item h-auto w-full justify-start font-normal"
                  onClick={() => {
                    close(false);
                    navigate({ kind: "flow", id: pickFlow.flow.id });
                  }}
                >
                  <span className="use-in-item-name">Open the Map to place it yourself</span>
                </Button>
              )}
            </div>
          </>
        ) : (
          <>
            {showSearch && (
              <div className="relative flex items-center px-1 pb-0.5">
                <Search className="pointer-events-none absolute left-3 size-3.5 text-muted-foreground" aria-hidden />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter suites, flows and tools"
                  aria-label="Filter suites, flows and tools"
                  spellCheck={false}
                  className="h-7 pl-7 text-xs"
                />
              </div>
            )}
            <div className="use-in-list">
              {!hasMatches ? (
                <p className="py-2 px-2 text-xs text-muted-foreground">Nothing matches.</p>
              ) : (
                <>
                  <div className="use-in-group">
                    <div className="use-in-group-head">
                      <TestingIcon size={13} /> Suites
                    </div>
                    {!q && (
                      <Button variant="ghost" size="sm" className="use-in-item use-in-item-new h-auto w-full justify-start font-medium" onClick={addToNewSuite}>
                        <span className="use-in-item-name">+ New suite</span>
                      </Button>
                    )}
                    {suites.map((s) => {
                      const proj = showProjects && s.projectId ? projectNames.get(s.projectId) : undefined;
                      return (
                        <Button key={s.id} variant="ghost" size="sm" className="use-in-item h-auto w-full justify-start font-normal" onClick={() => addToExistingSuite(s.id)}>
                          <span className="use-in-item-name" title={s.name}>
                            {s.name || "(unnamed suite)"}
                          </span>
                          {proj && <span className="use-in-item-meta" title={proj}>{proj}</span>}
                        </Button>
                      );
                    })}
                  </div>

                  <Separator className="my-1" />

                  <div className="use-in-group">
                    <div className="use-in-group-head">
                      <FlowsIcon size={13} /> Flows
                    </div>
                    {!q && (
                      <Button variant="ghost" size="sm" className="use-in-item use-in-item-new h-auto w-full justify-start font-medium" onClick={addToNewFlow}>
                        <span className="use-in-item-name">+ New flow</span>
                      </Button>
                    )}
                    {flows.map((f) => {
                      const proj = showProjects && f.projectId ? projectNames.get(f.projectId) : undefined;
                      const hasSteps = f.nodes.some((n) => n.type !== "start" && n.type !== "schedule" && n.type !== "note");
                      return (
                        <Button key={f.id} variant="ghost" size="sm" className="use-in-item h-auto w-full justify-start font-normal" onClick={() => chooseFlow(f)}>
                          <span className="use-in-item-name" title={f.name}>
                            {f.name || "(unnamed flow)"}
                          </span>
                          {proj && <span className="use-in-item-meta" title={proj}>{proj}</span>}
                          {hasSteps && <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />}
                        </Button>
                      );
                    })}
                  </div>

                  <Separator className="my-1" />

                  <div className="use-in-group">
                    <div className="use-in-group-head">
                      <ToolsIcon size={13} /> Tools
                    </div>
                    {!q && (
                      <Button variant="ghost" size="sm" className="use-in-item use-in-item-new h-auto w-full justify-start font-medium" onClick={addToNewTool}>
                        <span className="use-in-item-name">+ New tool</span>
                      </Button>
                    )}
                    {tools.map((t) => {
                      const proj = showProjects && t.projectId ? projectNames.get(t.projectId) : undefined;
                      return (
                        <Button key={t.id} variant="ghost" size="sm" className="use-in-item h-auto w-full justify-start font-normal" onClick={() => addToExistingTool(t.id)}>
                          <span className="use-in-item-name" title={t.name}>
                            {t.name || "(unnamed tool)"}
                          </span>
                          {proj && <span className="use-in-item-meta" title={proj}>{proj}</span>}
                        </Button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
});
