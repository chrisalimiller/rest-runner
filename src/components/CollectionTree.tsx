import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MoreIcon } from "./shell/Icons";
import { useEscape } from "./useEscape";
import { usedByLabel } from "../lib/tools/usage";
import { TreeChildren } from "./TreeChildren";
import { ExitDiv } from "./ExitDiv";
import { countVisibleRows, treeKeyAction, visibleTreeRows } from "../lib/treeMotion";
import {
  countRequests,
  type Collection,
  type Destination,
  type FolderNode,
  type RequestExample,
  type RequestNode,
  type TreeNode,
} from "../lib/collections";

export type TreeAction =
  | { type: "new-request"; dest: Destination }
  | { type: "new-folder"; dest: Destination }
  | { type: "add-example"; requestId: string }
  | { type: "rename"; id: string; name: string }
  | { type: "duplicate"; id: string }
  | { type: "move"; id: string }
  | { type: "delete"; id: string; label: string };

interface Props {
  collections: Collection[];
  activeId: string | null;
  expanded: ReadonlySet<string>;
  onToggle: (id: string, open?: boolean) => void;
  renamingId: string | null;
  onRenamingChange: (id: string | null) => void;
  /** A single click opens a preview tab; a double-click or "Open in new tab" passes permanent. */
  onOpenRequest: (node: RequestNode, permanent?: boolean) => void;
  onOpenExample: (node: RequestNode, example: RequestExample, permanent?: boolean) => void;
  onAction: (action: TreeAction) => void;
  onMakeTool?: (requestId: string) => void;
  /** Names of the tools that use any of these saved request or example ids. Requests used by tools say so in their menu. */
  toolsUsing?: (requestIds: string[]) => string[];
}

interface MenuItem {
  label: string;
  danger?: boolean;
  /** A line of information, not a command. */
  note?: string;
  run: () => void;
}

