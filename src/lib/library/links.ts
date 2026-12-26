import type { Collection } from "../collections";
import { applyOverrides, linkRequest, requestFinder, type SavedSuite } from "../testing/caseRequest";

/** PROTOTYPE for the beta plan, section 2.4. */

export interface Settled {
  suiteId: string;
  caseId: string;
  requestId: string;
}

/** Linked cases whose request is in `before` but not in `after` keep that request as their own. */
export function settleLinks(before: Collection[], after: Collection[], suites: SavedSuite[]): { suites: SavedSuite[]; settled: Settled[] } {
  const was = requestFinder(before);
  const is = requestFinder(after);
  const settled: Settled[] = [];
  const next = suites.map((s) => {
    let changed = false;
    const cases = s.cases.map((c) => {
      if (c.request.kind !== "linked" || is(c.request.requestId)) return c;
      const source = was(c.request.requestId);
      if (!source) return c;
      changed = true;
      settled.push({ suiteId: s.id, caseId: c.id, requestId: c.request.requestId });
      return { ...c, request: { kind: "own" as const, request: applyOverrides(source, c.request.overrides, c.id) } };
    });
    return changed ? { ...s, cases } : s;
  });
  return { suites: next, settled };
}

/** Undo: links the settled cases again. An edit made since then stays, as an override. */
export function relinkSettled(collections: Collection[], suites: SavedSuite[], settled: readonly Settled[]): SavedSuite[] {
  const find = requestFinder(collections);
  const by = new Map(settled.map((x) => [`${x.suiteId}\n${x.caseId}`, x.requestId]));
  return suites.map((s) => ({
    ...s,
    cases: s.cases.map((c) => {
      const id = by.get(`${s.id}\n${c.id}`);
      return id !== undefined && c.request.kind === "own" ? { ...c, request: linkRequest(c.request.request, id, find) } : c;
    }),
  }));
}
