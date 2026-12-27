import { beforeEach, expect, it, vi } from "vitest";
import { newRequest } from "../defaults";
import { reinsert } from "../listUndo";
import { newSuite, newTestCase } from "../testing/suites";
import type { SavedCase, SavedSuite } from "../testing/types";
import { holdDeleted } from "./deleted";
import { libraryStore } from "./libraryStore";
import { settleLinks, undoOfDelete } from "./links";
import { resetCase } from "./resetCase";

const cols = (url: string) => [{ id: "c", name: "C", items: [{ kind: "request" as const, id: "r", request: { ...newRequest(), id: "r", name: "R", url }, examples: [] }] }];
const whole = { kind: "linked" as const, requestId: "r", overrides: { method: "PUT" as const, url: "mine" } };
const suite: SavedSuite = { ...newSuite("S"), id: "s", cases: [{ ...newTestCase(), id: "k", request: whole } as SavedCase] };
const caseNow = () => libraryStore.get().suites[0].cases[0];

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
});

/** The notices of an order that ends early. */
let open: (() => void)[] = [];

function run(steps: string) {
  libraryStore.update((now) => ({ ...now, collections: cols("1"), suites: [suite] }));
  const reset = resetCase("s", "k", ["url"])!;
  open.push(reset.end);
  let undoRequest: (() => void) | null = null;
  let undoCase: (() => void) | null = null;
  let url = 1;
  let isReset = true;
  for (const step of steps) {
    if (step === "R" && undoRequest) {
      undoRequest();
      undoRequest = null;
    } else if (step === "R") {
      const { collections, suites } = libraryStore.get();
      const links = undoOfDelete(settleLinks(collections, [], suites).settled);
      open.push(links.end);
      libraryStore.update((now) => ({ ...now, collections: [] }));
      undoRequest = () =>
        void libraryStore.update((now) => {
          const next = { ...now, collections };
          return { ...next, suites: links.relink(now, next) };
        });
    } else if (step === "C" && undoCase) {
      undoCase();
      undoCase = null;
    } else if (step === "C") {
      const held = holdDeleted(libraryStore.get().suites[0]);
      open.push(held.end);
      libraryStore.update((now) => ({ ...now, suites: [{ ...suite, cases: [] }] }));
      undoCase = () => void held.putBack((list, back) => list.map((s) => ({ ...s, cases: reinsert(s.cases, back.cases[0], 0) })));
    } else if (step === "E" && !undoRequest) {
      url += 1;
      libraryStore.update((now) => ({ ...now, collections: cols(String(url)) }));
    } else if (step === "U" && !undoCase && isReset) {
      isReset = false;
      reset.undo();
    } else return;
    if (undoCase) continue;
    const { request } = caseNow();
    if (undoRequest) expect(request, steps).toMatchObject({ kind: "own", request: { method: "PUT", url: isReset ? String(url) : "mine" } });
    else expect(request, steps).toEqual(isReset ? { ...whole, overrides: { method: "PUT" } } : whole);
  }
}

const orders = (length: number): string[] => (length === 0 ? [""] : orders(length - 1).flatMap((s) => [..."RCEU"].map((x) => s + x)));

it("a case is right after every order of deletes, restores, edits of the request and Undo of a reset", () => {
  const wrong: string[] = [];
  for (const steps of orders(6))
    try {
      run(steps);
    } catch {
      wrong.push(steps);
    } finally {
      for (const end of open) end();
      open = [];
    }
  expect(wrong).toEqual([]);
});

it("keeps a change made after the reset, also when the saved request was edited and deleted", () => {
  for (const [typed, after] of [["typed", "2"], ["1", "2"], ["2", "2"]]) {
    libraryStore.update((now) => ({ ...now, collections: cols("1"), suites: [suite] }));
    const reset = resetCase("s", "k", ["url"])!;
    const edit = (url: string) => libraryStore.update((now) => ({ ...now, suites: [{ ...suite, cases: [{ ...caseNow(), request: { ...whole, overrides: { method: "PUT", url } } }] }] }));
    if (typed === "1") {
      libraryStore.update((now) => ({ ...now, collections: cols(after) }));
      edit(typed);
    } else {
      edit(typed);
      libraryStore.update((now) => ({ ...now, collections: cols(after) }));
    }
    libraryStore.update((now) => ({ ...now, collections: [] }));
    reset.undo();
    expect(caseNow().request).toMatchObject({ kind: "own", request: { url: typed } });
  }
});

it("gives the value back after another request with the same id came in", () => {
  libraryStore.update((now) => ({ ...now, collections: cols("1"), suites: [suite] }));
  const reset = resetCase("s", "k", ["url"])!;
  const { collections, suites } = libraryStore.get();
  const links = undoOfDelete(settleLinks(collections, [], suites).settled);
  libraryStore.update((now) => ({ ...now, collections: [] }));
  libraryStore.update((now) => ({ ...now, collections: cols("other") }));
  libraryStore.update((now) => ({ ...now, suites: links.relink(now, now) }));
  expect(caseNow().request).toMatchObject({ kind: "linked", overrides: { url: "1" } });
  reset.undo();
  expect(caseNow().request).toEqual(whole);
});
