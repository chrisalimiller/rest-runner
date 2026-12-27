import { changeTools, setDraft, toolViews } from "../tools/toolView";
import { libraryStore } from "./libraryStore";
import { addProject, isEmptyProject, MAX_PROJECTS, moveItem, newProject, removeProject, renameProject, splitCollection, type HomedList, type Project } from "./projects";

/** What a person does with projects. Each answers the text to show, with its Undo, or null when there is nothing to say. */
export interface Said {
  message: string;
  onUndo?: () => void;
}

const FULL: Said = { message: "Could not save the projects: local storage is full." };
const TOO_MANY: Said = { message: `There are ${MAX_PROJECTS} projects, which is the most.` };
const named = (id: string) => libraryStore.get().projects.find((p) => p.id === id)?.name ?? "";

export function createProject(name = "New project"): { project: Project | null; said: Said | null } {
  if (libraryStore.get().projects.length >= MAX_PROJECTS) return { project: null, said: TOO_MANY };
  const project = newProject(name);
  const { stored } = libraryStore.update((now) => addProject(now, project), { onlyIfStored: true });
  return stored ? { project, said: null } : { project: null, said: FULL };
}

export function changeProjectName(id: string, name: string): Said | null {
  return libraryStore.update((now) => renameProject(now, id, name), { onlyIfStored: true }).stored ? null : FULL;
}

function move(list: HomedList, id: string, projectId: string): boolean {
  // A tool that is being edited keeps its edits: which project it is in is no part of them.
  const stored = changeTools((now) => moveItem(now, list, id, projectId), { onlyIfStored: true, move: true });
  const draft = list === "tools" ? toolViews.get(id).draft : null;
  if (stored && draft) setDraft(id, { ...draft, projectId });
  return stored;
}

export function moveToProject(list: HomedList, id: string, projectId: string): Said | null {
  const item = (libraryStore.get()[list] as { id: string; name: string; projectId?: string }[]).find((x) => x.id === id);
  const from = item?.projectId;
  if (!item || !from || from === projectId) return null;
  if (!move(list, id, projectId)) return FULL;
  return { message: `Moved "${item.name || "(unnamed)"}" to "${named(projectId)}"`, onUndo: () => void move(list, id, from) };
}

/** Gives a collection a project of its own, with the same name. */
export function splitIntoProject(collectionId: string): { project: Project | null; said: Said } {
  const collection = libraryStore.get().collections.find((c) => c.id === collectionId);
  const from = collection?.projectId;
  if (!collection || !from) return { project: null, said: { message: "That collection no longer exists." } };
  if (libraryStore.get().projects.length >= MAX_PROJECTS) return { project: null, said: TOO_MANY };
  const project = newProject(collection.name);
  if (!libraryStore.update((now) => splitCollection(now, collectionId, project), { onlyIfStored: true, move: true }).stored) return { project: null, said: FULL };
  return {
    project,
    said: {
      message: `Split "${project.name}" into a project of its own`,
      // What was put into the project since keeps it there.
      onUndo: () => void libraryStore.update((now) => removeProject(moveItem(now, "collections", collectionId, from), project.id), { move: true }),
    },
  };
}

/** Why a project cannot be deleted now, or null. */
export function whyNotDeleted(id: string): string | null {
  const now = libraryStore.get();
  if (now.projects.length < 2) return "This is the only project.";
  return isEmptyProject(now, id) ? null : "Only an empty project can be deleted. Move or delete what is in it first.";
}

export function deleteProject(id: string): Said {
  const { projects } = libraryStore.get();
  const at = projects.findIndex((p) => p.id === id);
  const why = whyNotDeleted(id);
  if (why || at < 0) return { message: why ?? "That project no longer exists." };
  if (!libraryStore.update((now) => removeProject(now, id), { onlyIfStored: true }).stored) return FULL;
  return { message: `Deleted the project "${projects[at].name}"`, onUndo: () => void libraryStore.update((now) => addProject(now, projects[at], at)) };
}
