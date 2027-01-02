import {
  applyEdgeChanges,
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type IsValidConnection,
  type Node,
  type NodeChange,
  type Viewport,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { LayoutGrid } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { addStepAfter, addStepFromPalette, newEdge, newNode, NODE_TYPE_LABELS, nodeLabel, outputIsFree, STEP_GROUPS } from "../../lib/flows/flows";
import { tidyFlow } from "../../lib/flows/layout";
import { addedNodePosition } from "../../lib/flows/nodePlacement";
import { flowNodeAccessibleName, type CanvasStatus } from "../../lib/flows/nodeAccessibility";
import { chooseView, FIT_PADDING, MIN_ZOOM, MINIMAP_MIN_WIDTH, READABLE_ZOOM, revealPan } from "../../lib/flows/view";
import { nodeDetail, type FlowItems } from "../../lib/flows/items";
import { MULTI_WIRE_OUTPUTS, NODE_OUTPUTS, type Flow, type FlowNode, type FlowNodeType, type FlowOutput } from "../../lib/flows/types";
import type { FlowProblem } from "../../lib/flows/validate";
import { StepPicker } from "./StepPicker";
import { CanvasActions, NoteNodeView, NoteTexts, StepNodeView, type StepData } from "./FlowNodeView";

/** The resolved theme, following data-theme on <html> (falls back to the system setting before it is set). */
function useResolvedColorMode(): "dark" | "light" {
  const read = (): "dark" | "light" => {
    const t = document.documentElement.dataset.theme;
    if (t === "light" || t === "dark") return t;
    return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
  };
  const [mode, setMode] = useState(read);
  useEffect(() => {
    const update = () => setMode(read());
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const mq = window.matchMedia?.("(prefers-color-scheme: light)");
    mq?.addEventListener("change", update);
    update();
    return () => {
      observer.disconnect();
      mq?.removeEventListener("change", update);
    };
  }, []);
  return mode;
}

const NODE_TYPES = { step: StepNodeView, note: NoteNodeView };

/** What each step type is for, shown as the palette tooltip. */
const HINTS: Record<FlowNodeType, string> = {
  start: "Where a run begins",
  schedule: "Run the flow on a timer while the app is open",
  "run-case": "One test case from a suite",
  "run-suite": "A whole suite, with its CSV",
  "run-request": "A saved request and its scripts",
  if: "Branch on a value or the last result",
  parallel: "Run several branches at the same time",
  join: "Wait for every parallel branch",
  loop: "Run steps once per CSV row",
  wait: "Pause for a set time",
  "set-var": "Set a flow variable",
  "end-row": "End a loop row as passed, failed or skipped",
  note: "Text to explain the flow",
};

export interface NodeRunState {
  status: CanvasStatus;
  runs: number;
  /** Run request steps: status code of the last response (null = none). */
  statusCode?: number | null;
}

interface Props {
  flow: Flow;
  items: FlowItems;
  problems: FlowProblem[];
  /** Status per node id from the live run or the run being viewed. */
  runState: Map<string, NodeRunState>;
  /** `group` merges a burst of the same edit (typing in a note) into one undo step. */
  onChange: (flow: Flow, group?: string) => void;
  onSelect: (nodeId: string | null) => void;
  /** The step whose settings are open. The canvas takes it when it comes on the page, and afterwards says it itself. */
  selectedId: string | null;
  /** Ask to select a node from outside (for example from the problems list). */
  focusNodeId: string | null;
  /** The request above is done, so it is not repeated when this flow is opened again. */
  onFocused: () => void;
  /** Wires the live run just took into a step that is running now. */
  animatedEdges?: Set<string>;
  /** Showing a past run: nothing can be moved, wired or changed. */
  readOnly: boolean;
  /** Changes each time the selection should be cleared from outside (settings panel closed). */
  deselectNonce: number;
  /** The environment selected in the app; a new Schedule step pins it. */
  environmentId: string | null;
}

type RFNode = Node<StepData>;

function toRFNode(flow: Flow, node: FlowNode, items: FlowItems, problems: FlowProblem[], run: NodeRunState | undefined, prev: RFNode | undefined): RFNode {
  const mine = problems.filter((p) => p.nodeId === node.id);
  const problem = mine.some((p) => p.level === "error") ? "error" : mine.length ? "warning" : undefined;
  const isNote = node.type === "note";
  const label = nodeLabel(node, items.suites, items.findRequest);
  return {
    ...(prev ?? {}),
    id: node.id,
    ariaLabel: flowNodeAccessibleName(node.type, label, run),
    type: isNote ? "note" : "step",
    position: prev?.dragging ? prev.position : node.position,
    ...(isNote ? { width: node.width, height: node.height, dragHandle: ".flow-note-grip", zIndex: -1 } : {}),
    data: {
      node,
      label,
      detail: nodeDetail(node, items),
      status: run?.status,
      runs: run?.runs,
      statusCode: run?.statusCode,
      problem,
      problemText: mine.map((p) => p.message).join("\n"),
      addable: NODE_OUTPUTS[node.type].filter((o) => outputIsFree(flow, node.id, o)),
      hintAdd: node.type === "start" && flow.nodes.every((n) => n.type === "start" || n.type === "note") && flow.edges.length === 0,
    },
  };
}

const EDGE_CLASS: Record<FlowOutput, string> = {
  next: "e-next",
  passed: "e-passed",
  failed: "e-failed",
  true: "e-true",
  false: "e-false",
  branches: "e-branches",
  row: "e-row",
  done: "e-next",
};

/**
 * Where each canvas was left, while its tab is open: another tab takes the editor off the page.
 * `held`: a person chose the view. `owed`: the open step had yet to come into view.
 */
const leftAt = new Map<string, { view: Viewport; held: boolean; owed: boolean; width: number; height: number }>();
/** Opened again, the flow is fitted. */
export const forgetCanvas = (flowId: string) => void leftAt.delete(flowId);

function Canvas({ flow, items, problems, runState, animatedEdges, onChange, onSelect, selectedId, focusNodeId, onFocused, readOnly, deselectNonce, environmentId }: Props) {
  const colorMode = useResolvedColorMode();
  const rf = useReactFlow();
  const wrapRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef(flow);
  flowRef.current = flow;
  const environmentIdRef = useRef(environmentId);
  environmentIdRef.current = environmentId;
  const [rfNodes, setRfNodes] = useState<RFNode[]>(() => flow.nodes.map((n) => ({ ...toRFNode(flow, n, items, problems, runState.get(n.id), undefined), selected: n.id === selectedId })));
  /** React Flow first says that nothing is selected, which would close the open step. */
  const restoring = useRef(!readOnly && flow.nodes.some((n) => n.id === selectedId));
  const rfNodesRef = useRef(rfNodes);
  rfNodesRef.current = rfNodes;
  const [left] = useState(() => leftAt.get(flow.id));
  const held = useRef(left?.held ?? false);
  /** Where a movement that is still going on will end. */
  const heading = useRef<Viewport | null>(null);
  const moveStart = useRef({ x: 0, y: 0, zoom: 1 });
  const hold = useCallback(() => {
    held.current = true;
  }, []);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [selectedEdges, setSelectedEdges] = useState<Set<string>>(new Set());
  // Closing the settings gives focus back to the step, and React Flow would centre one that is out of view. Only Tab may do that.
  const tabbing = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => (tabbing.current = e.key === "Tab");
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Rebuild canvas nodes from the flow, keeping what React Flow measured and selected.
  useEffect(() => {
    setRfNodes((prev) => {
      const byId = new Map(prev.map((n) => [n.id, n]));
      return flow.nodes.map((n) => toRFNode(flow, n, items, problems, runState.get(n.id), byId.get(n.id)));
    });
  }, [flow, items, problems, runState]);

  useEffect(() => {
    if (!focusNodeId) return;
    onFocused();
    setRfNodes((list) => list.map((n) => ({ ...n, selected: n.id === focusNodeId })));
    const n = flowRef.current.nodes.find((x) => x.id === focusNodeId);
    if (!n) return;
    held.current = true;
    rf.setCenter(n.position.x + 100, n.position.y + 40, { duration: 250, zoom: rf.getZoom() });
  }, [focusNodeId, onFocused, rf]);

  // Closing the settings panel clears the selection too, so clicking the same step opens it again.
  const deselected = useRef(deselectNonce);
  useEffect(() => {
    if (deselectNonce === deselected.current) return;
    deselected.current = deselectNonce;
    setRfNodes((list) => list.map((n) => (n.selected ? { ...n, selected: false } : n)));
    setSelectedEdges(new Set());
  }, [deselectNonce]);

  const edges: Edge[] = useMemo(
    () =>
      flow.edges.map((e) => ({
        id: e.id,
        source: e.source,
        sourceHandle: e.sourceHandle,
        target: e.target,
        targetHandle: "in",
        className: EDGE_CLASS[e.sourceHandle],
        selected: selectedEdges.has(e.id),
        animated: animatedEdges?.has(e.id) ?? false,
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
      })),
    [flow.edges, selectedEdges, animatedEdges],
  );

  const reveal = useCallback(
    (nodeId: string) => {
      const n = rf.getNode(nodeId);
      const wrap = wrapRef.current?.getBoundingClientRect();
      if (!n || !wrap) return;
      const { x, y, zoom } = rf.getViewport();
      const box = { x: n.position.x * zoom + x, y: n.position.y * zoom + y, width: (n.measured?.width ?? 220) * zoom, height: (n.measured?.height ?? 100) * zoom };
      const pan = revealPan(box, wrap);
      if (!pan.x && !pan.y) return;
      const to = { x: x + pan.x, y: y + pan.y, zoom };
      heading.current = to;
      void rf.setViewport(to, { duration: 250 }).then(() => {
        if (heading.current === to) heading.current = null;
      });
    },
    [rf],
  );

  /** Opens a flow readably: the whole flow when it fits at a readable zoom, otherwise zoom 1 on Start. */
  const showDefaultView = useCallback(
    (animate = false) => {
      const nodes = rf.getNodes().filter((n) => n.measured?.width);
      const wrap = wrapRef.current?.getBoundingClientRect();
      if (nodes.length === 0 || !wrap) return;
      const box = (list: typeof nodes) => rf.getNodesBounds(list);
      const start = nodes.find((n) => (n.data as StepData | undefined)?.node?.type === "start");
      const choice = chooseView(box(nodes), { width: wrap.width, height: wrap.height }, start ? box([start]) : null);
      const duration = animate ? 250 : 0;
      if (choice.kind === "fit") void rf.fitView({ padding: FIT_PADDING, minZoom: READABLE_ZOOM, maxZoom: 1, duration });
      else void rf.setCenter(choice.x, choice.y, { zoom: 1, duration });
    },
    [rf],
  );
  /** After React Flow has taken a new size. */
  const owed = useRef(0);
  const revealOpenStep = useCallback(
    (first?: () => void) => {
      cancelAnimationFrame(owed.current);
      owed.current = requestAnimationFrame(() => {
        owed.current = 0;
        first?.();
        const selected = rfNodesRef.current.filter((n) => n.selected);
        if (selected.length === 1 && !readOnly) reveal(selected[0].id);
      });
    },
    [readOnly, reveal],
  );
  const measured = useNodesInitialized();
  const opened = useRef(false);
  /** The size the view was last fitted to. Null: take the next one as it is, the view was put back for it. */
  const fittedSize = useRef<typeof size | null>(size);
  useEffect(() => {
    if (!measured || opened.current) return;
    opened.current = true;
    restoring.current = false;
    const now = wrapRef.current?.getBoundingClientRect();
    const asLeft = left?.width === now?.width && left?.height === now?.height;
    if (left && (left.held || asLeft)) {
      void rf.setViewport(left.view);
      fittedSize.current = null;
    } else showDefaultView();
    if (left && (left.owed || !asLeft)) revealOpenStep();
  }, [measured, showDefaultView, revealOpenStep, left, rf]);

  // Before the canvas is off the page and has no size any more.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    const { id } = flowRef.current;
    return () => {
      const { width, height } = el?.getBoundingClientRect() ?? { width: 0, height: 0 };
      if (opened.current && width > 0) leftAt.set(id, { view: heading.current ?? rf.getViewport(), held: held.current, owed: owed.current !== 0, width, height });
      cancelAnimationFrame(owed.current);
    };
  }, [rf]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const { width, height } = el.getBoundingClientRect();
      if (width > 0 && height > 0) setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (fittedSize.current === size || !opened.current) return;
    const asLeft = fittedSize.current === null && left?.width === size.width && left.height === size.height;
    fittedSize.current = size;
    if (asLeft) return;
    revealOpenStep(() => {
      if (!held.current) showDefaultView();
    });
  }, [size, showDefaultView, revealOpenStep, left]);

  /** Arranges the steps left to right. One undo step puts them back. */
  const tidy = useCallback(() => {
    const sizes = new Map(rf.getNodes().filter((n) => n.measured?.width).map((n) => [n.id, { width: n.measured!.width!, height: n.measured!.height! }]));
    onChange(tidyFlow(flowRef.current, sizes));
    held.current = false;
    requestAnimationFrame(() => showDefaultView(true));
  }, [rf, onChange, showDefaultView]);

  const update = useCallback((patch: (f: Flow) => Flow, group?: string) => onChange(patch(flowRef.current), group), [onChange]);

  const onNodesChange = useCallback(
    (changes: NodeChange<RFNode>[]) => {
      setRfNodes((list) => applyNodeChanges(changes, list));
      const moved = new Map<string, { x: number; y: number }>();
      const removed = new Set<string>();
      for (const c of changes) {
        if (c.type === "position" && c.position && c.dragging === false) moved.set(c.id, { x: Math.round(c.position.x), y: Math.round(c.position.y) });
        if (c.type === "remove") removed.add(c.id);
      }
      if (moved.size || removed.size) {
        update((f) => ({
          ...f,
          nodes: f.nodes.filter((n) => !removed.has(n.id)).map((n) => (moved.has(n.id) ? { ...n, position: moved.get(n.id)! } : n)),
          edges: f.edges.filter((e) => !removed.has(e.source) && !removed.has(e.target)),
        }));
      }
    },
    [update],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const removed = new Set(changes.filter((c) => c.type === "remove").map((c) => c.id));
      setSelectedEdges((sel) => {
        const next = applyEdgeChanges(changes, [...flowRef.current.edges].map((e) => ({ id: e.id, source: e.source, target: e.target, selected: sel.has(e.id) })));
        return new Set(next.filter((e) => e.selected).map((e) => e.id));
      });
      if (removed.size) update((f) => ({ ...f, edges: f.edges.filter((e) => !removed.has(e.id)) }));
    },
    [update],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.source || !c.target || !c.sourceHandle) return;
      const handle = c.sourceHandle as FlowOutput;
      // Most outputs have one wire, so a new wire from one replaces the old one. Parallel's "branches" takes many.
      const multi = MULTI_WIRE_OUTPUTS.includes(handle);
      update((f) => {
        if (multi && f.edges.some((e) => e.source === c.source && e.sourceHandle === handle && e.target === c.target)) return f;
        return {
          ...f,
          edges: [...f.edges.filter((e) => multi || !(e.source === c.source && e.sourceHandle === handle)), newEdge(c.source!, handle, c.target!)],
        };
      });
    },
    [update],
  );

  const isValidConnection: IsValidConnection = useCallback((c) => {
    if (c.source === c.target) return false;
    const target = flowRef.current.nodes.find((n) => n.id === c.target);
    return !!target && target.type !== "start" && target.type !== "note";
  }, []);

  const selectNew = useCallback(
    (id: string) => {
      setRfNodes((list) => list.map((n) => ({ ...n, selected: false })));
      onSelect(id);
      requestAnimationFrame(() => setRfNodes((list) => list.map((n) => ({ ...n, selected: n.id === id }))));
      // Bring the new step into view when it landed off screen (after the flow has re-rendered).
      requestAnimationFrame(() => reveal(id));
    },
    [onSelect, reveal],
  );

  const placeNew = useCallback((next: Flow, node: FlowNode) => {
    const measured = new Map(rfNodesRef.current.map((n) => [n.id, n.measured]));
    const position = addedNodePosition(node, flowRef.current.nodes, measured);
    onChange({ ...next, nodes: next.nodes.map((n) => n.id === node.id ? { ...n, position } : n) });
    selectNew(node.id);
  }, [onChange, selectNew]);

  const addNode = useCallback((type: FlowNodeType, screen: { x: number; y: number }) => {
    const node = newNode(type, rf.screenToFlowPosition(screen), environmentIdRef.current);
    const flow = flowRef.current;
    placeNew({ ...flow, nodes: [...flow.nodes, node] }, node);
  }, [rf, placeNew]);

  /** Palette click: next to the selected step (or the last one), wired from its first free output. */
  const addFromPalette = useCallback(
    (type: FlowNodeType) => {
      const selectedId = rfNodesRef.current.find((n) => n.selected)?.id ?? null;
      const { flow: next, node } = addStepFromPalette(flowRef.current, selectedId, type, environmentIdRef.current);
      if (!node) return;
      placeNew(next, node);
    },
    [placeNew],
  );

  const [picker, setPicker] = useState<{ nodeId: string; output: FlowOutput; x: number; y: number } | null>(null);
  const pickStep = (type: FlowNodeType) => {
    if (!picker) return;
    const { flow: next, node } = addStepAfter(flowRef.current, picker.nodeId, picker.output, type, environmentIdRef.current);
    setPicker(null);
    if (!node) return;
    placeNew(next, node);
  };

  // Dragging from the palette uses pointer events rather than HTML drag and drop,
  // which the desktop window can intercept for file drops.
  const [ghost, setGhost] = useState<{ type: FlowNodeType; x: number; y: number; moved: boolean } | null>(null);
  const dragging = ghost !== null;
  const ghostRef = useRef(ghost);
  ghostRef.current = ghost;
  useEffect(() => {
    if (!dragging) return;
    const start = { x: ghostRef.current!.x, y: ghostRef.current!.y };
    const onMove = (e: PointerEvent) => {
      setGhost((g) => (g ? { ...g, x: e.clientX, y: e.clientY, moved: g.moved || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4 } : g));
    };
    const onUp = (e: PointerEvent) => {
      const g = ghostRef.current;
      setGhost(null);
      if (!g) return;
      const moved = g.moved || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4;
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!moved) addFromPalette(g.type);
      else if (rect && e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) addNode(g.type, { x: e.clientX - 20, y: e.clientY - 16 });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragging, addNode, addFromPalette]);

  const actions = useMemo(
    () => ({
      readOnly,
      onAdd: (nodeId: string, output: FlowOutput, anchor: { x: number; y: number }) => setPicker({ nodeId, output, ...anchor }),
      onNoteText: (id: string, text: string) => update((f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === id && n.type === "note" ? { ...n, text } : n)) }), `note:${id}`),
      onNoteResize: (id: string, width: number, height: number) =>
        update((f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === id && n.type === "note" ? { ...n, width, height } : n)) })),
    }),
    [update, readOnly],
  );
  const noteTexts = useMemo(() => new Map(flow.nodes.flatMap((n) => (n.type === "note" ? [[n.id, n.text] as const] : []))), [flow.nodes]);

  return (
    <div className="flow-canvas-wrap">
      <div className="flow-palette border-r border-border bg-card/80" role="toolbar" aria-label="Add a step" aria-orientation="vertical" hidden={readOnly}>
        {STEP_GROUPS.map((g) => (
          <div key={g.label} className="palette-group" role="group" aria-label={g.label}>
            <div className="palette-group-title text-xs font-medium text-muted-foreground">{g.label}</div>
            {g.types.map((type) => (
              <Tooltip key={type}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={cn(
                      "palette-item flex h-auto w-full cursor-pointer items-center justify-start gap-2 rounded-md border border-transparent px-2 py-1.5 text-left text-[12px] font-normal text-foreground transition-colors hover:border-border/80 hover:bg-accent",
                      `type-${type}`,
                    )}
                    title={`${HINTS[type]}. Click to add next to the selected step, or drag onto the Map.`}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.preventDefault();
                      setGhost({ type, x: e.clientX, y: e.clientY, moved: false });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        addFromPalette(type);
                      }
                    }}
                  >
                    <span className="palette-swatch" aria-hidden />
                    {NODE_TYPE_LABELS[type]}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right" className="text-[11px]">
                  {HINTS[type]}
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
        ))}
      </div>
      <div
        className="flow-canvas"
        ref={wrapRef}
        // The minimap moves the view without saying so, unlike a drag or wheel on the canvas.
        onPointerDownCapture={(e) => (e.target as Element).closest(".react-flow__minimap") && hold()}
        onWheelCapture={(e) => (e.target as Element).closest(".react-flow__minimap") && hold()}
        onFocusCapture={(e) => !tabbing.current && e.target.classList.contains("react-flow__node") && e.stopPropagation()}
        // A mouse click reveals through onNodeClick; this is the same for a step opened with the keyboard.
        onKeyDown={(e) => {
          const step = e.target as HTMLElement;
          if ((e.key === "Enter" || e.key === " ") && !readOnly && step.classList.contains("react-flow__node")) reveal(step.dataset.id!);
        }}
      >
        <CanvasActions.Provider value={actions}>
          <NoteTexts.Provider value={noteTexts}>
            <ReactFlow
              nodes={rfNodes}
              edges={edges}
              nodeTypes={NODE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              isValidConnection={isValidConnection}
              // Fires on renders too, so it must not move the view.
              onSelectionChange={({ nodes }) => {
                if (restoring.current && nodes.length === 0) return;
                restoring.current = false;
                onSelect(nodes.length === 1 ? nodes[0].id : null);
              }}
              onNodeClick={(_e, n) => !readOnly && reveal(n.id)}
              // A click may slip a few pixels and still be a click.
              nodeClickDistance={3}
              nodeDragThreshold={3}
              // Only a person's pan or zoom comes with an event. A pointer that slips a pixel or two during a click is not a pan.
              onMoveStart={(_event, view) => (moveStart.current = view)}
              onMove={(event, view) => {
                const from = moveStart.current;
                if (event && (view.zoom !== from.zoom || Math.hypot(view.x - from.x, view.y - from.y) > 3)) hold();
              }}
              deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
              nodesDraggable={!readOnly}
              nodesConnectable={!readOnly}
              colorMode={colorMode}
              minZoom={MIN_ZOOM}
              maxZoom={2}
            >
              <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
              <Controls
                showInteractive={false}
                onZoomIn={hold}
                onZoomOut={hold}
                onFitView={() => {
                  held.current = false;
                  showDefaultView(true);
                }}
              />
              {!readOnly && flow.nodes.length > 1 && (
                <Panel position="top-right">
                  <Button variant="secondary" size="sm" className="tidy-btn gap-1.5" onClick={tidy} title="Arrange the steps left to right. You can undo it.">
                    <LayoutGrid className="size-3.5" />
                    Tidy layout
                  </Button>
                </Panel>
              )}
              {size.width >= MINIMAP_MIN_WIDTH && <MiniMap pannable zoomable className="flow-minimap" style={{ width: 150, height: 96 }} nodeBorderRadius={4} />}
            </ReactFlow>
          </NoteTexts.Provider>
        </CanvasActions.Provider>
        {!readOnly && flow.nodes.length === 1 && flow.nodes[0].type === "start" && flow.edges.length === 0 && (
          <p className="flow-canvas-hint muted">Add a Run step after Start: click the + next to it.</p>
        )}
        {flow.nodes.length === 0 && <p className="flow-canvas-empty muted">Add a Start node from the panel on the left, then the steps to run after it.</p>}
      </div>
      {picker && <StepPicker anchor={picker} onPick={pickStep} onClose={() => setPicker(null)} />}
      {ghost?.moved && (
        <div className={`palette-ghost type-${ghost.type}`} style={{ left: ghost.x, top: ghost.y }} aria-hidden>
          {NODE_TYPE_LABELS[ghost.type]}
        </div>
      )}
    </div>
  );
}

/** The flow editor canvas with its node palette. */
export function FlowCanvas(props: Props) {
  return (
    <ReactFlowProvider key={props.flow.id}>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
