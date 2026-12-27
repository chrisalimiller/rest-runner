import { describe, expect, it } from "vitest";
import { requestNode, setExampleResponse, updateRequest, rename, locate, addExample, remove, type Collection } from "./collections";
import { newRequest } from "./defaults";
import * as saves from "./requestSaves";
import { PendingSaves } from "./saveStatus";
import type { RequestDef } from "./types";

const def = (id: string, url: string): RequestDef => ({ ...newRequest(), id, name: id, url });
const collectionWith = (defs: RequestDef[]): Collection[] => [{ id: "c", name: "C", items: defs.map((d) => requestNode(d)) }];
const urlOf = (cols: Collection[], id: string) => {
  const found = locate(cols, id);
  return found?.kind === "request" ? found.node.request.url : undefined;
};
const sample = { status: 200, statusText: "OK", headers: [], body: "one" };

/** A store that can be full, driving the queue the way App does. */
function store(initial: Collection[]) {
  const s = { cols: initial, full: false, lost: [] as string[], pending: new PendingSaves() };
  const commit = (plan: saves.SavePlan) => {
    if ("gone" in plan) return "gone" as const;
    if (s.full) return "refused" as const;
    s.cols = plan.next;
    return "saved" as const;
  };
  const save = (copy: RequestDef) => {
    const submitted = s.cols;
    s.pending.attempt(saves.saveKey(copy.id), () => commit(saves.planSave(s.cols, submitted, copy)), {
      id: copy.id,
      version: () => saves.storedVersion(s.cols, copy.id),
      lost: () => s.lost.push(copy.url),
    });
  };
  return { s, commit, save };
}

describe("1: an attempt has three results", () => {
  it("keeps only a refusal pending", () => {
    for (const [result, pending] of [["saved", false], ["refused", true], ["gone", false]] as const) {
      const queue = new PendingSaves();
      queue.attempt("k", () => result);
      expect(queue.hasPending).toBe(pending);
    }
  });
  it("drops a retry that no longer applies", () => {
    const queue = new PendingSaves();
    let result: "refused" | "gone" = "refused";
    queue.attempt("k", () => result);
    result = "gone";
    queue.retry();
    expect(queue.hasPending).toBe(false);
  });
});

describe("2: removing a sample that is already replaced or removed", () => {
  const base = addExample(collectionWith([def("a", "/a")]), "a", "E", def("a", "/a"), sample);
  const id = base.example.id;
  it("is quietly gone", () => {
    for (const cols of [setExampleResponse(base.collections, id, { ...sample, body: "two" }), setExampleResponse(base.collections, id, undefined), remove(base.collections, id)]) {
      expect(saves.planRemoveSample(cols, id, sample)).toEqual({ gone: null });
    }
    expect(saves.planRemoveSample(base.collections, id, sample)).toHaveProperty("next");
  });
});

describe("3: a save whose target is deleted or already there", () => {
  const cols = collectionWith([def("a", "/a")]);
  it("says why it is gone", () => {
    expect(saves.planSave(remove(cols, "a"), cols, def("a", "/new"))).toEqual({ gone: "it was deleted" });
    expect(saves.planSetSample(cols, "missing", { def: def("a", "/a"), response: {} as never })).toEqual({ gone: "it was deleted" });
    expect(saves.planInsert(cols, { dest: { collectionId: "nope", folderId: null } }, [requestNode(def("b", "/b"))])).toEqual({ gone: "the place it was going to was deleted" });
    expect(saves.planInsert(cols, { dest: { collectionId: "c", folderId: null } }, [requestNode(def("a", "/a"))])).toEqual({ gone: "it is already saved" });
    expect(saves.planExample(remove(cols, "a"), "a", "E", { request: def("a", "/a") })).toEqual({ gone: "its request was deleted" });
  });
});

describe("4: Discard", () => {
  it("cancels that request's pending save and nothing else", () => {
    const { s, save } = store(collectionWith([def("a", "/a"), def("b", "/b")]));
    s.full = true;
    save(def("a", "/a-edit"));
    save(def("b", "/b-edit"));
    s.pending.discard("a");
    s.full = false;
    s.pending.retry();
    expect([urlOf(s.cols, "a"), urlOf(s.cols, "b")]).toEqual(["/a", "/b-edit"]);
  });
});

