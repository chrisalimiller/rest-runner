import type { Collection } from "../collections";
import { applyOverrides, linkRequest, requestFinder } from "../testing/caseRequest";
import { differingParts } from "../testing/requestSame";
import type { CaseRequest, SavedSuite } from "../testing/types";

/** A case that lost its saved request and keeps it as its own, with the link it had. */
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

/** For Undo, once the requests are back: gives the settled cases the link they had. An edit made since then stays, as an override. */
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

/** Links that an Undo has not given back yet, because the suite or the request was still away. */
const owed = new Map<string, Settled>();

/** `relinkSettled` for the Undo of one delete. When a suite and its request were both deleted, the second Undo gives the link back, in any order. */
export function undoSettled(collections: Collection[], suites: SavedSuite[], settled: readonly Settled[]): SavedSuite[] {
  for (const x of settled) owed.set(`${x.suiteId}\n${x.caseId}`, x);
  const next = relinkSettled(collections, suites, [...owed.values()]);
  const find = requestFinder(collections);
  for (const [key, x] of owed) if (find(x.link.requestId) && suites.some((s) => s.id === x.suiteId)) owed.delete(key);
  return next;
}

/** Every library change goes through this, so none can take a request away from a case. */
export function keepLinked<T extends { collections: Collection[]; suites: SavedSuite[] }>(now: T, next: T): T {
  const { suites } = settleLinks(now.collections, next.collections, next.suites);
  return suites === next.suites ? next : { ...next, suites };
}
