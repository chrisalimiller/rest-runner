import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { guardStyle, type Environment } from "../../lib/environments";
import type { RunEnvironment } from "../../lib/runEnvironment";
import { RunEnvironmentLabel } from "../RunEnvironmentLabel";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { parseCsv } from "../../lib/csv";
import type { Vars } from "../../lib/template";
import { caseDiscLabel, checkCounts, failureLine, latestCaseResult, type TryResult } from "../../lib/testing/caseStatus";
import { listPickableRequests, type PickableRequest } from "../../lib/testing/requestSources";
import { caseTally, runningLabel, type CaseTally } from "../../lib/testing/progress";
import { duplicateCase, linkCaseTo, PART_NAMES } from "../../lib/testing/caseRequest";
import type { RequestPart } from "../../lib/testing/requestSame";
import { newTestCase } from "../../lib/testing/suites";
import type { TestRun } from "../../lib/testing/testRun";
import type { CaseResult, RunMode, SavedCase, SavedSuite, TestCase, TestSuite } from "../../lib/testing/types";
import { detectVarSets } from "../../lib/testing/varsDetect";
import { WithPlaceholders } from "../request/RequestEditor";
import { CheckIcon, CopyIcon, ClockIcon, CrossIcon, PlayFilledIcon, SlidersIcon, TrashIcon, ChevronDownIcon, ArrowRightIcon, RetryIcon } from "../shell/Icons";
import { OverflowMenu } from "../shell/OverflowMenu";
import { useToast } from "../shell/Toast";
import { reinsert } from "../../lib/listUndo";
import { dropIndex, moveItem, reorderAnnouncement } from "../../lib/reorder";
import { flowsUsing, usedByLabel } from "../../lib/flows/usedBy";
import { holdDeleted } from "../../lib/library/deleted";
import { resetCase } from "../../lib/library/resetCase";
import { libraryStore, updateList, useLibrary } from "../../lib/library/libraryStore";
import type { Flow } from "../../lib/flows/types";
import { caseRuns, splitCases, type CaseSlot } from "../../lib/testing/plan";
import { CaseEditor } from "./CaseEditor";
import { RequestPicker } from "./RequestPicker";
import { playFlip, prefersReducedMotion, snapshotRects, type Rects } from "../../lib/flip";
import { useKeptScroll } from "../useKeptScroll";
import "../reorderMotion.css";

const MODE_LABELS: Record<RunMode, string> = {
  sequential: "Sequential",
  "parallel-iterations": "Iterations in parallel",
  "parallel-cases": "Cases in parallel",
};

interface Props {
  suite: TestSuite;
  saved: SavedSuite;
  onChange: (suite: TestSuite) => void;
  onOpenRequest: (id: string) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  /** Opens (or makes) the flow that runs this suite on a schedule. */
  onSchedule: () => void;
  openCaseId: string | null;
  onOpenCase: (id: string | null) => void;
  onOpenSettings: () => void;
  running: boolean;
  /** Progress of the run in progress for this suite: the counts on each case's disc and the headline. */
  live?: { results: CaseResult[]; iterations: number; planned: number } | null;
  /** True while any suite is running (only one runs at a time). */
  anyRunning: boolean;
  onRun: () => void;
  onStop: () => void;
  onTryCase: (tc: TestCase) => void;
  onTryUpTo: (tc: TestCase) => void;
  tryingCaseId: string | null;
  tryingEnvironment?: RunEnvironment;
  tryResults: Record<string, TryResult>;
  latestRun: TestRun | null;
  envVars: Vars;
  envName?: string;
  currentEnvironment?: Environment | null;
  /** The selected environment has a colour: Run suite is outlined and says where it runs. */
  guard?: { color: "green" | "blue" | "amber" | "red"; cssColor: string; runSuite: string } | null;
  notice: string | null;
  /** Saved flows, to say which ones use this suite and its cases. */
  flows: Flow[];
  onOpenFlow: (flowId: string, nodeId: string) => void;
}

/** A case's path for the collapsed card: the URL without its {{baseUrl}} or host. */
function shortPath(url: string): string {
  const path = url.replace(/^\s*\{\{[^{}]+\}\}/, "").replace(/^https?:\/\/[^/]+/i, "");
  return path || url;
}

const GROUP_TITLES = { before: "Setup · runs once before the rows", each: "Every row", after: "Teardown · runs once after the rows" } as const;