describe("5: Retry never puts an older copy over a newer one", () => {
  it("is replaced by a later save of the same request, whatever tab it came from", () => {
    const { s, save } = store(collectionWith([def("a", "/a")]));
    s.full = true;
    save(def("a", "/older"));
    s.full = false;
    save(def("a", "/newer"));
    expect(s.pending.hasPending).toBe(false);
    s.pending.retry();
    expect(urlOf(s.cols, "a")).toBe("/newer");
  });
  it("is dropped when something else saved the request since, such as an import", () => {
    const { s, save } = store(collectionWith([def("a", "/a")]));
    s.full = true;
    save(def("a", "/older"));
    s.cols = updateRequest(s.cols, def("a", "/imported"));
    s.full = false;
    s.pending.retry();
    expect(urlOf(s.cols, "a")).toBe("/imported");
    expect(s.lost).toEqual(["/older"]);
    expect(s.pending.hasPending).toBe(false);
  });
  it("keeps a rename made since", () => {
    const { s, save } = store(collectionWith([def("a", "/a")]));
    s.full = true;
    save(def("a", "/edit"));
    s.cols = rename(s.cols, "a", "Renamed");
    s.full = false;
    s.pending.retry();
    const found = locate(s.cols, "a");
    expect(found?.kind === "request" && [found.node.request.name, found.node.request.url]).toEqual(["Renamed", "/edit"]);
  });
  it("applies two refused actions on one request in the order they were made", () => {
    const { s, commit } = store(collectionWith([def("a", "/a")]));
    s.full = true;
    for (const [key, url] of [["first", "/first"], ["second", "/second"]]) {
      s.pending.attempt(key, () => commit({ next: updateRequest(s.cols, def("a", url)) }), { id: "a", version: () => saves.storedVersion(s.cols, "a"), lost: () => s.lost.push(url) });
    }
    s.full = false;
    s.pending.retry();
    expect([urlOf(s.cols, "a"), s.lost]).toEqual(["/second", []]);
  });
  it("drops an older action as soon as a newer one under another key is saved", () => {
    const { s, commit, save } = store(collectionWith([def("a", "/a")]));
    s.full = true;
    save(def("a", "/older"));
    s.full = false;
    s.pending.attempt("other", () => commit({ next: updateRequest(s.cols, def("a", "/newer")) }), { id: "a", version: () => saves.storedVersion(s.cols, "a"), lost: () => {} });
    expect([s.pending.hasPending, s.lost]).toEqual([false, ["/older"]]);
  });
});

describe("6: Undo of a save", () => {
  it("restores the previous request and example, keeping a rename made since", () => {
    const before = def("a", "/v1");
    const after = def("a", "/v2");
    let cols = collectionWith([after]);
    cols = rename(cols, "a", "Renamed");
    const plan = saves.planUndoSave(cols, before, after);
    expect("next" in plan).toBe(true);
    if ("next" in plan) {
      expect(urlOf(plan.next, "a")).toBe("/v1");
      const found = locate(plan.next, "a");
      expect(found?.kind === "request" && found.node.request.name).toBe("Renamed");
    }

    const withEx = addExample(collectionWith([before]), "a", "Ex", before);
    const exBefore = withEx.example.request;
    const exAfter = { ...exBefore, url: "/ex-v2" };
    const exSaved = saves.planSave(withEx.collections, withEx.collections, exAfter);
    expect("next" in exSaved).toBe(true);
    if ("next" in exSaved) {
      const exUndo = saves.planUndoSave(exSaved.next, exBefore, exAfter);
      expect("next" in exUndo).toBe(true);
      if ("next" in exUndo) {
        const exFound = locate(exUndo.next, exBefore.id);
        expect(exFound?.kind === "example" && exFound.example.request.url).toBe("/v1");
      }
    }
  });

  it("refuses to overwrite a newer save or resurrect a deleted request", () => {
    const before = def("a", "/v1");
    const after = def("a", "/v2");
    const newer = def("a", "/v3");
    expect(saves.planUndoSave(collectionWith([newer]), before, after)).toEqual({
      gone: "it was saved again since, and the newer version is kept",
    });
    expect(saves.planUndoSave([], before, after)).toEqual({ gone: "it was deleted" });
  });

  it("reverts an untouched tab and preserves edits made since", () => {
    const before = def("a", "/v1");
    const after = def("a", "/v2");
    const edited = def("a", "/v3");
    expect(saves.tabAfterUndoSave(after, after, before).url).toBe("/v1");
    expect(saves.tabAfterUndoSave({ ...after, name: "Renamed" }, after, before)).toMatchObject({ url: "/v1", name: "Renamed" });
    expect(saves.tabAfterUndoSave(edited, after, before)).toBe(edited);
  });
});
