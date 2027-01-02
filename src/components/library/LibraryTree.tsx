import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, FileText, Folder, MoreHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { countRows, rowAfter, visibleRows, type LibraryRow, type LibraryRowKind, type RowKey } from "../../lib/library/libraryTree";
import type { RowMenuItem } from "../../lib/library/rowMenu";
import { treeKeyAction, type VisibleTreeRow } from "../../lib/treeMotion";
import { AlertIcon, CheckIcon, ClockIcon, CrossIcon, FlowsIcon, LockIcon, TestingIcon, ToolsIcon } from "../shell/Icons";
import { TreeChildren } from "../TreeChildren";

/** What a row shows beside the name: how it is doing now. */
export interface RowInfo {
  running?: boolean;
  tone?: "ok" | "bad" | "muted";
  /** "3 failed". Empty when it passed: the mark says it. */
  result?: string;
  /** The next scheduled run, short and in full. */
  next?: string;
  nextTitle?: string;
  /** A scheduled run that was left out. */
  skipped?: string;
  /** The environment a tool is locked to. */
  locked?: string;
  /** More words for the tooltip. */
  title?: string;
}

export interface TreeHandlers {
  toggle: (row: LibraryRow) => void;
  /** A single click opens a preview tab, a double click and "Open in new tab" one that stays. */
  open: (row: LibraryRow, permanent: boolean) => void;
  menu: (row: LibraryRow) => RowMenuItem[];
  rename: (row: LibraryRow, name: string | null) => void;
  /** "Add a request" in an empty project or collection. */
  addRequest: (row: LibraryRow) => void;
}

interface Props {
  rows: readonly LibraryRow[];
  /** The item on screen. */
  active: RowKey | null;
  renaming: RowKey | null;
  info: ReadonlyMap<RowKey, RowInfo>;
  handlers: TreeHandlers;
}

const KIND_WORD: Partial<Record<LibraryRowKind, string>> = { project: "project", suite: "suite", flow: "flow", tool: "tool" };