type Disc = "passed" | "failed" | "skipped" | "running" | "none";


/** The suite as a runbook: a header with run controls, then every case as a step on a timeline. */
export function SuiteEditor(props: Props) {
  const { suite, onChange, openCaseId, onOpenCase } = props;
  const [picking, setPicking] = useState(false);
  const toast = useToast();
  const propsRef = useRef(props);
  propsRef.current = props;
  const enabledCount = suite.cases.filter((c) => c.enabled).length;
  const rows = useMemo(() => (suite.data ? parseCsv(suite.data.text).rows.length : 0), [suite.data]);
  const collections = useLibrary("collections");
  const sources = useMemo(() => {
    const byId = new Map<string, PickableRequest>();
    for (const r of listPickableRequests(collections)) if (!byId.has(r.id)) byId.set(r.id, r);
    return byId;
  }, [collections]);

  const suiteUses = useMemo(() => flowsUsing(props.flows, suite.id), [props.flows, suite.id]);
  const setCases = (cases: TestCase[]) => onChange({ ...suite, cases });
  /** Also works from a notice after another suite was opened. False when the suite is gone. */
  const changeSaved = (change: (cases: SavedCase[]) => SavedCase[]) => {
    if (!libraryStore.get().suites.some((s) => s.id === suite.id)) return false;
    updateList("suites", (list) => list.map((s) => (s.id === suite.id ? { ...s, cases: change(s.cases) } : s)));
    return true;
  };
  const changeSavedCase = (id: string, change: (c: SavedCase) => SavedCase) => {
    const there = libraryStore.get().suites.some((s) => s.id === suite.id && s.cases.some((c) => c.id === id));
    return there && changeSaved((cases) => cases.map((c) => (c.id === id ? change(c) : c)));
  };
  const caseGone = (name: string) => toast.show({ message: `"${name}" is not there any more, so its changes cannot come back.` });
  const reset = (c: SavedCase, parts: RequestPart[]) => {
    const held = resetCase(suite.id, c.id, parts);
    if (!held) return;
    toast.show({
      message: parts.length === 1 ? `Reset ${PART_NAMES[parts[0]]} of "${c.name}" to the saved request` : `Reset ${parts.length} changes of "${c.name}" to the saved request`,
      onUndo: () => {
        const back = held.undo();
        if (!back) caseGone(c.name);
        return back;
      },
      onExpire: held.end,
    });
  };
  const chooseRequest = (c: SavedCase, requestId: string) => {
    const { request } = c;
    if (request.kind !== "linked") return;
    changeSavedCase(c.id, (now) => linkCaseTo(now, requestId));
    toast.show({
      message: `"${c.name}" follows "${sources.get(requestId)?.request.name}" now`,
      onUndo: () => {
        let back = false;
        const there = changeSavedCase(c.id, (now) => {
          back = now.request.kind === "linked" && now.request.requestId === requestId;
          return back ? linkCaseTo(now, request.requestId) : now;
        });
        if (!there) caseGone(c.name);
        else if (!back) toast.show({ message: `"${c.name}" does not follow that request any more, so it stays as it is.` });
        return back;
      },
    });
  };
  const deleteCase = (c: SavedCase, index: number) => {
    const held = holdDeleted({ ...props.saved, cases: [c] });
    changeSaved((cases) => cases.filter((x) => x.id !== c.id));
    onOpenCase(null);
    const uses = flowsUsing(props.flows, suite.id, c.id);
    toast.show({
      message: `Deleted "${c.name}"${uses.length ? `. ${usedByLabel(uses)}` : ""}`,
      onUndo: () => {
        const back = held.putBack((suites, { id, cases: [item] }) =>
          suites.some((s) => s.id === id) ? suites.map((s) => (s.id === id ? { ...s, cases: reinsert(s.cases, item, index) } : s)) : null,
        );
        if (!back) toast.show({ message: `The suite "${suite.name}" is not there any more, so the case cannot come back.` });
        return back;
      },
      onExpire: held.end,
    });
  };
  const updateCase = (tc: TestCase) => setCases(suite.cases.map((c) => (c.id === tc.id ? tc : c)));
  // The runbook shows setup cases first, the normal list, then teardown. Reordering stays inside one group;
  // the Runs control on a case moves it to another group.
  const groups = splitCases(suite.cases);
  const grouped = groups.before.length > 0 || groups.after.length > 0;
  const displayed = [...groups.before, ...groups.each, ...groups.after];
  /** The group (in display order) that holds a case. */
  const groupOf = (cases: TestCase[], id: string): CaseSlot[] => {
    const g = splitCases(cases);
    return [g.before, g.each, g.after].find((list) => list.some((s) => s.testCase.id === id)) ?? [];
  };
  const docRef = useRef<HTMLElement>(null);
  const stepsScrollRef = useRef<HTMLDivElement>(null);
  // In a short window the whole suite scrolls, in a tall one only its cases.
  useKeptScroll(suite.id, "page", docRef);
  useKeptScroll(suite.id, "cases", stepsScrollRef);
  const stepsRef = useRef<HTMLDivElement>(null);
  // FLIP: rows' positions just before a reorder, played back from in the layout effect below.
  const rectsRef = useRef<Rects>(new Map());
  const flipHowRef = useRef<"pointer" | "keyboard">("pointer");
  const reorder = (cases: TestCase[], how: "pointer" | "keyboard") => {
    rectsRef.current = snapshotRects(stepsRef.current, "data-case-id");
    flipHowRef.current = how;
    const { suite, openCaseId, onChange, onOpenCase } = propsRef.current;
    // A case that is open only because it is the first must stay the open one.
    onOpenCase(openCaseId);
    onChange({ ...suite, cases });
  };
  const move = (id: string, by: number) => {
    const group = groupOf(suite.cases, id);
    const at = group.findIndex((s) => s.testCase.id === id);
    const to = group[at + by];
    if (at >= 0 && to) {
      reorder(moveItem(suite.cases, group[at].caseIndex, to.caseIndex), "keyboard");
    }
  };

  // Reordering by dragging a case's disc (pointer) or with Space and the arrow keys.
  const [lifted, setLifted] = useState<{ id: string; how: "pointer" | "keyboard"; original: TestCase[] } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const liftedId = lifted?.id;
  const liftedHow = lifted?.how;
  /** Moves a case to a position (0-based) inside its own group. */
  const moveCaseTo = (id: string, to: number, how: "pointer" | "keyboard" = "pointer") => {
    const cur = propsRef.current.suite;
    const group = groupOf(cur.cases, id);
    const from = group.findIndex((s) => s.testCase.id === id);
    const target = group[Math.max(0, Math.min(group.length - 1, to))];
    if (from < 0 || !target) return;
    const next = moveItem(cur.cases, group[from].caseIndex, target.caseIndex);
    if (next !== cur.cases) {
      reorder(next, how);
    }
  };
  const caseOrder = suite.cases.map((c) => c.id).join(",");
  useLayoutEffect(() => {
    const before = rectsRef.current;
    if (before.size === 0) return;
    rectsRef.current = new Map();
    playFlip(stepsRef.current, "data-case-id", before, flipHowRef.current === "keyboard" ? 120 : 200);
  }, [caseOrder]);

  // Opening or closing a case glides the step's height instead of snapping.
  const heightsRef = useRef<Map<string, number>>(new Map());
  const prevOpenRef = useRef<string | null>(openCaseId);
  useLayoutEffect(() => {
    const root = stepsRef.current;
    if (!root) return;
    const bodies = [...root.querySelectorAll<HTMLElement>("[data-case-id] > .step-body")];
    const prevOpen = prevOpenRef.current;
    if (prevOpen !== openCaseId) {
      prevOpenRef.current = openCaseId;
      const reduce = prefersReducedMotion();
      for (const el of bodies) {
        const id = el.parentElement?.dataset.caseId ?? "";
        if (id !== openCaseId && id !== prevOpen) continue;
        const activeAnims = typeof el.getAnimations === "function" ? el.getAnimations() : [];
        const liveHeight = activeAnims.length > 0 ? el.getBoundingClientRect().height : undefined;
        activeAnims.forEach((a) => a.cancel());
        const from = liveHeight ?? heightsRef.current.get(id);
        const to = el.offsetHeight;
        heightsRef.current.set(id, to);
        if (reduce || from === undefined || Math.abs(from - to) < 2 || typeof el.animate !== "function") continue;
        const opening = id === openCaseId;
        el.animate(
          [
            { height: `${from}px`, opacity: opening ? 0.4 : 1, overflow: "hidden" },
            { height: `${to}px`, opacity: 1, overflow: "hidden" },
          ],
          { duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
        );
      }
    } else {
      for (const el of bodies) heightsRef.current.set(el.parentElement?.dataset.caseId ?? "", el.offsetHeight);
    }
  }, [openCaseId, caseOrder]);
  const say = (id: string, phase: Parameters<typeof reorderAnnouncement>[1]) => {
    const group = groupOf(propsRef.current.suite.cases, id);
    const i = group.findIndex((s) => s.testCase.id === id);
    if (i >= 0) setAnnouncement(reorderAnnouncement(group[i].testCase.name || `Case ${i + 1}`, phase, i + 1, group.length));
  };
  useEffect(() => {
    if (!liftedId || liftedHow !== "pointer") return;
    const onMove = (e: PointerEvent) => {
      const ids = new Set(groupOf(propsRef.current.suite.cases, liftedId).map((s) => s.testCase.id));
      const els = [...(stepsRef.current?.querySelectorAll<HTMLElement>("[data-case-id]") ?? [])].filter((el) => ids.has(el.dataset.caseId ?? ""));
      const middles = els.map((el) => {
        const r = el.getBoundingClientRect();
        return r.top + r.height / 2;
      });
      const from = els.findIndex((el) => el.dataset.caseId === liftedId);
      if (from >= 0) moveCaseTo(liftedId, dropIndex(middles, from, e.clientY));
    };
    const onUp = () => {
      setLifted(null);
      say(liftedId, "drop");
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    document.body.classList.add("dragging-case");
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.classList.remove("dragging-case");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liftedId, liftedHow]);

  const onHandleKey = (e: React.KeyboardEvent, c: TestCase) => {
    const cases = propsRef.current.suite.cases;
    const group = groupOf(cases, c.id);
    const i = group.findIndex((x) => x.testCase.id === c.id);
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (lifted?.id === c.id) {
        setLifted(null);
        say(c.id, "drop");
      } else {
        setLifted({ id: c.id, how: "keyboard", original: cases });
        say(c.id, "lift");
      }
    } else if (lifted?.id === c.id && lifted.how === "keyboard") {
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        moveCaseTo(c.id, i + (e.key === "ArrowUp" ? -1 : 1), "keyboard");
        // Say it after the move has been applied.
        queueMicrotask(() => say(c.id, "move"));
      } else if (e.key === "Escape") {
        e.preventDefault();
        reorder(lifted.original, "keyboard");
        setLifted(null);
        setAnnouncement(reorderAnnouncement(c.name || `Case ${i + 1}`, "cancel", i + 1, group.length));
      }
    }
  };
  const addCases = (list: TestCase[]) => {
    if (!list.length) return;
    setCases([...suite.cases, ...list]);
    onOpenCase(list[0].id);
  };

  const summary = [
    `${suite.cases.length} case${suite.cases.length === 1 ? "" : "s"} (${enabledCount} on)`,
    groups.before.length || groups.after.length ? [groups.before.length ? `${groups.before.length} setup` : "", groups.after.length ? `${groups.after.length} teardown` : ""].filter(Boolean).join(", ") : null,
    MODE_LABELS[suite.options.mode],
    suite.data ? `${suite.data.name}, ${rows} row${rows === 1 ? "" : "s"}` : "no CSV",
    suite.options.repeat > 1 ? `repeat ${suite.options.repeat}×` : null,
    `${suite.options.scriptTimeoutMs / 1000} s script limit`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <main className="suite-doc" ref={docRef} aria-label="Suite">
      <div className="suite-head">
        <div className="suite-title">
          <Input className="suite-name h-8 border-transparent bg-transparent px-1 font-semibold shadow-none hover:border-border focus-visible:border-ring" title={suite.name} value={suite.name} onChange={(e) => onChange({ ...suite, name: e.target.value })} aria-label="Suite name" />
          {props.running && props.live ? (
            <span className="small running-line" role="status">
              {runningLabel(props.live.results, props.live.iterations, props.live.planned)}
              <span className="muted"> · Edits apply to the next run</span>
            </span>
          ) : (
            <span className="muted small">{summary}</span>
          )}
          {suiteUses.length > 0 && (
            <OverflowMenu
              label={`Flows that run this suite`}
              triggerClass="link-btn small used-by"
              triggerTitle="Flows with a Run suite step for this suite"
              trigger={<>Used by {suiteUses.length} {suiteUses.length === 1 ? "flow" : "flows"} <ChevronDownIcon /></>}
              items={suiteUses.map((u) => ({ label: u.flowName, icon: <ArrowRightIcon />, onSelect: () => props.onOpenFlow(u.flowId, u.nodeId) }))}
            />
          )}
          {/* The hidden copy of the text gives the box its height, so a long description wraps. */}
          <div className="suite-description-grow" data-value={suite.description}>
            <Textarea
              className="suite-description min-h-0 resize-none border-transparent bg-transparent px-1 py-0.5 text-xs shadow-none hover:border-border focus-visible:border-ring"
              rows={1}
              value={suite.description}
              // For text with line breaks that did not come through onPaste, such as a drop: the caret stays after it.
              onChange={(e) => {
                const box = e.target;
                const next = box.value.replace(/[\r\n]+/g, " ");
                if (next !== box.value) {
                  const caret = box.value.slice(0, box.selectionStart).replace(/[\r\n]+/g, " ").length;
                  box.value = next;
                  box.setSelectionRange(caret, caret);
                }
                onChange({ ...suite, description: next });
              }}
              // A paste is cleaned before the text goes in, so the box also keeps its own Undo.
              onPaste={(e) => {
                const text = e.clipboardData.getData("text/plain");
                if (!/[\r\n]/.test(text)) return;
                e.preventDefault();
                document.execCommand("insertText", false, text.replace(/[\r\n]+/g, " "));
              }}
              // The same for a drop, at the point where it lands.
              onDrop={(e) => {
                const text = e.dataTransfer.getData("text/plain");
                if (!/[\r\n]/.test(text)) return;
                e.preventDefault();
                const at = document.caretPositionFromPoint?.(e.clientX, e.clientY)?.offset ?? e.currentTarget.value.length;
                e.currentTarget.focus();
                e.currentTarget.setSelectionRange(at, at);
                document.execCommand("insertText", false, text.replace(/[\r\n]+/g, " "));
              }}
              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
              placeholder="Add a description"
              aria-label="Suite description"
            />
          </div>
        </div>
        <span className="flex-gap" />
        {props.notice && (
          <span className="small notice" role="status">
            {props.notice}
          </span>
        )}
        <Button variant="secondary" size="sm" className="icon-label" onClick={props.onOpenSettings}>
          <SlidersIcon />
          Run settings &amp; data
        </Button>
        <OverflowMenu
          label="Suite actions"
          items={[
            { label: "Duplicate suite", icon: <CopyIcon />, onSelect: props.onDuplicate },
            { label: "Schedule…", icon: <ClockIcon />, onSelect: props.onSchedule, title: "Run this suite at set times, from a flow" },
            { label: "Delete suite", icon: <TrashIcon />, onSelect: props.onDelete, danger: true, disabled: props.running || props.tryingCaseId !== null, title: props.running || props.tryingCaseId !== null ? "Stop the run first" : undefined, separated: true },
          ]}
        />
        {props.running ? (
          <Button variant="destructive" size="sm" className="send cancel icon-label" onClick={props.onStop}>
            Stop
          </Button>
        ) : (
          <Button
            variant={props.guard ? "guarded" : "primary"}
            size="sm"
            className={cn("send icon-label", props.guard && "guarded")}
            style={guardStyle(props.guard) as React.CSSProperties | undefined}
            onClick={props.onRun}
            disabled={enabledCount === 0 || props.anyRunning}
            title={props.anyRunning ? "Another suite is running" : enabledCount === 0 ? "Add or enable a test case first" : "Run every enabled case"}
          >
            <PlayFilledIcon />
            {props.guard ? props.guard.runSuite : "Run suite"}
          </Button>
        )}
      </div>

      <div className="suite-steps" ref={stepsScrollRef}>
        <div className="suite-steps-inner" ref={stepsRef}>
          <div className="visually-hidden" aria-live="assertive" role="status">
            {announcement}
          </div>
          {suite.cases.length === 0 && <p className="muted pad">No cases yet. Add saved requests, or start a blank case.</p>}
          {displayed.map(({ testCase: c, caseIndex: i }, di) => {
            const phase = caseRuns(c);
            const group = groups[phase];
            const groupAt = group.findIndex((s) => s.testCase.id === c.id);
            const title = grouped && (di === 0 || caseRuns(displayed[di - 1].testCase) !== phase) ? GROUP_TITLES[phase] : null;
            const trying = props.tryingCaseId === c.id;
            const tried = trying ? undefined : props.tryResults[c.id];
            const latest = trying ? null : latestCaseResult(c.id, tried, props.latestRun);
            const disc: Disc = !c.enabled ? "skipped" : props.running || trying ? "running" : latest ? (latest.passed ? "passed" : "failed") : "none";
            const tally = disc === "running" && props.live ? caseTally(props.live.results, c.id) : undefined;
            const open = openCaseId === c.id;
            const savedCase = props.saved.cases[i];
            return (
              <Fragment key={c.id}>
              {title && <h3 className="step-group-title section-title">{title}</h3>}
              <section className={`step ${lifted?.id === c.id ? "lifted" : ""}`} data-case-id={c.id} aria-label={`Case ${di + 1}: ${c.name}`}>
                <div className="step-rail">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="step-handle h-auto w-auto rounded-full p-0 hover:bg-transparent"
                    aria-roledescription="draggable case"
                    aria-label={`Reorder case ${di + 1}: ${c.name}`}
                    title="Drag to reorder, or press Space, then the arrow keys"
                    aria-pressed={lifted?.id === c.id}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.preventDefault();
                      e.currentTarget.focus();
                      setLifted({ id: c.id, how: "pointer", original: suite.cases });
                    }}
                    onKeyDown={(e) => onHandleKey(e, c)}
                    onBlur={() => lifted?.id === c.id && lifted.how === "keyboard" && setLifted(null)}
                  >
                    <StatusDisc disc={disc} n={di + 1} tally={tally} tried={tried} currentEnvironment={props.currentEnvironment} />
                  </Button>
                  <span className="step-line" />
                </div>
                <div className="step-body">
                  {open ? (
                    <CaseEditor
                      key={c.id}
                      testCase={c}
                      index={groupAt}
                      count={group.length}
                      first={di === 0}
                      onChange={updateCase}
                      onMove={(by) => move(c.id, by)}
                      onDuplicate={() => {
                        const copy = duplicateCase(savedCase);
                        changeSaved((cases) => cases.flatMap((x) => (x.id === c.id ? [x, copy] : [x])));
                        onOpenCase(copy.id);
                      }}
                      onDelete={() => deleteCase(savedCase, i)}
                      onCollapse={() => onOpenCase(null)}
                      onTry={() => props.onTryCase(c)}
                      onTryUpTo={() => props.onTryUpTo(c)}
                      trying={trying}
                      tryingEnvironment={trying ? props.tryingEnvironment : undefined}
                      tryResult={tried ?? null}
                      latest={latest}
                      saved={savedCase}
                      source={c.sourceRequestId ? sources.get(c.sourceRequestId) : undefined}
                      onOpenRequest={props.onOpenRequest}
                      onReset={(parts) => reset(savedCase, parts)}
                      onChooseRequest={(id) => chooseRequest(savedCase, id)}
                      usedBy={flowsUsing(props.flows, suite.id, c.id)}
                      onOpenFlow={props.onOpenFlow}
                      envVars={props.envVars}
                      envName={props.envName}
                      currentEnvironment={props.currentEnvironment}
                      locked={props.running}
                    />
                  ) : (
                    <CaseSummary testCase={c} latest={latest} tried={trying ? props.tryingEnvironment : tried} currentEnvironment={props.currentEnvironment} locked={props.running} onOpen={() => onOpenCase(c.id)} onToggle={(enabled) => updateCase({ ...c, enabled })} />
                  )}
                </div>
              </section>
              </Fragment>
            );
          })}

          <div className="step add-step">
            <div className="step-rail">
              <span className="disc dashed" aria-hidden />
            </div>
            <div className="step-body add-buttons">
              <Button variant="outline" size="sm" className="dashed-btn border-dashed text-muted-foreground hover:text-foreground" onClick={() => setPicking(true)}>
                + From saved request
              </Button>
              <Button variant="outline" size="sm" className="dashed-btn border-dashed text-muted-foreground hover:text-foreground" onClick={() => addCases([newTestCase()])}>
                + Blank case
              </Button>
            </div>
          </div>
        </div>
      </div>
      {picking && (
        <RequestPicker
          onClose={() => setPicking(false)}
          onPick={(list) => {
            setPicking(false);
            addCases(list.map((r) => newTestCase({ ...r.request, id: r.id })));
          }}
        />
      )}
    </main>
  );
}

