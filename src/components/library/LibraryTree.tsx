import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { countRows, rowAfter, visibleRows, type LibraryRow, type LibraryRowKind, type RowKey } from "../../lib/library/libraryTree";
import type { RowMenuItem } from "../../lib/library/rowMenu";
import { treeKeyAction, type VisibleTreeRow } from "../../lib/treeMotion";
import { ExitDiv } from "../ExitDiv";
import { AlertIcon, CheckIcon, ClockIcon, CrossIcon, FlowsIcon, LockIcon, MoreIcon, TestingIcon, ToolsIcon } from "../shell/Icons";
import { TreeChildren } from "../TreeChildren";
import { useEscape } from "../useEscape";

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
                    <button className="link-btn" onClick={() => handlers.addRequest(row)}>
                      Add a request
                    </button>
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
        <button className={`tree-toggle ${open === undefined ? "invisible" : ""}`} onClick={() => act.toggle(id)} aria-label={`Examples of ${name}`} aria-expanded={open} tabIndex={-1}>
          <Chevron open={!!open} />
        </button>
      )}
      {(kind === "suite" || kind === "flow" || kind === "tool") && !beside && <span className="tree-toggle" aria-hidden />}
      {renaming ? (
        <span className="tree-main">
          {folds && <Chevron open={!!open} />}
          {icon}
          <RenameInput initial={name} onDone={(next) => act.rename(id, next)} />
        </span>
      ) : (
        <button
          tabIndex={-1}
          className="tree-main"
          onClick={() => (folds ? act.toggle(id) : act.open(id, false))}
          onDoubleClick={folds ? undefined : () => act.open(id, true)}
          title={hint}
          aria-expanded={folds ? !!open : undefined}
        >
          {folds && <Chevron open={!!open} />}
          {icon}
          <span className="tree-label">{name}</span>
          {count !== undefined && kind !== "project" && <span className="tree-count">{count}</span>}
          {status !== undefined && <span className={`tree-status s${String(status)[0]}`}>{status}</span>}
          {locked && (
            <span className="tree-lock" title={`Locked to ${locked}`}>
              <LockIcon size={12} />
            </span>
          )}
          {next && (
            <span className="tree-next" title={nextTitle}>
              <ClockIcon size={11} /> {next}
            </span>
          )}
          {running ? (
            <span className="pulse-dot" title="Running" />
          ) : tone ? (
            <span className={`tree-result tone-${tone}`} title="The last run">
              {tone === "ok" ? <CheckIcon size={12} /> : tone === "bad" && !result ? <CrossIcon size={11} /> : result}
            </span>
          ) : null}
        </button>
      )}
      <button className="icon-btn tree-menu-btn" tabIndex={-1} aria-label={`Actions for ${name}`} title="More actions" onClick={(e) => act.menu(id, e)}>
        <MoreIcon size={16} />
      </button>
    </div>
  );
});

function TreeMenu({ x, y, items, onDone, onChosen }: { x: number; y: number; items: RowMenuItem[]; onDone: () => void; onChosen: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useEscape(onDone);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setPos({ left: Math.max(4, Math.min(x, window.innerWidth - el.offsetWidth - 8)), top: Math.max(4, Math.min(y, window.innerHeight - el.offsetHeight - 8)) });
  }, [x, y]);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onDone();
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === "ArrowDown" ? (i + 1) % buttons.length : e.key === "ArrowUp" ? (i - 1 + buttons.length) % buttons.length : e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : -1;
    if (e.key === "Tab") onDone();
    if (to < 0) return;
    e.preventDefault();
    e.stopPropagation();
    buttons[to]?.focus();
  };
  return (
    <ExitDiv ref={ref} className="menu rr-pop rr-pop-tl" style={pos} role="menu" aria-label="Actions" onKeyDown={onKeyDown}>
      {items.map((m) => (
        <button
          key={m.label}
          className={`${m.danger ? "danger" : ""} ${m.note ? "menu-note" : ""} ${m.separated ? "separated" : ""}`.trim()}
          role="menuitem"
          disabled={!!m.note || !!m.off}
          title={m.note ?? m.off ?? undefined}
          onClick={() => {
            onDone();
            m.run();
            onChosen();
          }}
        >
          {m.label}
        </button>
      ))}
    </ExitDiv>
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
    <svg className={`chevron ${open ? "open" : ""}`} width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path fill="currentColor" d="M6.22 3.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.75.75 0 0 1-1.06-1.06L9.94 8 6.22 4.28a.75.75 0 0 1 0-1.06Z" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg className="tree-icon folder-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M1.75 1A1.75 1.75 0 0 0 0 2.75v10.5C0 14.216.784 15 1.75 15h12.5A1.75 1.75 0 0 0 16 13.25v-8.5A1.75 1.75 0 0 0 14.25 3H7.5a.25.25 0 0 1-.2-.1l-.9-1.2C6.07 1.26 5.55 1 5 1H1.75Z"
      />
    </svg>
  );
}

function ExampleIcon() {
  return (
    <svg className="tree-icon example-icon" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M2 1.75C2 .784 2.784 0 3.75 0h6.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0 1 13.25 16h-9.5A1.75 1.75 0 0 1 2 14.25Zm1.75-.25a.25.25 0 0 0-.25.25v12.5c0 .138.112.25.25.25h9.5a.25.25 0 0 0 .25-.25V6h-2.75A1.75 1.75 0 0 1 9 4.25V1.5Zm6.75.062V4.25c0 .138.112.25.25.25h2.688Z"
      />
    </svg>
  );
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
    <input
      className="tree-rename"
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