/** The accessible name of a row: its name, then what it is and how it is doing. A request is its name alone. */
function rowLabel(row: LibraryRow, info: RowInfo | undefined): string {
  return [
    row.name,
    KIND_WORD[row.kind],
    info?.running ? "running" : info?.tone && (info.result || (info.tone === "ok" ? "passed" : "")),
    info?.next && `next run ${info.next}`,
    info?.skipped,
    info?.locked && `locked to ${info.locked}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** The tree of the library: projects with their collections, folders, requests, examples, suites, flows and tools. */
export function LibraryTree({ rows, active, renaming, info, handlers }: Props) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const treeRef = useRef<HTMLUListElement>(null);
  const flat = useMemo(() => visibleRows(rows), [rows]);
  const ids = useMemo(() => new Set(flat.map((r) => r.id)), [flat]);
  const stop = focusedId && ids.has(focusedId) ? focusedId : active && ids.has(active) ? active : flat[0]?.id;
  const focusRow = (id: string | null | undefined) => id && treeRef.current?.querySelector<HTMLElement>(`[data-tree-id="${CSS.escape(id)}"]`)?.focus();

  // A row that goes away with the focus in it hands it to its neighbour. The browser says nothing when that happens.
  const within = useRef(false);
  const before = useRef<readonly VisibleTreeRow[]>(flat);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = flat;
    if (within.current && document.activeElement === document.body && focusedId && was !== flat) focusRow(ids.has(focusedId) ? focusedId : rowAfter(was, flat, focusedId));
  }, [flat]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLUListElement>) => {
    if (!(event.target instanceof HTMLElement) || event.target.matches("input") || event.ctrlKey || event.metaKey || event.altKey) return;
    const item = event.target.closest<HTMLElement>("[data-tree-id]");
    const id = item?.dataset.treeId;
    if (!item || !id) return;
    const row = byId.current.get(id);
    const action = treeKeyAction(flat as VisibleTreeRow[], id, event.key);
    if (action) {
      event.preventDefault();
      if (action.toggle !== undefined && row) handlers.toggle(row);
      if (action.focus) focusRow(action.focus);
    } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      item.querySelector<HTMLButtonElement>(".tree-menu-btn")?.click();
    } else if (event.target === item && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      item.querySelector<HTMLButtonElement>(".tree-main")?.click();
    }
  };

  const byId = useRef(new Map<string, LibraryRow>());
  byId.current = useMemo(() => {
    const map = new Map<string, LibraryRow>();
    const visit = (list: readonly LibraryRow[]) => {
      for (const row of list) {
        map.set(row.key, row);
        if (row.children) visit(row.children);
      }
    };
    visit(rows);
    return map;
  }, [rows]);

  const [menu, setMenu] = useState<{ id: string; x: number; y: number; items: RowMenuItem[] } | null>(null);
  const latest = useRef(handlers);
  latest.current = handlers;
  /** The same functions at every render, so a row draws again only when it changed. */
  const [act] = useState<RowActions>(() => ({
    toggle: (id) => {
      const row = byId.current.get(id);
      if (row) latest.current.toggle(row);
    },
    open: (id, permanent) => {
      const row = byId.current.get(id);
      if (row) latest.current.open(row, permanent);
    },
    rename: (id, name) => {
      const row = byId.current.get(id);
      if (row) latest.current.rename(row, name);
      if (within.current) window.setTimeout(() => (document.activeElement === document.body || !document.activeElement) && focusRow(id), 0);
    },
    menu: (id, e) => {
      e.preventDefault();
      e.stopPropagation();
      const row = byId.current.get(id);
      if (!row) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const byPointer = e.type === "contextmenu";
      setFocusedId(id);
      setMenu({ id, x: byPointer ? e.clientX : rect.right - 4, y: byPointer ? e.clientY : rect.bottom + 2, items: latest.current.menu(row) });
    },
  }));

  const renderRow = (row: LibraryRow, level: number): React.ReactNode => {
    const about = info.get(row.key);
    const depth = level - 1;
    const empty = row.open && row.children?.length === 0;
    return (
      <li
        key={row.key}
        role="treeitem"
        tabIndex={row.key === stop ? 0 : -1}
        aria-label={rowLabel(row, about)}
        aria-level={level}
        aria-expanded={row.open}
        aria-current={row.key === active ? "true" : undefined}
        data-tree-id={row.key}
        data-kind={row.kind}
        data-beside={row.beside ? "" : undefined}
      >
        <TreeRowBody
          rowId={row.key}
          kind={row.kind}
          name={row.name}
          depth={depth}
          beside={row.beside}
          open={row.open}
          count={row.count}
          method={row.method}
          hint={row.kind === "request" ? row.url || row.name : row.kind === "example" ? `Example of ${row.url}` : [row.name, about?.title].filter(Boolean).join("\n")}
          status={row.status}
          active={row.key === active}
          renaming={row.key === renaming}
          menuOpen={menu?.id === row.key}
          running={about?.running}
          tone={about?.tone}
          result={about?.result}
          next={about?.next}
          nextTitle={about?.nextTitle}
          locked={about?.locked}
          act={act}
        />
        {about?.skipped && (
          <p className="tree-note small" style={indent(depth)}>
            <AlertIcon size={11} /> {about.skipped}
          </p>
        )}
        {row.children && (
          <div role="group">
            <TreeChildren open={!!row.open} rows={countRows(row.children)}>
              {row.children.map((child) => renderRow(child, level + 1))}
              {empty && (
                <li className="tree-empty small" role="none" style={indent(depth + 1)}>
                  {row.kind === "folder" ? (
                    <span className="muted">Empty folder</span>
                  ) : (
                    <Button variant="link" size="xs" className="h-auto p-0" onClick={() => handlers.addRequest(row)}>
                      Add a request
                    </Button>
                  )}
                </li>
              )}
            </TreeChildren>
          </div>
        )}
      </li>
    );
  };

  return (
    <div
      className="library-tree"
      onFocus={(e) => {
        within.current = true;
        const id = e.target.closest<HTMLElement>("[data-tree-id]")?.dataset.treeId;
        if (id) setFocusedId(id);
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) within.current = false;
      }}
      onMouseDown={() => (within.current = true)}
    >
      <ul className="tree root" role="tree" aria-label="Library" ref={treeRef} onKeyDown={onKeyDown}>
        {rows.map((row) => renderRow(row, 1))}
      </ul>
      {menu && <TreeMenu {...menu} onDone={() => setMenu(null)} onChosen={() => window.setTimeout(() => (document.activeElement === document.body || !document.activeElement) && focusRow(menu.id), 0)} />}
    </div>
  );
}

interface RowActions {
  toggle: (id: string) => void;
  open: (id: string, permanent: boolean) => void;
  rename: (id: string, name: string | null) => void;
  menu: (id: string, e: React.MouseEvent) => void;
}

interface BodyProps extends Pick<LibraryRow, "kind" | "name" | "open" | "count" | "method" | "status" | "beside">, Pick<RowInfo, "running" | "tone" | "result" | "next" | "nextTitle" | "locked"> {
  rowId: RowKey;
  depth: number;
  hint: string;
  active: boolean;
  renaming: boolean;
  menuOpen: boolean;
  act: RowActions;
}

/** One row. All its props are plain values, so an edit elsewhere draws nothing here. */
const TreeRowBody = memo(function TreeRowBody({ rowId: id, kind, name, depth, beside, open, count, method, hint, status, active, renaming, menuOpen, running, tone, result, next, nextTitle, locked, act }: BodyProps) {
  const folds = kind === "project" || kind === "collection" || kind === "folder";
  const icon =
    kind === "request" ? <MethodTag method={method ?? ""} />
    : kind === "folder" ? <FolderIcon />
    : kind === "example" ? <ExampleIcon />
    : kind === "suite" ? <TestingIcon size={15} className="tree-icon" />
    : kind === "flow" ? <FlowsIcon size={15} className="tree-icon" />
    : kind === "tool" ? <ToolsIcon size={15} className="tree-icon" />
    : null;
  return (
    <div className={`tree-row ${kind} ${active ? "active" : ""} ${menuOpen ? "menu-open" : ""} ${beside ? "beside" : ""}`} style={indent(depth, folds || beside)} onContextMenu={(e) => act.menu(id, e)}>
      {kind === "request" && (
        <Button
          variant="ghost"
          size="icon-xs"
          className={`tree-toggle h-5 w-4 p-0 ${open === undefined ? "invisible" : ""}`}
          onClick={() => act.toggle(id)}
          aria-label={`Examples of ${name}`}
          aria-expanded={open}
          tabIndex={-1}
        >
          <Chevron open={!!open} />
        </Button>
      )}
      {(kind === "suite" || kind === "flow" || kind === "tool") && !beside && <span className="tree-toggle" aria-hidden />}
      {renaming ? (
        <span className="tree-main">
          {folds && <Chevron open={!!open} />}
          {icon}
          <RenameInput initial={name} onDone={(next) => act.rename(id, next)} />
        </span>
      ) : (
        <Button
          variant="ghost"
          tabIndex={-1}
          className="tree-main h-auto flex-1 min-w-0 justify-start gap-1.5 rounded-[6px] border-0 bg-transparent px-1 py-0 text-left font-normal text-inherit hover:bg-transparent hover:text-inherit"
          onClick={() => (folds ? act.toggle(id) : act.open(id, false))}
          onDoubleClick={folds ? undefined : () => act.open(id, true)}
          title={hint}
          aria-expanded={folds ? !!open : undefined}
        >
          {folds && <Chevron open={!!open} />}
          {icon}
          <span className="tree-label min-w-[64px] flex-1 truncate">{name}</span>
          {count !== undefined && kind !== "project" && <span className="tree-count">{count}</span>}
          {status !== undefined && (
            <Badge
              variant={String(status)[0] === "2" ? "success" : String(status)[0] === "4" || String(status)[0] === "5" ? "destructive" : "secondary"}
              className="px-1 py-0 text-[10px] font-mono leading-tight"
            >
              {status}
            </Badge>
          )}
          {locked && (
            <span className="tree-lock" title={`Locked to ${locked}`}>
              <LockIcon size={12} />
            </span>
          )}
          {next && !(tone === "bad" && result) && (
            <span className="tree-next shrink-0 gap-1 whitespace-nowrap text-[11px]" title={nextTitle}>
              <ClockIcon size={11} className="shrink-0" /> <span>{next}</span>
            </span>
          )}
          {running ? (
            <span className="pulse-dot" title="Running" />
          ) : tone ? (
            <span className={`tree-result tone-${tone}`} title="The last run">
              {tone === "ok" ? <CheckIcon size={12} className="shrink-0" /> : tone === "bad" && !result ? <CrossIcon size={11} className="shrink-0" /> : result}
            </span>
          ) : null}
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon-xs"
        className="icon-btn tree-menu-btn size-6 min-w-6 min-h-6 rounded-[4px] p-0"
        tabIndex={-1}
        aria-label={`Actions for ${name}`}
        title="More actions"
        onClick={(e) => act.menu(id, e)}
      >
        <MoreHorizontal className="size-3.5" aria-hidden />
      </Button>
    </div>
  );
});

function TreeMenu({ x, y, items, onDone, onChosen }: { x: number; y: number; items: RowMenuItem[]; onDone: () => void; onChosen: () => void }) {
  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (!open) onDone();
      }}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden
          style={{ position: "fixed", left: x, top: y, width: 0, height: 0, pointerEvents: "none" }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={2}
        collisionPadding={8}
        className="min-w-[168px]"
        aria-label="Actions"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onChosen();
        }}
      >
        {items.map((m, i) => (
          <Fragment key={m.label}>
            {m.separated && i > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem
              variant={m.danger ? "destructive" : "default"}
              disabled={!!m.note || !!m.off}
              title={m.note ?? m.off ?? undefined}
              className={m.note ? "text-muted-foreground" : undefined}
              onSelect={() => {
                onDone();
                m.run();
                onChosen();
              }}
            >
              {m.label}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The method in the tree: DELETE and OPTIONS are shortened to fit the column; the full name stays in the tooltip and for screen readers. */
function MethodTag({ method }: { method: string }) {
  const short = method === "DELETE" ? "DEL" : method === "OPTIONS" ? "OPT" : method;
  return (
    <span className={`method m-${method.toLowerCase()}`} title={short === method ? undefined : method}>
      <span aria-hidden={short !== method ? true : undefined}>{short}</span>
      {short !== method && <span className="visually-hidden">{method}</span>}
    </span>
  );
}

/** A row that folds starts with its arrow, and an item beside a collection with its icon in the same place. Every other row leaves room for one, so it needs a step less. */
function indent(depth: number, folds = false): React.CSSProperties {
  return { paddingLeft: Math.max(0, folds ? depth : depth - 1) * 12 };
}

function Chevron({ open }: { open: boolean }) {
  return (
    <ChevronRight
      className={`chevron size-3 shrink-0 transition-transform duration-100 ${open ? "open rotate-90" : ""}`}
      aria-hidden="true"
    />
  );
}

function FolderIcon() {
  return <Folder className="tree-icon folder-icon size-3.5 shrink-0" aria-hidden="true" />;
}

function ExampleIcon() {
  return <FileText className="tree-icon example-icon size-3 shrink-0" aria-hidden="true" />;
}

function RenameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  // Focus after the menu that started the rename has closed and handed focus back to its button (useEscape),
  // otherwise that hand-back blurs this input and ends the rename at once.
  useEffect(() => {
    const t = window.setTimeout(() => {
      input.current?.focus();
      input.current?.select();
    }, 0);
    return () => window.clearTimeout(t);
  }, []);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };
  return (
    <Input
      className="tree-rename h-6 px-1.5 py-0 text-xs"
      ref={input}
      value={value}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(value);
        if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        }
      }}
      aria-label="New name"
    />
  );
}
