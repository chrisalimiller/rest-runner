import { memo, useEffect, useMemo, useSyncExternalStore } from "react";
import { useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { useSchedules } from "../../lib/flows/scheduler";
import { nextRuns } from "../../lib/flows/nextRuns";
import { openImportDialog } from "../../lib/importDialog";
import { lastResults, subscribeLastResults } from "../../lib/library/lastResults";
import { libraryStore, openProjectOf } from "../../lib/library/libraryStore";
import { libraryTree, rowKey, type LibraryRow, type RowKey } from "../../lib/library/libraryTree";
import type { ItemKind } from "../../lib/library/tabs";
import { setQuery, useTreeView } from "../../lib/library/treeView";
import { running, subscribe as subscribeRuns } from "../../lib/runs/registry";
import { resolveToolEnvironment } from "../../lib/tools/environment";
import { Download, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { OverflowMenu, type MenuItem } from "../shell/OverflowMenu";
import { environmentLabel } from "../tools/EnvironmentBar";
import { useEnvironments } from "../useEnvironments";
import { useEscape } from "../useEscape";
import { LibraryTree, type RowInfo, type TreeHandlers } from "./LibraryTree";
import "./library.css";

export type NewThing = "request" | "curl" | "collection" | "suite" | "flow" | "tool" | "tool-from-request" | "project" | "example";
export type ExportThing = "workspace" | ItemKind;

interface Props {
  /** The item on screen. */
  active: RowKey | null;
  /** Keep these the same between renders: the tree is long. */
  handlers: TreeHandlers;
  onNew: (what: NewThing) => void;
  onExport: (what: ExportThing) => void;
  /** Below the window width where it no longer fits beside the editors it floats over them. */
  overlay: boolean;
  onClose: () => void;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** How every suite, flow, tool and request is doing, by row. */
function useRowInfo(): ReadonlyMap<RowKey, RowInfo> {
  const { suites, flows, tools } = useSyncExternalStore(libraryStore.subscribe, libraryStore.get);
  const { environments } = useEnvironments();
  const appEnvironmentId = useActiveEnvironmentId();
  const schedules = useSchedules();
  const results = useSyncExternalStore(subscribeLastResults, lastResults);
  const busy = useSyncExternalStore(subscribeRuns, () => running().map((r) => r.item).join("\n"));
  return useMemo(() => {
    const now = new Set(busy.split("\n"));
    const next = nextRuns(flows, schedules, environments, appEnvironmentId);
    const info = new Map<RowKey, RowInfo>();
    for (const item of now) if (item.startsWith("csv:")) for (const kind of ["request", "example"] as const) info.set(rowKey(kind, item.slice(4)), { running: true });
    const about = (kind: ItemKind, id: string): RowInfo => {
      const last = results.get(`${kind}:${id}`);
      return { running: now.has(`${kind}:${id}`), tone: last?.tone, result: last?.text };
    };
    for (const s of suites) info.set(rowKey("suite", s.id), { ...about("suite", s.id), title: plural(s.cases.length, "case") });
    for (const f of flows) {
      const { next: at, environment, skipped } = next.get(f.id) ?? {};
      const steps = f.nodes.filter((n) => n.type !== "note" && n.type !== "start" && n.type !== "schedule").length;
      info.set(rowKey("flow", f.id), { ...about("flow", f.id), title: [f.description, plural(steps, "step")].filter(Boolean).join("\n"), ...(at ? { next: at, nextTitle: `Next run: ${[at, environment].filter(Boolean).join(" · ")}` } : {}), skipped });
    }
    for (const t of tools) {
      const on = resolveToolEnvironment(t, environments, appEnvironmentId);
      info.set(rowKey("tool", t.id), { ...about("tool", t.id), title: t.description, locked: on.locked ? (on.usable ? environmentLabel(on.environment) : "a deleted environment") : undefined });
    }
    return info;
  }, [suites, flows, tools, environments, appEnvironmentId, schedules, results, busy]);
}

/** The left column of the Library: everything saved, by project, with a filter. */
export const LibrarySidebar = memo(function LibrarySidebar({ active, handlers, onNew, onExport, overlay, onClose }: Props) {
  useEscape(onClose, overlay);
  const library = useSyncExternalStore(libraryStore.subscribe, libraryStore.get);
  const { expanded, closed, renaming, query } = useTreeView();
  const rows = useMemo<LibraryRow[]>(() => libraryTree(library, { expanded, closed, query, renaming }), [library, expanded, closed, query, renaming]);
  const info = useRowInfo();
  // What the filter hides must not stay hidden the next time the sidebar opens.
  useEffect(() => () => setQuery(""), []);

  const { projects, collections, suites, flows, tools } = library;
  const empty = projects.length === 1 && collections.length + suites.length + flows.length + tools.length === 0;
  const inProject = projects.length > 1 ? openProjectOf(library).name : null;
  const add = (label: string, what: NewThing, more: Partial<MenuItem> = {}): MenuItem => ({ label, onSelect: () => onNew(what), ...more });
  const newItems: MenuItem[] = [
    ...(inProject ? [{ label: `In ${inProject}`, disabled: true, onSelect: () => {} }] : []),
    add("Request", "request"),
    add("From cURL…", "curl", { title: "Create a request from a pasted curl command" }),
    add("Collection", "collection"),
    add("Suite", "suite", { separated: true, title: "Test cases that check the answers of your requests" }),
    add("Flow", "flow", { title: "Requests, cases and suites in order, with branches, loops and schedules" }),
    add("Tool", "tool", { title: "A small lookup page" }),
    add("Tool from a request…", "tool-from-request", { title: "The tool gets an input for each value the environment lacks" }),
    add("Project", "project", { separated: true }),
    ...(import.meta.env.DEV ? [add("Subscriber 360 example (dev build)", "example", { title: "Development builds only: adds example requests and a tool" })] : []),
  ];
  const exportItems: MenuItem[] = [
    { label: "Export workspace…", onSelect: () => onExport("workspace"), title: "Export projects, collections, environments, suites, flows and tools to one file" },
    { label: "Export all suites", onSelect: () => onExport("suite"), disabled: suites.length === 0, separated: true },
    { label: "Export all flows", onSelect: () => onExport("flow"), disabled: flows.length === 0, title: "Save every flow, with the suites and saved requests they run, to a file" },
    { label: "Export all tools", onSelect: () => onExport("tool"), disabled: tools.length === 0, title: "Save every tool, with the saved requests they use, to a file" },
  ];

  return (
    <aside className={`library-sidebar ${overlay ? "overlay" : ""}`} aria-label="Library">
      <div className="library-side-head">
        <div className="side-search relative flex-1 min-w-0 h-7">
          <Search className="size-3.5 shrink-0 text-muted-foreground pointer-events-none" aria-hidden />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                setQuery("");
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                document.querySelector<HTMLElement>('.library-sidebar [role="treeitem"]')?.focus();
              }
            }}
            placeholder="Filter the library"
            aria-label="Filter the library"
            spellCheck={false}
            className="h-full border-0 bg-transparent px-0 py-0 text-xs shadow-none focus-visible:border-0 focus-visible:ring-0"
          />
        </div>
        <OverflowMenu label="Library menu" items={exportItems} />
      </div>
      <Separator className="bg-[rgba(240,246,252,0.06)]" />
      <div className="side-body">
        {rows.length > 0 ? <LibraryTree rows={rows} active={active} renaming={renaming} info={info} handlers={handlers} /> : <p className="muted small side-note text-muted-foreground" role="status">Nothing matches.</p>}
        {empty && <p className="muted small side-note text-muted-foreground">Save a request, or make a suite, a flow or a tool with New. Import brings in a file from Postman, Insomnia, Bruno or REST Runner.</p>}
      </div>
      <div className="side-foot">
        <OverflowMenu
          label="New"
          items={newItems}
          up
          trigger={
            <>
              <Plus className="size-3.5 shrink-0" aria-hidden />
              <span>New</span>
            </>
          }
          triggerClass="secondary library-new"
          triggerTitle={inProject ? `New, in the project ${inProject}` : "New request, suite, flow, tool, collection or project"}
        />
        <Button
          variant="outline"
          size="sm"
          className="library-import"
          onClick={openImportDialog}
          title="Import collections, environments, suites, flows and tools from Postman, Insomnia, Bruno, .env or REST Runner files"
        >
          <Download className="size-3.5 shrink-0" aria-hidden />
          <span>Import</span>
        </Button>
      </div>
    </aside>
  );
});
