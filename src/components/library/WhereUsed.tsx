import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { formatDate, formatDateTime } from "../../lib/format";
import { libraryStore } from "../../lib/library/libraryStore";
import { navigate } from "../../lib/library/navigate";
import {
  formatCaseOverrides,
  formatFollowHint,
  formatUsedBySummary,
  usedBy,
  type CaseUse,
  type CsvRunUse,
  type FlowStepUse,
  type RequestUse,
  type ToolCallUse,
} from "../../lib/library/usedBy";
import { lastUseOutcomes, type UseList, type UseOutcome } from "../../lib/library/useResults";
import type { RunSummary } from "../../lib/run";
import { onRunSaved, running, subscribe as subscribeRuns } from "../../lib/runs/registry";
import { getStoredRun, onRunsRemoved } from "../../lib/runs/runStore";
import { ChevronRightIcon, ClockIcon, FlowsIcon, TestingIcon, ToolsIcon } from "../shell/Icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import "./whereUsed.css";

interface Props {
  requestId: string;
  csvRuns: readonly RunSummary[];
  /** Docked under the rows of the request: folded until a person opens it, and a third of the pane at most. */
  underRows?: boolean;
}

const COMPACT_WIDTH = 960;
const COMPACT_HEIGHT = 650;
const MAX_CAUSE_LOOKUPS = 30;

function isCompactViewport(): boolean {
  if (typeof window === "undefined") return false;
  return window.innerWidth <= COMPACT_WIDTH || window.innerHeight <= COMPACT_HEIGHT;
}

/** The list's height, its padding included, with two rows in it. Rows wrap onto two lines in a narrow pane. */
const TWO_ROWS = 92;
const TWO_WRAPPED_ROWS = 132;
const NARROW = 720;
/** At least what the answer's pane holds above the answer: its status line and tabs. */
const ABOVE_ANSWER = 150;

/**
 * How high the list may be so that the answer keeps two thirds of the height it has with the list folded. The panes
 * above share what the list takes, so this measures them and follows their size.
 */
function useListRoom(section: RefObject<HTMLElement | null>, list: RefObject<HTMLDivElement | null>, underRows: boolean): { room: number; twoFit: boolean } {
  const [size, setSize] = useState({ room: 0, twoFit: false });
  const measure = () => {
    const self = section.current;
    const all = self?.parentElement;
    if (underRows && self && all) {
      const room = Math.max(0, Math.floor(all.clientHeight / 3 - (self.offsetHeight - (list.current?.offsetHeight ?? 0))));
      setSize((cur) => (cur.room === room ? cur : { room, twoFit: false }));
      return;
    }
    const panes = self?.previousElementSibling as HTMLElement | null | undefined;
    if (!self || !panes) return;
    const scale = Number(getComputedStyle(self).getPropertyValue("--ui-scale")) || 1;
    const folded = panes.clientHeight + (list.current?.offsetHeight ?? 0);
    const pane = panes.querySelector<HTMLElement>("#response-panel");
    const height = pane?.clientHeight ?? 0;
    const answer = pane?.querySelector<HTMLElement>(".response-body")?.clientHeight;
    const above = Math.max(ABOVE_ANSWER * scale, height && answer ? height - answer : 0);
    // Stacked panes each take half of what the list leaves, so the answer pane is about half as high as both.
    const share = height > 0 && height < panes.clientHeight * 0.7 ? 0.5 : 1;
    const room = Math.max(0, Math.floor((folded * share - above) / 3));
    const twoFit = room >= (self.clientWidth <= NARROW ? TWO_WRAPPED_ROWS : TWO_ROWS) * scale;
    setSize((cur) => (cur.room === room && cur.twoFit === twoFit ? cur : { room, twoFit }));
  };
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const panes = underRows ? section.current?.parentElement : section.current?.previousElementSibling;
    if (!panes) return;
    const observer = new ResizeObserver(measure);
    observer.observe(panes);
    return () => observer.disconnect();
  }, []);
  return size;
}

/** "Passed today", "Passed yesterday", or "Passed Dec 25" in the system locale. */
function formatPassedWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Passed";
  const now = new Date();
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(date, now)) return "Passed today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return "Passed yesterday";
  return `Passed ${formatDate(iso, { year: date.getFullYear() !== now.getFullYear() })}`;
}

function containerOf(item: CaseUse | FlowStepUse | ToolCallUse): { list: UseList; itemId: string; id: string } {
  if (item.kind === "case") return { list: "suite", itemId: item.suiteId, id: item.caseId };
  if (item.kind === "flow-step") return { list: "flow", itemId: item.flowId, id: item.nodeId };
  return { list: "tool", itemId: item.toolId, id: item.callId };
}

