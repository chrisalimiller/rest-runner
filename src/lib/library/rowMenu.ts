import type { Destination } from "../collections";
import { usedByLabel } from "../tools/usage";
import type { HomedList } from "./projects";
import { rowKey, type LibraryRow, type RowKey } from "./libraryTree";
import type { ItemKind } from "./tabs";

/** The commands of a row in the library. Built when its menu opens. */

export interface RowMenuItem {
  label: string;
  danger?: boolean;
  separated?: boolean;
  /** Why it cannot be done now. */
  off?: string | null;
  /** A line of information, not a command. */
  note?: string;
  run: () => void;
}

export interface RowCommands {
  open: () => void;
  rename: (row: RowKey) => void;
  newRequest: (dest: Destination) => void;
  newFolder: (dest: Destination) => void;
  /** A request or folder in a project that has no collection yet. */
  newInProject: (what: "request" | "folder") => void;
  newItem: (what: "collection" | ItemKind, projectId: string) => void;
  makeTool: () => void;
  addExample: () => void;
  duplicate: () => void;
  /** To another collection or folder. */
  move: () => void;
  moveToProject: (list: HomedList, id: string, name: string) => void;
  split: (collectionId: string) => void;
  exportItem: (withSamples?: boolean) => void;
  /** `label` as the question about it names it. */
  remove: (row: RowKey, label: string) => void;
}

interface About {
  /** Summary label for a request's uses, e.g. "Used by 2 suites, 1 flow". */
  usedByLabel?: string;
  /** Names of the suites, flows and tools that use the request or its examples. */
  usedBy: readonly string[];
  projectCount: number;
  /** Why a project, suite, flow or tool cannot be deleted now. */
  whyKept: string | null;
}

const LISTS: Record<ItemKind, HomedList> = { suite: "suites", flow: "flows", tool: "tools" };

export function rowMenu(row: LibraryRow, c: RowCommands, about: About): RowMenuItem[] {
  const { id, name } = row;
  const rename: RowMenuItem = { label: "Rename", run: () => c.rename(row.key) };
  const collectionItems = (col: { id: string; name: string }, called: string): RowMenuItem[] => [
    ...(about.projectCount > 1 ? [{ label: `Move ${called}to project…`, run: () => c.moveToProject("collections", col.id, col.name) }] : []),
    { label: `Split ${called}into a project`, run: () => c.split(col.id) },
  ];
  const remove = (label: string, what = "Delete", target = row.key): RowMenuItem => ({ label: what, danger: true, run: () => c.remove(target, label) });

  switch (row.kind) {
    case "project": {
      const { only, collections = 0 } = row;
      const inside: RowMenuItem[] =
        collections > 1
          ? []
          : [
              { label: "New request", run: () => (only ? c.newRequest({ collectionId: only.id, folderId: null }) : c.newInProject("request")) },
              { label: "New folder", run: () => (only ? c.newFolder({ collectionId: only.id, folderId: null }) : c.newInProject("folder")) },
            ];
      return [
        ...inside,
        { label: "New collection", run: () => c.newItem("collection", id) },
        { label: "New suite", run: () => c.newItem("suite", id) },
        { label: "New flow", run: () => c.newItem("flow", id) },
        { label: "New tool", run: () => c.newItem("tool", id) },
        { ...rename, separated: true },
        // Its own row is left out, so what belongs to it is here.
        ...(only
          ? [
              { label: "Rename the collection", separated: true, run: () => c.rename(rowKey("collection", only.id)) },
              ...collectionItems(only, "the collection "),
              remove(`the collection "${only.name}" and everything in it`, "Delete the collection", rowKey("collection", only.id)),
            ]
          : []),
        { ...remove(name, "Delete project"), separated: true, off: about.whyKept },
      ];
    }
    case "collection":
      return [
        { label: "New request", run: () => c.newRequest({ collectionId: id, folderId: null }) },
        { label: "New folder", run: () => c.newFolder({ collectionId: id, folderId: null }) },
        rename,
        ...collectionItems({ id, name }, ""),
        remove(`the collection "${name}" and everything in it`),
      ];
    case "folder": {
      const dest = { collectionId: row.collectionId ?? "", folderId: id };
      return [
        { label: "New request", run: () => c.newRequest(dest) },
        { label: "New folder", run: () => c.newFolder(dest) },
        rename,
        { label: "Duplicate", run: c.duplicate },
        { label: "Move to…", run: c.move },
        remove(`the folder "${name}" and everything in it`),
      ];
    }
    case "request": {
      const usedNote = about.usedByLabel ?? (about.usedBy.length > 0 ? usedByLabel(about.usedBy.length) : "");
      return [
        ...(usedNote ? [{ label: usedNote, note: about.usedBy.join(", "), run: () => {} }] : []),
        { label: "Open in new tab", run: c.open },
        { label: "Make a tool from this request", run: c.makeTool },
        { label: "Add example", run: c.addExample },
        { label: "Duplicate", run: c.duplicate },
        rename,
        { label: "Move to…", run: c.move },
        remove(`the request "${name}"${row.count ? " and its examples" : ""}`),
      ];
    }
    case "example":
      return [{ label: "Open in new tab", run: c.open }, rename, { label: "Duplicate", run: c.duplicate }, remove(`the example "${name}"`)];
    default:
      return [
        { label: "Open in new tab", run: c.open },
        ...(row.kind === "tool" ? [] : [{ label: "Duplicate", run: c.duplicate }]),
        rename,
        ...(about.projectCount > 1 ? [{ label: "Move to project…", run: () => c.moveToProject(LISTS[row.kind as ItemKind], id, name) }] : []),
        { label: "Export", run: () => c.exportItem() },
        ...(row.kind === "tool" ? [{ label: "Export with sample answers", run: () => c.exportItem(true) }] : []),
        { ...remove(name), off: about.whyKept },
      ];
  }
}