function StatusDisc({ disc, n, tally, tried, currentEnvironment }: { disc: Disc; n: number; tally?: CaseTally; tried?: TryResult; currentEnvironment?: Environment | null }) {
  if (disc === "passed") {
    const label = caseDiscLabel(true, tried, currentEnvironment);
    return (
      <span className="disc passed" title={label}>
        <CheckIcon />
        <span className="visually-hidden">{label}</span>
      </span>
    );
  }
  if (disc === "failed") {
    const label = caseDiscLabel(false, tried, currentEnvironment);
    return (
      <span className="disc failed" title={label}>
        <CrossIcon />
        <span className="visually-hidden">{label}</span>
      </span>
    );
  }
  if (disc === "running") {
    const counted = tally && tally.passed + tally.failed > 0;
    return (
      <span className="disc running" title={counted ? `Running: ${tally.passed} passed, ${tally.failed} failed so far` : "Running"}>
        <span className="spinner" aria-hidden />
        <span className="visually-hidden">Running</span>
        {counted && (
          <span className="disc-tally" aria-hidden>
            <span className="tone-ok"><CheckIcon size={10} />{tally.passed}</span>
            {tally.failed > 0 && <span className="tone-bad"><CrossIcon size={9} />{tally.failed}</span>}
          </span>
        )}
      </span>
    );
  }
  return (
    <span className={`disc ${disc === "skipped" ? "skipped" : "idle"}`} title={disc === "skipped" ? "Skipped" : "Not run yet"}>
      {n}
    </span>
  );
}