function itemResultInfo(
  item: CaseUse | FlowStepUse | ToolCallUse,
  outcomes: ReadonlyMap<string, UseOutcome>,
  busy: ReadonlySet<string>,
): { text: string; tone: "ok" | "bad" | "muted" | "running"; title?: string } | null {
  const { list, itemId } = containerOf(item);
  if (busy.has(`${list}:${itemId}`)) return { text: "Running", tone: "running" };
  const last = outcomes.get(item.key);
  if (!last) return null;
  const when = last.at ? formatDateTime(last.at) : "";
  if (last.tone === "ok") return { text: formatPassedWhen(last.at), tone: "ok", title: when };
  if (last.tone === "muted") return { text: last.text, tone: "muted", title: when };
  const text = !last.cause ? last.text : last.text === "Failed" ? `Failed: ${last.cause}` : `${last.text}: ${last.cause}`;
  return { text, tone: "bad", title: when ? `${text} (${when})` : text };
}

function csvResultInfo(
  item: CsvRunUse,
  causes: ReadonlyMap<string, string>,
): { text: string; tone: "ok" | "bad" | "muted"; title?: string } {
  const title = item.startedAt ? formatDateTime(item.startedAt) : undefined;
  if (item.broken) return { text: "Cut off", tone: "bad", title: item.broken };
  if (item.error) return { text: item.error, tone: "bad", title };
  if (item.failed > 0) {
    const cause = causes.get(item.runId);
    const text = cause || `${item.failed} failed`;
    return { text, tone: "bad", title: title ? `${text} (${title})` : text };
  }
  if (item.end === "cancelled") return { text: "Stopped", tone: "muted", title };
  return { text: formatPassedWhen(item.startedAt), tone: "ok", title };
}

function openUse(item: RequestUse): void {
  switch (item.kind) {
    case "case":
      navigate({ kind: "suite", id: item.suiteId, caseId: item.caseId });
      return;
    case "flow-step":
      navigate({ kind: "flow", id: item.flowId, nodeId: item.nodeId });
      return;
    case "tool-call":
      navigate({ kind: "tool", id: item.toolId });
      return;
    case "csv-run":
      navigate({ run: item.runId });
      return;
  }
}

function openLabel(item: RequestUse): string {
  switch (item.kind) {
    case "case":
      return `Open ${item.suiteName}, Case ${item.caseNumber}`;
    case "flow-step":
      return item.stepNumber !== null ? `Open ${item.flowName}, Step ${item.stepNumber}` : `Open ${item.flowName}`;
    case "tool-call":
      return `Open ${item.toolName}`;
    case "csv-run":
      return `Open run ${item.csvName}`;
  }
}

/**
 * Collapsible panel under a saved request showing every suite case, flow step, tool call and newest CSV run
 * that uses it, with its latest result and an Open link. Starts folded where two rows do not fit beside the answer.
 * The CSV runs are those of older versions: a request has rows of its own now.
 */
