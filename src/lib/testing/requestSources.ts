import type { Collection, TreeNode } from "../collections";
import type { RequestLookup } from "../flows/flows";
import { libraryStore } from "../library/libraryStore";
import type { RequestDef } from "../types";

/** A saved request (or one of its examples) that a test case can be made from. */
export interface PickableRequest {
  id: string;
  /** Collection and folder names, then the request name; examples add their own name last. */
  path: string[];
  request: RequestDef;
  isExample: boolean;
}

function walk(items: TreeNode[], path: string[], out: PickableRequest[]) {
  for (const item of items) {
    if (item.kind === "folder") {
      walk(item.items, [...path, item.name], out);
      continue;
    }
    const req = item.request;
    out.push({ id: req.id, path: [...path, req.name], request: req, isExample: false });
    for (const ex of item.examples) out.push({ id: ex.id, path: [...path, req.name, ex.name], request: { ...ex.request, name: `${req.name} – ${ex.name}` }, isExample: true });
  }
}

/** Lists saved requests from the Requests section, folders and examples included. */
export function listPickableRequests(collections: Collection[] = libraryStore.get().collections): PickableRequest[] {
  const out: PickableRequest[] = [];
  for (const c of collections) walk(c.items, [c.name], out);
  return out;
}

/** Finds a saved request or example by its id. */
export function requestLookup(collections: Collection[] = libraryStore.get().collections): RequestLookup {
  const byId = new Map(listPickableRequests(collections).map((r) => [r.id, r.request]));
  return (id) => byId.get(id) ?? null;
}
