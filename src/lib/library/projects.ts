import type { Collection } from "../collections";
import type { Flow } from "../flows/types";
import { newId } from "../ids";
import { isPlainObject, load, save } from "../storage";
import type { SavedSuite } from "../testing/types";
import type { Tool } from "../tools/types";

/** The top level of the library. It holds collections, suites, flows and tools. Environments and certificates have no project. */
export interface Project {
  id: string;
  name: string;
}

/** The items that live in a project. Requests and examples live in their collection. */
export interface LibraryLists {
  collections: Collection[];
  suites: SavedSuite[];
  flows: Flow[];
  tools: Tool[];
}
export type HomedList = keyof LibraryLists;
export const HOMED_LISTS = ["collections", "suites", "flows", "tools"] as const satisfies readonly HomedList[];

export interface LibraryState extends LibraryLists {
  /** Never empty. */
  projects: Project[];
}

export const PROJECTS_KEY = "rest-runner.projects";
export const MAX_PROJECTS = 100;
export const MAX_PROJECT_NAME = 200;
export const FIRST_NAME = "My project";

export const projectName = (name: string, fallback = "New project") => name.trim().slice(0, MAX_PROJECT_NAME) || fallback;
export const newProject = (name: string): Project => ({ id: newId(), name: projectName(name) });

export function cleanProjects(input: unknown): Project[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: Project[] = [];
  for (const p of input) {
    if (!isPlainObject(p) || typeof p.id !== "string" || p.id === "" || seen.has(p.id) || out.length === MAX_PROJECTS) continue;
    seen.add(p.id);
    out.push({ id: p.id, name: projectName(typeof p.name === "string" ? p.name : "", "Project") });
  }
  return out;
}

export const saveProjects = (projects: Project[]) => save(PROJECTS_KEY, projects);

/** The stored projects. The first start, and one that finds nothing usable, makes a project for everything there is. */
export function loadProjects(): Project[] {
  const stored = cleanProjects(load<unknown>(PROJECTS_KEY, null));
  if (stored.length > 0) return stored;
  const first = [newProject(FIRST_NAME)];
  // At once, so an item stored before the next change of a project already names one that the next start knows.
  saveProjects(first);
  return first;
}

/** For the cleaners of the four lists: the field as it was stored. Which project it means is settled by the library store. */
export const storedHome = (x: unknown): { projectId?: string } => {
  const id = (x as { projectId?: unknown } | null)?.projectId;
  return typeof id === "string" ? { projectId: id } : {};
};

/** The same item without a project, for a file that does not carry projects. */
export function withoutHome<T extends { projectId?: string }>(item: T): T {
  if (!("projectId" in item)) return item;
  const { projectId: _, ...rest } = item;
  return rest as T;
}

/** The projects as a file carries them. One that nobody named says nothing, so its file is like one from before projects. */
export const projectsForFile = (projects: readonly Project[] = []): readonly Project[] => (projects.length > 1 || (projects[0] && projects[0].name !== FIRST_NAME) ? projects : []);

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Where a project of a file lands: the one that is here with its id, else with its name, else a new one. Null when there is no room for one. */
export function landProject(projects: Project[], wanted: Project): { projects: Project[]; landed: Project | null; added: boolean } {
  const here = projects.find((p) => p.id === wanted.id) ?? projects.find((p) => sameName(p.name, wanted.name));
  if (here) return { projects, landed: here, added: false };
  if (projects.length >= MAX_PROJECTS) return { projects, landed: null, added: false };
  const landed = { id: wanted.id, name: wanted.name };
  return { projects: [...projects, landed], landed, added: true };
}

interface Homed {
  id: string;
  projectId?: string;
}

/**
 * Puts every item in exactly one project that exists. An item that was there before keeps its project, whatever copy of it a change
 * brings back, unless `move`: only a move changes it. A new item without a project goes into `open`. One whose project is gone goes
 * into the first. Lists where nothing had to change stay the same arrays.
 */
export function settleHomes(now: LibraryState | null, next: LibraryState, { open, move = false }: { open?: string | null; move?: boolean } = {}): LibraryState {
  const kept = cleanProjects(next.projects);
  const projects = kept.length === next.projects.length && kept.length > 0 ? next.projects : kept.length > 0 ? kept : (now?.projects.slice(0, 1) ?? [newProject(FIRST_NAME)]);
  const known = new Set(projects.map((p) => p.id));
  const first = projects[0].id;
  const fallback = open && known.has(open) ? open : first;
  const settle = <T extends Homed>(items: T[], before: T[] | undefined): T[] => {
    if (items === before && now?.projects === projects) return items;
    const was = new Map(before?.map((x) => [x.id, x.projectId]));
    const homes = new Map<string, string>();
    let changed = false;
    const out = items.map((item) => {
      const old = was.get(item.id);
      const wanted = !move && old !== undefined && known.has(old) ? old : item.projectId;
      const home = homes.get(item.id) ?? (wanted === undefined ? fallback : known.has(wanted) ? wanted : first);
      homes.set(item.id, home);
      if (item.projectId === home) return item;
      changed = true;
      return { ...item, projectId: home };
    });
    return changed ? out : items;
  };
  const lists = {
    collections: settle(next.collections, now?.collections),
    suites: settle(next.suites, now?.suites),
    flows: settle(next.flows, now?.flows),
    tools: settle(next.tools, now?.tools),
  };
  if (projects === next.projects && HOMED_LISTS.every((l) => lists[l] === next[l])) return next;
  return { ...next, projects, ...lists };
}

// ---- Changes, for `libraryStore.update` ------------------------------------------

export const isEmptyProject = (state: LibraryState, projectId: string) => HOMED_LISTS.every((list) => !(state[list] as Homed[]).some((x) => x.projectId === projectId));

export function moveItem(now: LibraryState, list: HomedList, id: string, projectId: string): LibraryState {
  const items = now[list] as Homed[];
  if (!now.projects.some((p) => p.id === projectId) || !items.some((x) => x.id === id && x.projectId !== projectId)) return now;
  return { ...now, [list]: items.map((x) => (x.id === id ? { ...x, projectId } : x)) };
}

export function addProject(now: LibraryState, project: Project, at = now.projects.length): LibraryState {
  if (now.projects.length >= MAX_PROJECTS || now.projects.some((p) => p.id === project.id)) return now;
  return { ...now, projects: [...now.projects.slice(0, at), project, ...now.projects.slice(at)] };
}

export function renameProject(now: LibraryState, id: string, name: string): LibraryState {
  const clean = projectName(name, "");
  if (clean === "" || !now.projects.some((p) => p.id === id && p.name !== clean)) return now;
  return { ...now, projects: now.projects.map((p) => (p.id === id ? { ...p, name: clean } : p)) };
}

/** Only an empty project goes, and never the last one. */
export function removeProject(now: LibraryState, id: string): LibraryState {
  if (now.projects.length < 2 || !isEmptyProject(now, id)) return now;
  return { ...now, projects: now.projects.filter((p) => p.id !== id) };
}

/** A new project, right after its old one, that holds the collection and has its name. */
export function splitCollection(now: LibraryState, collectionId: string, project: Project): LibraryState {
  const collection = now.collections.find((c) => c.id === collectionId);
  if (!collection) return now;
  const added = addProject(now, project, now.projects.findIndex((p) => p.id === collection.projectId) + 1);
  return added === now ? now : moveItem(added, "collections", collectionId, project.id);
}
