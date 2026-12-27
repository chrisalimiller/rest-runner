import { beforeEach, describe, expect, it, vi } from "vitest";
import { newRequest } from "../defaults";
import { newSuite, newTestCase } from "../testing/suites";
import type { SavedCase, SavedSuite } from "../testing/types";
import { deletedNotice, holdDeleted, notDeletedNotice } from "./deleted";
import { libraryStore } from "./libraryStore";
import { settleLinks, undoOfDelete } from "./links";

const request = (url: string) => ({ ...newRequest(), id: "r", name: "R", url });
const cols = (url: string) => [{ id: "c", name: "C", items: [{ kind: "request" as const, id: "r", request: request(url), examples: [] }] }];
const linked = (id: string): SavedCase => ({ ...newTestCase(), id, name: id, request: { kind: "linked", requestId: "r", overrides: { method: "PUT" } } });
const suite: SavedSuite = { ...newSuite("S"), id: "s", cases: [linked("k1"), linked("k2")] };
const link = suite.cases[1].request;
const caseNow = () => libraryStore.get().suites.flatMap((s) => s.cases).find((c) => c.id === "k2")?.request;
const setUrl = (url: string) => libraryStore.update((now) => ({ ...now, collections: cols(url) }));

function deleteRequest() {
  const { collections, suites } = libraryStore.get();
  const links = undoOfDelete(settleLinks(collections, [], suites).settled);
  libraryStore.update((now) => ({ ...now, collections: [] }));
  return () =>
    libraryStore.update((now) => {
      const next = { ...now, collections };
      return { ...next, suites: links.relink(now, next) };
    });
}
function deleteCase() {
  const { suites } = libraryStore.get();
  const held = holdDeleted({ ...suites[0], cases: [suites[0].cases[1]] });
  libraryStore.update((now) => ({ ...now, suites: now.suites.map((s) => ({ ...s, cases: s.cases.filter((c) => c.id !== "k2") })) }));
  return () => held.putBack((list, back) => (list.some((s) => s.id === "s") ? list.map((s) => (s.id === "s" ? { ...s, cases: [...s.cases, ...back.cases] } : s)) : null));
}
function deleteSuite() {
  const held = holdDeleted(libraryStore.get().suites[0]);
  libraryStore.update((now) => ({ ...now, suites: [] }));
  return () => held.putBack((list, back) => [...list, back]);
}

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
  libraryStore.update((now) => ({ ...now, collections: cols("https://api.test/1"), suites: [suite] }));
});

for (const [what, remove] of [["case", deleteCase], ["suite", deleteSuite]] as const)
  describe(`a deleted ${what} whose saved request is deleted too`, () => {
    it("comes back with the request as it was when that was deleted, not when the case was", () => {
      const undo = remove();
      setUrl("https://api.test/2");
      deleteRequest();
      undo();
      expect(caseNow()).toMatchObject({ kind: "own", request: { method: "PUT", url: "https://api.test/2" } });
    });

    it("follows it again after both are undone, in either order", () => {
      const first = [remove(), deleteRequest()];
      first[0]();
      first[1]();
      expect(caseNow()).toEqual(link);
      const second = [remove(), deleteRequest()];
      second[1]();
      second[0]();
      expect(caseNow()).toEqual(link);
      const third = [deleteRequest(), remove()];
      third[0]();
      third[1]();
      expect(caseNow()).toEqual(link);
      const fourth = [deleteRequest(), remove()];
      fourth[1]();
      fourth[0]();
      expect(caseNow()).toEqual(link);
    });

    it("follows an edit made after the request came back", () => {
      for (const requestFirst of [false, true]) {
        libraryStore.update((now) => ({ ...now, collections: cols("https://api.test/1"), suites: [suite] }));
        const undos = requestFirst ? [deleteRequest(), remove()] : [remove(), deleteRequest()].reverse();
        undos[0]();
        setUrl("https://api.test/2");
        undos[1]();
        expect(caseNow()).toEqual(link);
      }
    });

    it("sends what it sent when another request with the same id came in", () => {
      const undo = remove();
      deleteRequest();
      setUrl("https://api.test/other");
      undo();
      expect(caseNow()).toEqual({ kind: "linked", requestId: "r", overrides: { method: "PUT", url: "https://api.test/1" } });
    });

    it("nothing listens to the library after its Undo or the end of its notice", () => {
      const live = new Set<unknown>();
      const subscribe = libraryStore.subscribe;
      const spy = vi.spyOn(libraryStore, "subscribe").mockImplementation((listener) => {
        const stop = subscribe(listener);
        live.add(listener);
        return () => {
          live.delete(listener);
          stop();
        };
      });
      const undo = remove();
      expect(live.size).toBe(1);
      undo();
      expect(live.size).toBe(0);
      const held = holdDeleted(suite);
      expect(live.size).toBe(1);
      held.end();
      expect(live.size).toBe(0);
      spy.mockRestore();
    });

    it("follows an edited request that is still there", () => {
      const undo = remove();
      setUrl("https://api.test/2");
      undo();
      expect(caseNow()).toEqual(link);
    });
  });

it("a case has no place when its suite is gone, and can come back after that", () => {
  const undoCase = deleteCase();
  const undoSuite = deleteSuite();
  expect(undoCase()).toBe(false);
  expect(libraryStore.get().suites).toEqual([]);
  undoSuite();
  expect(undoCase()).toBe(true);
  expect(caseNow()).toEqual(link);
});

it("the notice of a delete counts the cases that keep a copy", () => {
  expect(deletedNotice('"R"', 0, 0)).toBe('Deleted "R"');
  expect(deletedNotice('"R"', 1, 0)).toBe('Deleted "R". 1 test case keeps its own copy');
  expect(deletedNotice('"R"', 1, 0, "Used by 1 suite")).toBe('Deleted "R". Used by 1 suite. 1 test case keeps its own copy');
  expect(deletedNotice('"R"', 0, 0, "Used by 1 flow", 1)).toBe('Deleted "R". Used by 1 flow. 1 row goes with it');
  expect(deletedNotice('"R"', 0, 0, "", 1200)).toBe('Deleted "R". 1,200 rows go with it');
  expect(deletedNotice('"R"', 3, 2)).toBe('Deleted "R". 3 test cases keep their own copy. 2 open tabs stay as unsaved requests');
  expect(notDeletedNotice('"R"', 0)).toBe('Could not delete "R": local storage is full.');
  expect(notDeletedNotice('"R"', 2)).toContain("2 test cases would keep their own copy, and local storage has no room for that.");
});
