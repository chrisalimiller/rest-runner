import type { Collection } from "../collections";
import { applyOverrides, linkRequest, requestFinder } from "../testing/caseRequest";
import { differingParts } from "../testing/requestSame";
import type { CaseRequest, SavedSuite } from "../testing/types";

export interface Settled {
  suiteId: string;
  caseId: string;
  link: Extract<CaseRequest, { kind: "linked" }>;
}

/** Linked cases whose request is in `before` and not in `after` keep that request as their own. Suites without one stay the same objects. */
export function settleLinks(before: Collection[], after: Collection[], suites: SavedSuite[]): { suites: SavedSuite[]; settled: Settled[] } {
  const settled: Settled[] = [];
  if (before === after) return { suites, settled };
  const was = requestFinder(before);
  const is = requestFinder(after);
  const next = suites.map((s) => {
    const count = settled.length;
    const cases = s.cases.map((c) => {
      const link = c.request;
      const source = link.kind === "linked" && !is(link.requestId) ? was(link.requestId) : null;
      if (link.kind !== "linked" || !source) return c;
      const own = applyOverrides(source, link.overrides, c.id);
      settled.push({ suiteId: s.id, caseId: c.id, link });
      return { ...c, request: { kind: "own" as const, request: own } };
    });
    return settled.length > count ? { ...s, cases } : s;
  });
  return { suites: settled.length > 0 ? next : suites, settled };
}

// Undo keeps edits made since unlinking as overrides.
export function relinkSettled(collections: Collection[], suites: SavedSuite[], settled: readonly Settled[]): SavedSuite[] {
  if (settled.length === 0) return suites;
  const find = requestFinder(collections);
  const by = new Map(settled.map((x) => [`${x.suiteId}\n${x.caseId}`, x]));
  return suites.map((s) => {
    if (!s.cases.some((c) => by.has(`${s.id}\n${c.id}`))) return s;
    return {
      ...s,
      cases: s.cases.map((c) => {
        const x = by.get(`${s.id}\n${c.id}`);
        const source = x && find(x.link.requestId);
        if (!source || c.request.kind !== "own") return c;
        const own = c.request.request;
        const asBefore = differingParts(applyOverrides(source, x.link.overrides, c.id), own).length === 0;
        return { ...c, request: asBefore ? x.link : linkRequest(own, x.link.requestId, find) };
      }),
    };
  });
}

type Library = { collections: Collection[]; suites: SavedSuite[] };

export interface UndoOfDelete {
  /** Links that another Undo could not give back, because this delete still has their case or request. */
  left: readonly Settled[];
  /** The suites of `next`, which is `now` with the deleted item back, linked again where this Undo makes that possible. `more` holds what the Undo itself settled. */
  relink(now: Library, next: Library, more?: readonly Settled[]): SavedSuite[];
  /** Call when the notice goes away without Undo. */
  end(): void;
}

/** Links that an Undo could not give back yet, for each delete that can still be undone. */
const undos = new Set<Settled[]>();

/**
 * For the notice of a delete, with the cases that it settled. When a case, or its suite, and its request were both deleted, only the second Undo can
 * link the case again, so the first one leaves its links to the notices that are still up. They go away with those.
 */
export function undoOfDelete(settled: readonly Settled[] = []): UndoOfDelete {
  const left: Settled[] = [];
  undos.add(left);
  return {
    left,
    relink(now, next, more = []) {
      undos.delete(left);
      const [was, is] = [requestFinder(now.collections), requestFinder(next.collections)];
      const hasCase = (list: SavedSuite[], x: Settled) => list.some((s) => s.id === x.suiteId && s.cases.some((c) => c.id === x.caseId));
      // What came back in another way, such as an import, is not linked by this Undo.
      const mine = [...left.filter((x) => !was(x.link.requestId) || !hasCase(now.suites, x)), ...settled, ...more];
      const still = mine.filter((x) => !is(x.link.requestId) || !hasCase(next.suites, x));
      for (const other of undos) other.push(...still);
      return relinkSettled(next.collections, next.suites, mine);
    },
    end: () => void undos.delete(left),
  };
}

export function keepLinked<T extends Library>(now: T, next: T): T {
  const { suites } = settleLinks(now.collections, next.collections, next.suites);
  return suites === next.suites ? next : { ...next, suites };
}