export const WhereUsed = memo(function WhereUsed({ requestId, csvRuns, underRows = false }: Props) {
  const library = useSyncExternalStore(libraryStore.subscribe, libraryStore.get);
  const busyText = useSyncExternalStore(subscribeRuns, () => running().map((r) => r.item).join("\n"));
  const busy = useMemo(() => new Set(busyText ? busyText.split("\n") : []), [busyText]);

  /** Null until it is opened or folded by hand. */
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [compact, setCompact] = useState(isCompactViewport);
  useEffect(() => {
    const onResize = () => setCompact(isCompactViewport());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const section = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { room, twoFit } = useListRoom(section, list, underRows);
  const open = chosen ?? (!underRows && !compact && twoFit);
  const panelId = useId();
  const uses = useMemo(() => usedBy(library, requestId, { includeExamples: true, csvRuns }), [library, requestId, csvRuns]);
  const showProjects = library.projects.length > 1;

  // Fetch one-line failure causes only for unique failed runs currently shown.
  const [causes, setCauses] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [runEpoch, setRunEpoch] = useState(0);
  useEffect(() => {
    const bump = () => setRunEpoch((n) => n + 1);
    const offs = [onRunSaved(bump), onRunsRemoved(bump)];
    return () => offs.forEach((off) => off());
  }, []);

  // Each row's own result, from the last run that had that case, step or call.
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, UseOutcome>>(() => new Map());
  useEffect(() => {
    if (!open) return;
    let live = true;
    const containers = new Map<string, { list: UseList; itemId: string; rows: { key: string; id: string }[] }>();
    for (const item of [...uses.cases, ...uses.flowSteps, ...uses.toolCalls]) {
      const { list, itemId, id } = containerOf(item);
      const at = `${list}:${itemId}`;
      const container = containers.get(at) ?? { list, itemId, rows: [] };
      container.rows.push({ key: item.key, id });
      containers.set(at, container);
    }
    void (async () => {
      const next = new Map<string, UseOutcome>();
      // One after another: a run can be large.
      for (const { list, itemId, rows } of containers.values()) {
        const found = await lastUseOutcomes(list, itemId, [...new Set(rows.map((r) => r.id))]).catch(() => undefined);
        if (!live) return;
        for (const { key, id } of rows) {
          const outcome = found?.get(id);
          if (outcome) next.set(key, outcome);
        }
      }
      setOutcomes(next);
    })();
    return () => void (live = false);
  }, [open, uses, runEpoch]);

  const failedRunIds = useMemo(() => {
    if (!open) return [];
    return uses.csvRuns.filter((r) => r.failed > 0 || r.error || r.broken).map((r) => r.runId).slice(0, MAX_CAUSE_LOOKUPS);
  }, [open, uses]);

  const failedKey = `${runEpoch}:${failedRunIds.join(",")}`;
  useEffect(() => {
    if (failedRunIds.length === 0) return;
    let live = true;
    void Promise.all(
      failedRunIds.map(async (id) => {
        const stored = await getStoredRun(id).catch(() => undefined);
        return [id, stored?.summary.cause] as const;
      }),
    ).then((pairs) => {
      if (!live) return;
      setCauses((prev) => {
        const next = new Map(prev);
        let changed = false;
        for (const [id, cause] of pairs) {
          if (cause && next.get(id) !== cause) {
            next.set(id, cause);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    });
    return () => void (live = false);
  }, [failedKey]);

  const directCounts = useMemo(() => {
    const direct = usedBy(library, requestId, { csvRuns });
    return direct.counts;
  }, [library, requestId, csvRuns]);

  const summary = formatUsedBySummary(uses.counts);
  const foldedSummary = useMemo(() => {
    const parts: string[] = [];
    if (summary) parts.push(summary);
    if (uses.counts.csvRuns > 0) parts.push(`${uses.counts.csvRuns} CSV ${uses.counts.csvRuns === 1 ? "run" : "runs"}`);
    return parts.length > 0 ? parts.join(" · ") : "Not used yet";
  }, [summary, uses.counts.csvRuns]);
  const followHint = formatFollowHint(directCounts);

  return (
    <section ref={section} className="where-used" aria-label="Where this request is used">
      <div className="where-used-head">
        <Button
          variant="ghost"
          size="sm"
          className="where-used-toggle h-auto px-1.5 py-0.5 font-medium"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setChosen(!open)}
        >
          <span className={`where-used-chevron ${open ? "open" : ""}`} aria-hidden>
            <ChevronRightIcon size={12} />
          </span>
          <span>Where this request is used</span>
          {uses.items.length > 0 && <Badge variant="secondary" className="px-1.5 py-0 text-[10px] font-semibold tabular-nums">{uses.items.length}</Badge>}
        </Button>
        {open ? (
          followHint && <span className="where-used-hint muted small">{followHint}</span>
        ) : (
          <span className="where-used-hint muted small">{foldedSummary}</span>
        )}
      </div>

      {/* Opened by hand where there is little room, it still shows a row. */}
      {open && (
        <div ref={list} className="where-used-body" id={panelId} style={{ maxHeight: `max(${room}px, calc(56px * var(--ui-scale)))` }}>
          {uses.items.length === 0 ? (
            <p className="where-used-empty muted small">
              Nothing uses this request yet. Add it to a suite, flow or tool with &ldquo;+ Use this request in…&rdquo;.
            </p>
          ) : (
            <ul className="where-used-list">
              {uses.items.map((item) => (
                <WhereUsedRow
                  key={item.key}
                  item={item}
                  showProject={showProjects}
                  outcomes={outcomes}
                  busy={busy}
                  causes={causes}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
});

function WhereUsedRow({
  item,
  showProject,
  outcomes,
  busy,
  causes,
}: {
  item: RequestUse;
  showProject: boolean;
  outcomes: ReadonlyMap<string, UseOutcome>;
  busy: ReadonlySet<string>;
  causes: ReadonlyMap<string, string>;
}) {
  const icon =
    item.kind === "case" ? <TestingIcon size={14} className="where-used-icon" />
    : item.kind === "flow-step" ? <FlowsIcon size={14} className="where-used-icon" />
    : item.kind === "tool-call" ? <ToolsIcon size={14} className="where-used-icon" />
    : <ClockIcon size={14} className="where-used-icon" />;

  const name =
    item.kind === "case" ? item.suiteName
    : item.kind === "flow-step" ? item.flowName
    : item.kind === "tool-call" ? item.toolName
    : item.csvName;

  const projectName = item.kind !== "csv-run" ? item.projectName : undefined;
  const result = item.kind === "csv-run" ? csvResultInfo(item, causes) : itemResultInfo(item, outcomes, busy);

  return (
    <li className="where-used-row">
      <span className="where-used-who">
        {icon}
        <span className="where-used-name" title={name}>
          {name}
        </span>
        {showProject && projectName && (
          <Badge variant="outline" className="max-w-[120px] truncate px-1.5 py-0 text-[10px] font-normal" title={`Project: ${projectName}`}>
            {projectName}
          </Badge>
        )}
      </span>
      <span className="where-used-detail" title={detailTooltip(item, result?.text)}>
        {renderDetail(item)}
        {result && (
          <>
            {" "}
            <span className={`where-used-result tone-${result.tone}`} title={result.title}>
              {result.text}
            </span>
          </>
        )}
      </span>
      <Button type="button" variant="link" size="xs" className="where-used-open" aria-label={openLabel(item)} onClick={() => openUse(item)}>
        {item.kind === "csv-run" ? "Open run" : "Open"}
      </Button>
    </li>
  );
}

function renderDetail(item: RequestUse): React.ReactNode {
  switch (item.kind) {
    case "case":
      return (
        <>
          Case {item.caseNumber}
          {item.csvRows > 0 ? `, over ${item.csvRows} CSV ${item.csvRows === 1 ? "row" : "rows"}` : ""}.{" "}
          {formatCaseOverrides(item.overrides)}
          {item.viaExample ? ` Via example ${item.viaExample.name}.` : ""}
        </>
      );
    case "flow-step":
      return (
        <>
          {item.stepNumber !== null ? `Step ${item.stepNumber}.` : `${item.stepLabel}.`}
          {item.takes.map((t, i) => (
            <span key={`t-${i}`}>
              {" "}
              Takes <span className="ph">{`{{${t.name}}}`}</span>
              {t.from ? ` from ${t.from}` : ""}.
            </span>
          ))}
          {item.keeps.map((k, i) => (
            <span key={`k-${i}`}>
              {" "}
              Keeps {k.path ? `${k.path} as ` : ""}
              {k.name ? <span className="ph">{`{{${k.name}}}`}</span> : "a value"}.
            </span>
          ))}
          {item.viaExample ? ` Via example ${item.viaExample.name}.` : ""}
        </>
      );
    case "tool-call":
      return (
        <>
          {item.write ? "Action call" : "Call"} {item.callName}.
          {item.viaExample ? ` Via example ${item.viaExample.name}.` : ""}
        </>
      );
    case "csv-run":
      return (
        <>
          Run over {item.totalRows} {item.totalRows === 1 ? "row" : "rows"}
          {item.environmentName ? ` on ${item.environmentName}` : ""}.
          {item.viaExample ? ` Via example ${item.viaExample.name}.` : ""}
        </>
      );
  }
}

function detailTooltip(item: RequestUse, resultText?: string): string {
  const parts: string[] = [];
  if (item.kind === "case") {
    parts.push(`Case ${item.caseNumber}${item.csvRows > 0 ? `, over ${item.csvRows} CSV ${item.csvRows === 1 ? "row" : "rows"}` : ""}. ${formatCaseOverrides(item.overrides)}`);
  } else if (item.kind === "flow-step") {
    parts.push(item.stepNumber !== null ? `Step ${item.stepNumber}.` : `${item.stepLabel}.`);
    for (const t of item.takes) parts.push(`Takes {{${t.name}}}${t.from ? ` from ${t.from}` : ""}.`);
    for (const k of item.keeps) parts.push(`Keeps ${k.path} as {{${k.name}}}.`);
  } else if (item.kind === "tool-call") {
    parts.push(`${item.write ? "Action call" : "Call"} ${item.callName}.`);
  } else {
    parts.push(`Run over ${item.totalRows} ${item.totalRows === 1 ? "row" : "rows"}${item.environmentName ? ` on ${item.environmentName}` : ""}.`);
  }
  if (item.viaExample) parts.push(`Via example ${item.viaExample.name}.`);
  if (resultText) parts.push(resultText);
  return parts.join(" ");
}