/** The sidebar tree of collections, folders, requests and their examples. */
export function CollectionTree(props: Props) {
  const { collections, expanded, onToggle, onAction, renamingId, onRenamingChange } = props;
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const treeRef = useRef<HTMLUListElement>(null);
  const rows = visibleTreeRows(collections, expanded);
  const stop = rows.find((row) => row.id === focusedId)
    ?? rows.find((row) => row.id === props.activeId)
    ?? rows[0];
  const treeItem = (id: string, label: string, level: number, open?: boolean) => ({
    role: "treeitem",
    tabIndex: id === stop?.id ? 0 : -1,
    "aria-label": label,
    "aria-level": level,
    "aria-expanded": open,
    "aria-current": props.activeId === id ? "true" as const : undefined,
    "data-tree-id": id,
    onFocus: (event: React.FocusEvent<HTMLLIElement>) => {
      if (event.target.closest("[data-tree-id]") === event.currentTarget) setFocusedId(id);
    },
  });

  const onTreeKeys = (event: React.KeyboardEvent<HTMLUListElement>) => {
    if (!(event.target instanceof HTMLElement) || event.target.matches("input")) return;
    const item = event.target.closest<HTMLElement>("[data-tree-id]");
    const id = item?.dataset.treeId;
    if (!item || !id) return;
    const action = treeKeyAction(rows, id, event.key);
    if (action) {
      event.preventDefault();
      if (action.toggle !== undefined) onToggle(id, action.toggle);
      if (action.focus) {
        const target = treeRef.current?.querySelector<HTMLElement>(`[data-tree-id="${CSS.escape(action.focus)}"]`);
        target?.focus();
      }
    } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      item.querySelector<HTMLButtonElement>(".tree-menu-btn")?.click();
    } else if (event.target === item && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      item.querySelector<HTMLButtonElement>(".tree-main")?.click();
    }
  };

  const [menu, setMenu] = useState<{ id: string; x: number; y: number; items: MenuItem[] } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState({ x: 0, y: 0 });
  useEscape(() => setMenu(null), menu !== null);

  const menuLeft = menu ? Math.min(menu.x, window.innerWidth - 170) : 0;
  const menuTop = menu ? Math.min(menu.y, window.innerHeight - 40 * menu.items.length) : 0;
  // The menu is positioned against the window, but inside an animated popover "fixed" is measured from the popover
  // instead, which sends the menu off to the side. Measure where it landed and nudge it onto the click.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) return;
    const r = el.getBoundingClientRect();
    const dx = menuLeft - r.left;
    const dy = menuTop - r.top;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) setShift((s) => ({ x: s.x + dx, y: s.y + dy }));
  }, [menu]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(null);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu]);

  const openMenu = (e: React.MouseEvent, id: string, items: MenuItem[]) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.type === "contextmenu" ? e.clientX : rect.right - 4;
    const y = e.type === "contextmenu" ? e.clientY : rect.bottom + 2;
    setMenu({ id, x, y, items });
  };

  const run = (fn: () => void) => () => {
    setMenu(null);
    fn();
  };

  const containerItems = (dest: Destination, id: string): MenuItem[] => [
    { label: "New request", run: run(() => onAction({ type: "new-request", dest })) },
    { label: "New folder", run: run(() => onAction({ type: "new-folder", dest })) },
    { label: "Rename", run: run(() => onRenamingChange(id)) },
  ];

  const renameInput = (id: string, current: string) => (
    <RenameInput
      initial={current}
      onDone={(name) => {
        onRenamingChange(null);
        if (name !== null && name.trim() !== "" && name !== current) onAction({ type: "rename", id, name: name.trim() });
      }}
    />
  );

  const renderNodes = (collectionId: string, items: TreeNode[], depth: number) =>
    items.map((item) =>
      item.kind === "folder"
        ? renderFolder(collectionId, item, depth)
        : renderRequest(item, depth),
    );

  const renderFolder = (collectionId: string, folder: FolderNode, depth: number) => {
    const open = expanded.has(folder.id);
    const menuItems: MenuItem[] = [
      ...containerItems({ collectionId, folderId: folder.id }, folder.id),
      { label: "Duplicate", run: run(() => onAction({ type: "duplicate", id: folder.id })) },
      { label: "Move to…", run: run(() => onAction({ type: "move", id: folder.id })) },
      { label: "Delete", danger: true, run: run(() => onAction({ type: "delete", id: folder.id, label: `the folder "${folder.name}" and everything in it` })) },
    ];
    return (
      <li key={folder.id} {...treeItem(folder.id, folder.name, depth + 1, open)}>
        <div className={`tree-row ${menu?.id === folder.id ? "menu-open" : ""}`} data-node-id={folder.id} style={indent(depth)} onContextMenu={(e) => openMenu(e, folder.id, menuItems)}>
          {renamingId === folder.id ? (
            <span className="tree-main">
              <Chevron open={open} />
              <FolderIcon />
              {renameInput(folder.id, folder.name)}
            </span>
          ) : (
            <button tabIndex={-1} className="tree-main" onClick={() => onToggle(folder.id)} title={folder.name} aria-expanded={open}>
              <Chevron open={open} />
              <FolderIcon />
              <span className="tree-label">{folder.name}</span>
            </button>
          )}
          <MenuButton label={folder.name} onClick={(e) => openMenu(e, folder.id, menuItems)} />
        </div>
        <div role="group">
          <TreeChildren open={open} rows={countVisibleRows(folder.items, expanded)}>
            {renderNodes(collectionId, folder.items, depth + 1)}
            {folder.items.length === 0 && (
              <li className="tree-empty muted small" style={indent(depth + 1)}>
                Empty folder
              </li>
            )}
          </TreeChildren>
        </div>
      </li>
    );
  };

  const renderRequest = (node: RequestNode, depth: number) => {
    const r = node.request;
    const open = expanded.has(node.id);
    const hasExamples = node.examples.length > 0;
    const usedBy = props.toolsUsing?.([node.id, ...node.examples.map((e) => e.id)]) ?? [];
    const menuItems: MenuItem[] = [
      ...(usedBy.length > 0 ? [{ label: usedByLabel(usedBy.length), note: usedBy.join(", "), run: () => {} }] : []),
      { label: "Open in new tab", run: run(() => props.onOpenRequest(node, true)) },
      ...(props.onMakeTool ? [{ label: "Make a tool from this request", run: run(() => props.onMakeTool?.(node.id)) }] : []),
      { label: "Add example", run: run(() => onAction({ type: "add-example", requestId: node.id })) },
      { label: "Duplicate", run: run(() => onAction({ type: "duplicate", id: node.id })) },
      { label: "Rename", run: run(() => onRenamingChange(node.id)) },
      { label: "Move to…", run: run(() => onAction({ type: "move", id: node.id })) },
      { label: "Delete", danger: true, run: run(() => onAction({ type: "delete", id: node.id, label: `the request "${r.name}"${hasExamples ? " and its examples" : ""}` })) },
    ];
    return (
      <li key={node.id} {...treeItem(node.id, r.name, depth + 1, hasExamples ? open : undefined)}>
        <div
          className={`tree-row ${props.activeId === node.id ? "active" : ""} ${menu?.id === node.id ? "menu-open" : ""}`}
          style={indent(depth)}
          onContextMenu={(e) => openMenu(e, node.id, menuItems)}
        >
          <button
            className={`tree-toggle ${hasExamples ? "" : "invisible"}`}
            onClick={() => onToggle(node.id)}
            aria-label={`Examples of ${r.name}`}
            aria-expanded={hasExamples ? open : undefined}
            tabIndex={-1}
          >
            <Chevron open={open} />
          </button>
          {renamingId === node.id ? (
            <span className="tree-main">
              <MethodTag method={r.method} />
              {renameInput(node.id, r.name)}
            </span>
          ) : (
            <button tabIndex={-1} className="tree-main" onClick={() => props.onOpenRequest(node)} onDoubleClick={() => props.onOpenRequest(node, true)} title={r.url || r.name}>
              <MethodTag method={r.method} />
              <span className="tree-label">{r.name}</span>
              {hasExamples && <span className="tree-count">{node.examples.length}</span>}
            </button>
          )}
          <MenuButton label={r.name} onClick={(e) => openMenu(e, node.id, menuItems)} />
        </div>
        {hasExamples && (
          <div role="group">
            <TreeChildren open={open} rows={node.examples.length}>
              {node.examples.map((ex) => {
                const exItems: MenuItem[] = [
                  { label: "Open in new tab", run: run(() => props.onOpenExample(node, ex, true)) },
                  { label: "Rename", run: run(() => onRenamingChange(ex.id)) },
                  { label: "Duplicate", run: run(() => onAction({ type: "duplicate", id: ex.id })) },
                  { label: "Delete", danger: true, run: run(() => onAction({ type: "delete", id: ex.id, label: `the example "${ex.name}"` })) },
                ];
                return (
                  <li key={ex.id} {...treeItem(ex.id, ex.name, depth + 2)}>
                    <div
                      className={`tree-row example ${props.activeId === ex.id ? "active" : ""} ${menu?.id === ex.id ? "menu-open" : ""}`}
                      style={indent(depth + 1)}
                      onContextMenu={(e) => openMenu(e, ex.id, exItems)}
                    >
                      {renamingId === ex.id ? (
                        <span className="tree-main">
                          <ExampleIcon />
                          {renameInput(ex.id, ex.name)}
                        </span>
                      ) : (
                        <button tabIndex={-1} className="tree-main" onClick={() => props.onOpenExample(node, ex)} onDoubleClick={() => props.onOpenExample(node, ex, true)} title={`Example of ${r.name}`}>
                          <ExampleIcon />
                          <span className="tree-label">{ex.name}</span>
                          {ex.response && <span className={`tree-status s${String(ex.response.status)[0]}`}>{ex.response.status}</span>}
                        </button>
                      )}
                      <MenuButton label={ex.name} onClick={(e) => openMenu(e, ex.id, exItems)} />
                    </div>
                  </li>
                );
              })}
            </TreeChildren>
          </div>
        )}
      </li>
    );
  };

  return (
    <>
      <ul className="tree root" role="tree" aria-label="Collections" ref={treeRef} onKeyDown={onTreeKeys}>
        {collections.map((c) => {
          const open = expanded.has(c.id);
          const menuItems: MenuItem[] = [
            ...containerItems({ collectionId: c.id, folderId: null }, c.id),
            { label: "Delete", danger: true, run: run(() => onAction({ type: "delete", id: c.id, label: `the collection "${c.name}" and everything in it` })) },
          ];
          return (
            <li key={c.id} {...treeItem(c.id, c.name, 1, open)}>
              <div className={`tree-row collection ${menu?.id === c.id ? "menu-open" : ""}`} data-node-id={c.id} onContextMenu={(e) => openMenu(e, c.id, menuItems)}>
                {renamingId === c.id ? (
                  <span className="tree-main">
                    <Chevron open={open} />
                    {renameInput(c.id, c.name)}
                  </span>
                ) : (
                  <button tabIndex={-1} className="tree-main" onClick={() => onToggle(c.id)} title={c.name} aria-expanded={open}>
                    <Chevron open={open} />
                    <span className="tree-label">{c.name}</span>
                    <span className="tree-count">{countRequests(c.items)}</span>
                  </button>
                )}
                <MenuButton label={c.name} onClick={(e) => openMenu(e, c.id, menuItems)} />
              </div>
              <div role="group">
                <TreeChildren open={open} rows={countVisibleRows(c.items, expanded)}>
                  {renderNodes(c.id, c.items, 1)}
                  {c.items.length === 0 && (
                    <li className="tree-empty small" style={indent(1)}>
                      <button className="link-btn" onClick={() => onAction({ type: "new-request", dest: { collectionId: c.id, folderId: null } })}>
                        Add a request
                      </button>
                    </li>
                  )}
                </TreeChildren>
              </div>
            </li>
          );
        })}
      </ul>
      {menu && (
        <ExitDiv ref={menuRef} className="menu rr-pop rr-pop-tl" style={{ left: menuLeft + shift.x, top: menuTop + shift.y }} role="menu">
          {menu.items.map((m) => (
            <button key={m.label} className={`${m.danger ? "danger" : ""} ${m.note ? "menu-note" : ""}`.trim()} onClick={m.run} role="menuitem" disabled={!!m.note} title={m.note}>
              {m.label}
            </button>
          ))}
        </ExitDiv>
      )}
    </>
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

function indent(depth: number): React.CSSProperties {
  return { paddingLeft: depth * 12 };
}

function MenuButton({ label, onClick }: { label: string; onClick: (e: React.MouseEvent) => void }) {
  return (
    <button className="icon-btn tree-menu-btn" tabIndex={-1} aria-label={`Actions for ${label}`} title="More actions" onClick={onClick}>
      <MoreIcon size={16} />
    </button>
  );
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
