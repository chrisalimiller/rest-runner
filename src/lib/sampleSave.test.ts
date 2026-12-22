import { describe, expect, it } from "vitest";
import { addExample, locate, newCollection, insertAt, requestNode, type Collection, type SentSample } from "./collections";
import { newRequest } from "./defaults";
import { holds, planRemoveSample, planSave, planSetSample, removeSampleKey, sampleKey, saveKey, storedVersion } from "./requestSaves";
import { commitSave, PendingSaves, type SaveAttempt, type SaveTarget } from "./saveStatus";

const response = { status: 200, statusText: "OK", headers: [], body: "{}", sizeBytes: 2, durationMs: 1 };

/** One example, and a storage that can be made to refuse; the sample and Ctrl+S act on it as App does. */
function app() {
  const request = { ...newRequest(), id: "r", name: "Orders", url: "/orders" };
  const c = newCollection("C");
  const added = addExample(insertAt([c], { collectionId: c.id, folderId: null }, [requestNode(request)]), "r", "Example 1", { ...request, url: "/v1" });
  let cols: Collection[] = added.collections;
  const id = added.example.id;
  const pending = new PendingSaves();
  const lost: string[] = [];
  const state = { full: false };
  const commit = (next: Collection[]): SaveAttempt => {
    const result = commitSave(next, () => !state.full);
    if (result.saved) cols = result.value;
    return result.saved ? "saved" : "refused";
  };
  const example = () => {
    const found = locate(cols, id);
    if (found?.kind !== "example") throw new Error("gone");
    return found.example;
  };
  const target = (what: string, extra: Partial<SaveTarget> = {}): SaveTarget => ({ id, version: () => storedVersion(cols, id), lost: () => lost.push(what), ...extra });
  const setSample = (url: string) => {
    const sent: SentSample = { def: { ...example().request, url }, response };
    pending.attempt(sampleKey(id), (seen) => {
      const plan = planSetSample(cols, id, sent, seen);
      return "gone" in plan ? "gone" : commit(plan.next);
    }, target("sample", { outlives: true, withRequest: url !== example().request.url }));
  };
  const save = (url: string) => {
    const copy = { ...example().request, url };
    const submitted = cols;
    pending.attempt(saveKey(id), () => {
      const plan = planSave(cols, submitted, copy);
      return "gone" in plan ? "gone" : commit(plan.next);
    }, target("save", { covered: () => holds(cols, copy) }));
  };
  const removeSample = () => {
    const old = example().response!;
    pending.attempt(removeSampleKey(id), () => {
      const plan = planRemoveSample(cols, id, old);
      return "gone" in plan ? "gone" : commit(plan.next);
    });
  };
  return { id, pending, lost, state, setSample, save, removeSample, example };
}
const stored = (a: ReturnType<typeof app>) => [a.example().request.url, !!a.example().response];

describe("a refused Set sample response", () => {
  it("is stored with its own request when an older refused save succeeds in the same Retry", () => {
    const a = app();
    a.state.full = true;
    a.save("/v2");
    a.setSample("/v3");
    a.state.full = false;
    a.pending.retry();
    expect(stored(a)).toEqual(["/v3", true]);
  });

  it("outlives removing the sample it replaces", () => {
    const a = app();
    a.setSample("/v2");
    a.state.full = true;
    a.setSample("/v3");
    a.state.full = false;
    a.removeSample();
    expect(a.example().response).toBeUndefined();
    expect(a.pending.hasPending).toBe(true);
    a.pending.retry();
    expect(stored(a)).toEqual(["/v3", true]);
  });

  it("is stored after a later save that was refused too", () => {
    const a = app();
    a.state.full = true;
    a.setSample("/v2");
    a.save("/v2");
    a.state.full = false;
    a.pending.retry();
    expect(stored(a)).toEqual(["/v2", true]);
    expect(a.lost).toEqual([]);
  });

  it("stays pending through a later save that storage takes, and does not put the request back", () => {
    const a = app();
    a.state.full = true;
    a.setSample("/v2");
    a.state.full = false;
    a.save("/v3");
    expect(a.pending.hasPending).toBe(true);
    a.pending.retry();
    expect(stored(a)).toEqual(["/v3", true]);
    expect(a.lost).toEqual([]);
  });

  it("made after a refused save stores both", () => {
    const a = app();
    a.state.full = true;
    a.save("/v2");
    a.setSample("/v2");
    a.state.full = false;
    a.pending.retry();
    expect(stored(a)).toEqual(["/v2", true]);
  });

  it("is taken back, and said so, when the edits that got it are discarded", () => {
    const a = app();
    a.state.full = true;
    a.setSample("/v2");
    a.pending.discard(a.id);
    expect(a.lost).toEqual(["sample"]);
    expect(a.pending.hasPending).toBe(false);
  });

  it("says nothing about a refused save that a stored sample already covers", () => {
    const a = app();
    a.state.full = true;
    a.save("/v2");
    a.state.full = false;
    a.setSample("/v2");
    expect(a.lost).toEqual([]);
    expect(a.pending.hasPending).toBe(false);
  });
});