/** A closed case: one line with its checkbox, name, method, path, checks and the variables it sets. */
function CaseSummary({ testCase: c, latest, tried, currentEnvironment, locked, onOpen, onToggle }: { testCase: TestCase; latest: CaseResult | null; tried?: RunEnvironment; currentEnvironment?: Environment | null; locked: boolean; onOpen: () => void; onToggle: (enabled: boolean) => void }) {
  const counts = latest ? checkCounts(latest) : null;
  const sets = latest?.passed ? detectVarSets(c.postScript) : [];
  const failed = c.enabled && latest && !latest.passed;
  return (
    <div className={`case-card ${failed ? "failed" : ""} ${c.enabled ? "" : "skipped"}`}>
      <div className="case-card-head">
        <Checkbox checked={c.enabled} disabled={locked} onCheckedChange={(v) => onToggle(v === true)} aria-label={`Include ${c.name}`} title={locked ? "Edits apply to the next run" : "Include in runs"} />
        <Button variant="ghost" size="sm" className="case-open h-auto justify-start font-normal hover:bg-transparent" onClick={onOpen} title={`Open ${c.name}\n${c.request.url}`}>
          <span className="case-name">{c.name}</span>
          {c.blocked ? (
            <span className="small tone-bad"><CrossIcon size={10} /> Request missing</span>
          ) : (
            <>
              <span className={`method m-${c.request.method.toLowerCase()}`}>{c.request.method}</span>
              <span className="case-path mono">
                <WithPlaceholders text={shortPath(c.request.url)} />
              </span>
            </>
          )}
          <span className="flex-gap" />
          {c.runs === "before" || c.runs === "after" ? <span className="small muted">{c.runs === "before" ? "once before" : "once after"}</span> : null}
          {(c.retry?.times ?? 0) > 0 && <span className="small muted" title={`Tries again up to ${c.retry?.times} time${c.retry?.times === 1 ? "" : "s"} when it fails`}><RetryIcon size={11} label="↻" /> {c.retry?.times}</span>}
          {!c.enabled ? (
            <span className="small muted">Skipped</span>
          ) : (
            <>
              {tried && tried.environmentName !== undefined && (
                <RunEnvironmentLabel run={tried} current={currentEnvironment} />
              )}
              {counts && counts.total > 0 && (
                <span className={`small ${latest?.passed ? "tone-ok" : "tone-bad"}`}>
                  {counts.passed}/{counts.total} checks
                </span>
              )}
              {sets.length > 0 && (
                <>
                  <span className="small muted">sets</span>
                  {sets.map((v) => (
                    <Badge key={v.name} variant="secondary" className="var-chip rounded-sm px-1.5 py-0 font-mono text-[10px]">
                      {v.name}
                    </Badge>
                  ))}
                </>
              )}
            </>
          )}
        </Button>
      </div>
      {failed && latest && <div className="case-failure mono"><CrossIcon size={10} label="✕" /> {failureLine(latest)}</div>}
    </div>
  );
}
