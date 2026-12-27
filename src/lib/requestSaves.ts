/** What an explicit save would write, or why it no longer applies to the collections as they are now. */
import {
  addExample, destinations, insertAt, locate, newCollection, newFolder, requestDiffers, setExampleResponse, setExampleSample,
  sampleFromResponse, updateExample, updateRequest, type Collection, type Destination, type SampleResponse, type SentSample, type TreeNode,
} from "./collections";
import type { RequestDef } from "./types";

/** `gone` says why nothing can be written any more; null means there is nothing to tell. */
export type SavePlan = { next: Collection[] } | { gone: string | null };

export type DestinationChoice = { dest: Destination; newFolder?: string } | { newCollection: string };

/** Pending-save keys: one per request for its definition and one for its sample, whatever tab it is in. */
export const saveKey = (requestId: string) => `save:${requestId}`;
export const sampleKey = (requestId: string) => `sample:${requestId}`;
/** Its own key, so that removing an old sample leaves a newer one waiting. */
export const removeSampleKey = (requestId: string) => `remove-sample:${requestId}`;

const stored = (collections: Collection[], id: string): RequestDef | undefined => {
  const found = locate(collections, id);
  return found?.kind === "request" ? found.node.request : found?.kind === "example" ? found.example.request : undefined;
};

const sortKeys = (_key: string, value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value;

/** A definition as a comparable string. A rename alone does not change it. */
const versionOf = (def: RequestDef) => JSON.stringify({ ...def, name: "" }, sortKeys);

/** The stored definition's version, empty once deleted. */
export function storedVersion(collections: Collection[], id: string): string {
  const def = stored(collections, id);
  return def ? versionOf(def) : "";
}

/** Whether storage already has what saving `copy` would write. */
export function holds(collections: Collection[], copy: RequestDef): boolean {
  const def = stored(collections, copy.id);
  return !!def && !requestDiffers(def, copy);
}

/** Saves `copy` where its request or example lives. A rename made since it was submitted is kept. */
export function planSave(latest: Collection[], submitted: Collection[], copy: RequestDef): SavePlan {
  const found = locate(latest, copy.id);
  if (found?.kind !== "request" && found?.kind !== "example") return { gone: "it was deleted" };
  const name = stored(latest, copy.id)!.name;
  const def = name === stored(submitted, copy.id)?.name ? copy : { ...copy, name };
  return { next: found.kind === "request" ? updateRequest(latest, def) : updateExample(latest, def) };
}

/**
 * Undoes a save of a request or example: puts `before` back in storage so every suite, flow and tool
 * that links to it follows the old version again. Keeps a rename made since, and refuses to overwrite
 * a newer save made since `after`.
 */
export function planUndoSave(
  latest: Collection[],
  before: RequestDef,
  after: RequestDef,
): { next: Collection[]; restored: RequestDef } | { gone: string } {
  const found = locate(latest, before.id);
  if (found?.kind !== "request" && found?.kind !== "example") return { gone: "it was deleted" };
  const current = found.kind === "request" ? found.node.request : found.example.request;
  if (versionOf(current) !== versionOf(after)) return { gone: "it was saved again since, and the newer version is kept" };
  const restored = { ...structuredClone(before), name: current.name };
  return {
    next: found.kind === "request" ? updateRequest(latest, restored) : updateExample(latest, restored),
    restored,
  };
}

/**
 * What an open tab holds after Undo of a save: reverts to `restored` when untouched since `after`,
 * or keeps `current` so an edit made since is not lost.
 */
export function tabAfterUndoSave(current: RequestDef, after: RequestDef, restored: RequestDef): RequestDef {
  return versionOf(current) === versionOf(after) ? { ...structuredClone(restored), name: current.name } : current;
}

/**
 * Stores the response, with the request that got it when that differs. `seen` is the version when this was asked
 * for: an example saved since keeps its newer request and takes only the response.
 */
export function planSetSample(latest: Collection[], exampleId: string, sample: SentSample, seen?: string): { gone: string } | { next: Collection[]; withRequest: boolean } {
  const found = locate(latest, exampleId);
  if (found?.kind !== "example") return { gone: "it was deleted" };
  const savedSince = seen !== undefined && storedVersion(latest, exampleId) !== seen;
  const withRequest = !savedSince && requestDiffers(found.example.request, sample.def);
  return {
    next: withRequest ? setExampleSample(latest, exampleId, sample) : setExampleResponse(latest, exampleId, sampleFromResponse(sample.response)),
    withRequest,
  };
}

/** Quietly gone once the sample has been replaced or removed. */
export function planRemoveSample(latest: Collection[], exampleId: string, sample: SampleResponse): SavePlan {
  const found = locate(latest, exampleId);
  if (found?.kind !== "example" || JSON.stringify(found.example.response) !== JSON.stringify(sample)) return { gone: null };
  return { next: setExampleResponse(latest, exampleId, undefined) };
}

/** Resolves a destination choice, creating a new collection if asked. */
export function resolveDest(cols: Collection[], choice: DestinationChoice): { cols: Collection[]; dest: Destination } | null {
  if ("dest" in choice) {
    if (!destinations(cols).some(({ dest }) => dest.collectionId === choice.dest.collectionId && dest.folderId === choice.dest.folderId)) return null;
    if (!choice.newFolder) return { cols, dest: choice.dest };
    const f = newFolder(choice.newFolder);
    return { cols: insertAt(cols, choice.dest, [f]), dest: { collectionId: choice.dest.collectionId, folderId: f.id } };
  }
  const c = newCollection(choice.newCollection);
  return { cols: [...cols, c], dest: { collectionId: c.id, folderId: null } };
}

/** Adds new requests (or a folder of them) at the chosen place. */
export function planInsert(latest: Collection[], choice: DestinationChoice, nodes: TreeNode[]): { gone: string } | { next: Collection[]; dest: Destination } {
  const resolved = resolveDest(latest, choice);
  if (!resolved) return { gone: "the place it was going to was deleted" };
  if (nodes.some((n) => locate(latest, n.kind === "request" ? n.request.id : n.id))) return { gone: "it is already saved" };
  return { next: insertAt(resolved.cols, resolved.dest, nodes), dest: resolved.dest };
}

export function planExample(latest: Collection[], requestId: string, name: string, content: { request: RequestDef; response?: SampleResponse }) {
  if (locate(latest, requestId)?.kind !== "request") return { gone: "its request was deleted" };
  const { collections: next, example } = addExample(latest, requestId, name, content.request, content.response);
  return { next, example };
}
