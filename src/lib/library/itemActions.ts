import { editFlow } from "../flows/flowView";
import { usedByLabel, flowsUsingSuiteOrItsCases } from "../flows/usedBy";
import { newFlow } from "../flows/flows";
import { newId } from "../ids";
import { reinsert, removeById } from "../listUndo";
import { watch } from "../runs/registry";
import { newSuite } from "../testing/suites";
import { suiteViews } from "../testing/suiteView";
import { buildSessions, toolSessions } from "../tools/session";
import { changeTools, forgetTool, patchTool, savedTool, setDraft, toolViews } from "../tools/toolView";
import { newTool } from "../tools/tools";
import { holdDeleted } from "./deleted";
import { libraryStore, updateList } from "./libraryStore";
import type { Said } from "./projectActions";
import type { ItemKind } from "./tabs";

/** What the sidebar and the editors do with a whole suite, flow or tool. */

export interface Deleted extends Said {
  onExpire?: () => void;
}

const inProject = (projectId?: string) => (projectId ? { projectId } : {});

/** Makes an empty item, in the open project unless another is given, and returns its id. */
export function createItem(kind: ItemKind, projectId?: string): string {
  if (kind === "suite") {
    const suite = { ...newSuite(), ...inProject(projectId) };
    updateList("suites", (list) => [...list, suite]);
    return suite.id;
  }
  if (kind === "flow") {
    const flow = { ...newFlow(), ...inProject(projectId) };
    updateList("flows", (list) => [...list, flow]);
    return flow.id;
  }
  const tool = { ...newTool(), ...inProject(projectId) };
  changeTools((now) => ({ ...now, tools: [...now.tools, tool] }));
  return tool.id;
}

export function renameItem(kind: ItemKind, id: string, name: string): void {
  if (kind === "suite") updateList("suites", (list) => list.map((s) => (s.id === id ? { ...s, name } : s)));
  else if (kind === "flow") {
    const flow = libraryStore.get().flows.find((f) => f.id === id);
    if (flow) editFlow({ ...flow, name });
  } else patchTool(id, (t) => ({ ...t, name }));
}

/** Copies a suite or a flow beside the original and returns the id of the copy. */
export function duplicateItem(kind: "suite" | "flow", id: string): string | null {
  const now = libraryStore.get();
  if (kind === "suite") {
    const suite = now.suites.find((s) => s.id === id);
    if (!suite) return null;
    const copy = { ...structuredClone(suite), id: newId(), name: `${suite.name} copy` };
    updateList("suites", (list) => [...list, copy]);
    return copy.id;
  }
  const flow = now.flows.find((f) => f.id === id);
  if (!flow) return null;
  const copy = { ...structuredClone(flow), id: newId(), name: `${flow.name} copy` };
  // Schedule steps get new ids so the copy keeps its own schedule state.
  const ids = new Map(copy.nodes.map((n) => [n.id, n.type === "schedule" ? newId() : n.id]));
  copy.nodes = copy.nodes.map((n) => ({ ...n, id: ids.get(n.id)! }));
  copy.edges = copy.edges.map((e) => ({ ...e, source: ids.get(e.source)!, target: ids.get(e.target)! }));
  updateList("flows", (list) => [...list, copy]);
  return copy.id;
}

/** Why an item cannot be deleted now, or null. */
export function whyNotDeletable(kind: ItemKind, id: string): string | null {
  if (kind === "tool") {
    const { running, recording } = toolSessions.get(id).getState();
    const sampling = buildSessions.get(id).getState().running;
    return running || recording || sampling ? "Stop the lookup first" : null;
  }
  if (kind === "suite" && suiteViews.get(id).trying) return "Stop the run first";
  return watch(`${kind}:${id}`)?.running ? "Stop the run first" : null;
}

/** Deletes an item. `onUndo` puts it back where it was. Null when it is gone already. */
export function deleteItem(kind: ItemKind, id: string): Deleted | null {
  const now = libraryStore.get();
  if (kind === "suite") {
    const taken = removeById(now.suites, id);
    if (!taken) return null;
    const uses = flowsUsingSuiteOrItsCases(now.flows, id);
    const held = holdDeleted(taken.item);
    updateList("suites", (list) => list.filter((s) => s.id !== id));
    return {
      message: `Deleted the suite "${taken.item.name}"${uses.length ? `. ${usedByLabel(uses)}` : ""}`,
      onUndo: () => held.putBack((list, back) => reinsert(list, back, taken.index)),
      onExpire: held.end,
    };
  }
  if (kind === "flow") {
    const taken = removeById(now.flows, id);
    if (!taken) return null;
    updateList("flows", (list) => list.filter((f) => f.id !== id));
    return { message: `Deleted the flow "${taken.item.name || "(unnamed)"}"`, onUndo: () => updateList("flows", (list) => reinsert(list, taken.item, taken.index)) };
  }
  const taken = savedTool(id) && removeById(now.tools, id);
  if (!taken) return null;
  const { draft } = toolViews.get(id);
  changeTools((s) => ({ ...s, tools: s.tools.filter((t) => t.id !== id) }));
  const end = forgetTool(id);
  return {
    message: `Deleted the tool "${taken.item.name || "(unnamed)"}"`,
    onUndo: () => {
      end(true);
      if (savedTool(id)) return;
      changeTools((s) => ({ ...s, tools: reinsert(s.tools, taken.item, taken.index) }));
      if (draft) setDraft(id, draft);
    },
    onExpire: () => end(false),
  };
}
