import { requestFinder, resetParts, restoreParts } from "../testing/caseRequest";
import { partsOf, type RequestPart } from "../testing/requestSame";
import type { SavedCase } from "../testing/types";
import { libraryStore, updateList } from "./libraryStore";

interface HeldReset {
  /** False when the case is not there any more: then nothing changes. */
  undo(): boolean;
  /** Call when the notice goes away without Undo. */
  end(): void;
}

/** Resets parts of a stored case to its saved request, and keeps what they were for the Undo in the notice. */
export function resetCase(suiteId: string, caseId: string, parts: readonly RequestPart[]): HeldReset | null {
  const read = () => libraryStore.get().suites.find((s) => s.id === suiteId)?.cases.find((c) => c.id === caseId);
  const write = (next: SavedCase) =>
    updateList("suites", (list) => list.map((s) => (s.id === suiteId ? { ...s, cases: s.cases.map((c) => (c.id === caseId ? next : c)) } : s)));

  const before = read();
  const link = before?.request;
  if (!before || link?.kind !== "linked") return null;
  let { collections } = libraryStore.get();
  const source = requestFinder(collections)(link.requestId);
  if (!source) return null;
  const { testCase, taken } = resetParts(before, parts, source);
  if (!taken) return null;
  write(testCase);

  // An edit of the saved request is not a change in the case. Without this, a delete after such an edit would make the two look the same.
  const stop = libraryStore.subscribe(() => {
    const now = libraryStore.get().collections;
    if (now === collections) return;
    collections = now;
    const request = requestFinder(now)(taken.requestId);
    const c = read()?.request;
    if (!request || (c && (c.kind === "own" || c.requestId !== taken.requestId))) return;
    const values = partsOf(request);
    for (const p of Object.keys(taken.followed) as RequestPart[]) if (c?.overrides[p] === undefined) Object.assign(taken.followed, { [p]: values[p] });
  });
  return {
    undo() {
      const now = read();
      if (!now) return false;
      stop();
      write(restoreParts(now, taken));
      return true;
    },
    end: stop,
  };
}
