import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, SendOutcome } from "../types";
import { redactRunForStorage } from "../redactStorage";
import { MAX_LOOKUP_BODY, restoreBodies, trimLookup } from "./lookupStore";
import { sampleFindRequest, sampleReply, sampleTool } from "./sample";
import { SessionRegistry, ToolSession, type LookupDeps } from "./session";
import type { CallResult, LookupRecord, Tool } from "./types";

/** What a saved lookup holds. */
const lookupForStorage = (record: LookupRecord, secrets?: readonly string[]) => redactRunForStorage(trimLookup(record), secrets);

/** A fake server: sample replies, or `replies[url suffix]` when set; records what was sent. */
function server() {
  const sent: string[] = [];
  const replies = new Map<string, unknown>();
  const send: SendFn = async (req: PreparedRequest) => {
    sent.push(req.url);
    await new Promise((r) => setTimeout(r, 1));
    const own = [...replies].find(([suffix]) => req.url.endsWith(suffix));
    const body = JSON.stringify(own ? own[1] : sampleReply(req.url));
    return { ok: true, request: req, sentAt: new Date().toISOString(), response: { status: 200, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: 1 } } satisfies SendOutcome;
  };
  return { send, sent, replies };
}

/** Lookup history in memory, stored the way saveLookup stores it (cut and masked) and read back the way getLookup reads it. */
function history(secrets: string[] = []) {
  const kept = new Map<string, LookupRecord>();
  const loads: string[] = [];
  return {
    kept,
    loads,
    save: async (r: LookupRecord, keep: boolean) => {
      if (keep) kept.set(r.id, lookupForStorage(r, secrets));
      return keep;
    },
    load: async (id: string) => {
      loads.push(id);
      const r = kept.get(id);
      return r && restoreBodies(structuredClone(r));
    },
  };
}

/** A load that answers only when told to, so a test can act while the saved copy is being read. */
function gatedLoad(h: ReturnType<typeof history>) {
  let open: () => void = () => {};
  const gate = new Promise<void>((r) => (open = r));
  return { load: async (id: string) => (await gate, h.load(id)), open: () => open() };
}

const depsOf = (send: SendFn, h: ReturnType<typeof history>, extra: Partial<LookupDeps> = {}): LookupDeps => ({ findRequest: sampleFindRequest(), envVars: { baseUrl: "https://api.test" }, send, scripts: inlineScriptRunner, save: h.save, ...extra });

async function lookedUp(tool: Tool = sampleTool(), secrets: string[] = []) {
  const s = server();
  const h = history(secrets);
  const session = new ToolSession("t");
  await session.lookup(tool, depsOf(s.send, h), { subscriberId: "100234" });
  s.sent.length = 0;
  return { s, h, session };
}

const bodies = (results: Record<string, CallResult>) => Object.values(results).flatMap((r) => [r.response?.body, ...(r.each ?? []).map((e) => e.response?.body)]).filter((b) => b !== undefined);

describe("letting go of a hidden tool's response bodies", () => {
  it("lets go of bodies its saved lookup holds exactly, and puts back the same answers without sending", async () => {
    const { s, h, session } = await lookedUp();
    const before = session.getState();
    expect(await session.release(h.load)).toBe(true);
    const released = session.getState();
    expect(released.releasedFrom).toBe(before.recordId);
    expect(bodies(released.results).every((b) => b === "")).toBe(true);
    expect(released.results["c-subscriber"].status).toBe(200);
    expect(released.stamps).toBe(before.stamps);
    expect(released.recordId).toBe(before.recordId);
    await session.restore(h.load);
    const back = session.getState();
    expect(back.results).toEqual(before.results);
    expect(back.releasedFrom).toBeNull();
    expect(back.answersLost).toBe(false);
    expect(back.ranAt).toBe(before.ranAt);
    expect(s.sent).toEqual([]);
  });

  it("keeps a picked row through release and restore", async () => {
    const tool = sampleTool();
    tool.calls = tool.calls.map((c) => (c.id === "c-devices" ? { ...c, pickRow: { listPath: "$.devices", labelPath: "$.model" } } : c));
    const s = server();
    const h = history();
    const session = new ToolSession("t");
    const run = session.lookup(tool, depsOf(s.send, h), { subscriberId: "1" });
    await new Promise((r) => setTimeout(r, 30));
    session.choosePick("c-devices", 1);
    await run;
    const before = session.getState();
    expect(before.results["c-devices"].picked).toEqual({ index: 1 });
    expect(await session.release(h.load)).toBe(true);
    expect(session.getState().results["c-devices"].picked).toEqual({ index: 1 });
    await session.restore(h.load);
    expect(session.getState().results).toEqual(before.results);
  });

  it("lets go of a saved lookup being viewed, each item's body too, and shows the same one again", async () => {
    const h = history();
    const item = (index: number, body: string) => ({ index, key: `k${index}`, state: "done" as const, status: 200, response: { status: 200, statusText: "OK", headers: [], body, sizeBytes: body.length, durationMs: 1 } });
    const record: LookupRecord = {
      id: "saved-1",
      toolId: "t",
      toolName: "T",
      startedAt: "2026-12-15T10:00:00.000Z",
      inputs: { subscriberId: "9" },
      stopped: false,
      results: [
        { callId: "c-subscriber", name: "S", state: "done", status: 200, response: item(0, '{"id":"9"}').response },
        { callId: "c-devices", name: "D", state: "done", each: [item(0, '{"a":1}'), item(1, '{"a":2}')], eachTotal: 2 },
      ],
    };
    await h.save(record, true);
    const session = new ToolSession("t");
    session.show((await h.load("saved-1"))!);
    const before = session.getState();
    expect(await session.release(h.load)).toBe(true);
    const released = session.getState();
    expect(bodies(released.results)).toEqual(["", "", ""]);
    expect(released.viewing?.results.find((r) => r.callId === "c-devices")?.each?.[1].response?.body).toBe("");
    expect(released.viewing?.id).toBe("saved-1");
    await session.restore(h.load);
    expect(session.getState().results).toEqual(before.results);
    expect(session.getState().viewing).toEqual(before.viewing);
  });

  it("does nothing while a lookup, a refresh or an Action is under way", async () => {
    const { s, h, session } = await lookedUp();
    const tool = sampleTool();

    const lookup = session.lookup(tool, depsOf(s.send, h), { subscriberId: "100234" });
    let before = session.getState();
    expect(await session.release(h.load)).toBe(false);
    expect(session.getState()).toBe(before);
    await lookup;

    const refresh = session.refreshAll(tool, depsOf(s.send, h));
    before = session.getState();
    expect(before.refreshing).toBe(true);
    expect(await session.release(h.load)).toBe(false);
    expect(session.getState()).toBe(before);
    await refresh;

    let answer: (ok: boolean) => void = () => {};
    const action = session.runAction(tool, "c-suspend", { ...depsOf(s.send, h), confirm: () => new Promise<boolean>((r) => (answer = r)) }, true);
    before = session.getState();
    expect(before.writing).toEqual(["c-suspend"]);
    expect(await session.release(h.load)).toBe(false);
    expect(session.getState()).toBe(before);
    answer(false);
    await action;
  });

  it("keeps the bodies when a lookup starts while the saved copy is being read", async () => {
    const { s, h, session } = await lookedUp();
    const gated = gatedLoad(h);
    const releasing = session.release(gated.load);
    const lookup = session.lookup(sampleTool(), depsOf(s.send, h), { subscriberId: "100234" });
    gated.open();
    expect(await releasing).toBe(false);
    await lookup;
    expect(session.getState().releasedFrom).toBeNull();
    expect(bodies(session.getState().results).every((b) => b !== "")).toBe(true);
  });

  it("keeps bodies the saved copy cut, masked or that changed since it was saved", async () => {
    const big = sampleTool();
    const huge = { text: "x".repeat(MAX_LOOKUP_BODY) };
    {
      const s = server();
      s.replies.set("/usage", huge);
      const h = history();
      const session = new ToolSession("t");
      await session.lookup(big, depsOf(s.send, h), { subscriberId: "100234" });
      const before = session.getState();
      expect(await session.release(h.load)).toBe(false);
      expect(session.getState()).toBe(before);
    }
    {
      const s = server();
      s.replies.set("/usage", { token: "very-secret-token" });
      const h = history(["very-secret-token"]);
      const session = new ToolSession("t");
      await session.lookup(sampleTool(), depsOf(s.send, h), { subscriberId: "100234" });
      const before = session.getState();
      expect(await session.release(h.load)).toBe(false);
      expect(session.getState()).toBe(before);
    }
    {
      const { s, h, session } = await lookedUp();
      s.replies.set("/usage", { dataGb: 99 });
      await session.retryCall(sampleTool(), "c-usage", depsOf(s.send, h));
      const before = session.getState();
      expect(before.results["c-usage"].response?.body).toContain("99");
      expect(await session.release(h.load)).toBe(false);
      expect(session.getState()).toBe(before);
    }
  });

  it("keeps the bodies of a tool that keeps no history, without reading storage", async () => {
    const tool = sampleTool();
    tool.settings = { ...tool.settings, keepHistory: false };
    const { h, session } = await lookedUp(tool);
    expect(session.getState().recordId).toBeNull();
    expect(await session.release(h.load)).toBe(false);
    expect(h.loads).toEqual([]);
  });

  it("says the answers are gone when their saved copy was removed, and sends nothing", async () => {
    const { s, h, session } = await lookedUp();
    const inputs = session.getState().inputs;
    expect(await session.release(h.load)).toBe(true);
    h.kept.clear();
    await session.restore(h.load);
    const st = session.getState();
    expect(st.answersLost).toBe(true);
    expect(st.results).toEqual({});
    expect(st.releasedFrom).toBeNull();
    expect(st.recordId).toBeNull();
    expect(st.ranAt).toBeNull();
    expect(st.inputs).toBe(inputs);
    expect(s.sent).toEqual([]);
    // Look up clears the notice and fills the answers in again.
    await session.lookup(sampleTool(), depsOf(s.send, h), { subscriberId: "100234" });
    expect(session.getState().answersLost).toBe(false);
    expect(bodies(session.getState().results).every((b) => b !== "")).toBe(true);
  });

  it("says the answers are gone when the saved copy cannot be read", async () => {
    const { h, session } = await lookedUp();
    expect(await session.release(h.load)).toBe(true);
    await session.restore(() => Promise.reject(new Error("blocked")));
    expect(session.getState().answersLost).toBe(true);
  });

  it("refuses to refresh, retry or run an Action on answers whose bodies are out of memory", async () => {
    const { s, h, session } = await lookedUp();
    const tool = sampleTool();
    expect(await session.release(h.load)).toBe(true);
    const released = session.getState();
    expect(await session.retryCall(tool, "c-usage", depsOf(s.send, h))).toBeNull();
    await session.refreshCall(tool, "c-usage", depsOf(s.send, h));
    await session.refreshAll(tool, depsOf(s.send, h));
    expect(await session.runAction(tool, "c-suspend", { ...depsOf(s.send, h), confirm: async () => true })).toBeNull();
    expect(session.getState()).toBe(released);
    expect(s.sent).toEqual([]);
  });

  it("a new lookup during restore wins, and restore leaves it alone", async () => {
    const { s, h, session } = await lookedUp();
    expect(await session.release(h.load)).toBe(true);
    const gated = gatedLoad(h);
    const restoring = session.restore(gated.load);
    await session.lookup(sampleTool(), depsOf(s.send, h), { subscriberId: "100234" });
    const after = session.getState();
    gated.open();
    await restoring;
    expect(session.getState()).toBe(after);
    expect(after.releasedFrom).toBeNull();
  });

  it("a saved lookup shown while released replaces it", async () => {
    const { h, session } = await lookedUp();
    const id = session.getState().recordId!;
    expect(await session.release(h.load)).toBe(true);
    session.show((await h.load(id))!);
    expect(session.getState().releasedFrom).toBeNull();
    expect(bodies(session.getState().results).every((b) => b !== "")).toBe(true);
  });
});

describe("SessionRegistry.releaseHidden", () => {
  async function twoTools() {
    const s = server();
    const h = history();
    const registry = new SessionRegistry();
    for (const id of ["a", "b"]) await registry.get(id).lookup({ ...sampleTool(), id }, depsOf(s.send, h), { subscriberId: "100234" });
    return { registry, h };
  }

  it("never lets go of the tool on screen, nor of one hidden for less than the wait", async () => {
    const { registry, h } = await twoTools();
    registry.open("a", 0);
    registry.open("b", 0);
    expect(await registry.releaseHidden(h.load, 30_000, 60_000)).toEqual([]);
    expect(await registry.releaseHidden(h.load, 60_000, 60_000)).toEqual(["a"]);
    expect(registry.get("b").getState().releasedFrom).toBeNull();
  });

  it("restarts the hidden interval when a tool is reopened and hidden during a storage read", async () => {
    const { registry, h } = await twoTools();
    registry.open("a", 0);
    registry.open("b", 0);
    const gated = gatedLoad(h);
    const releasing = registry.releaseHidden(gated.load, 60_000, 60_000);
    registry.open("a", 60_001);
    registry.open("b", 60_001);
    gated.open();
    expect(await releasing).toEqual([]);
    expect(await registry.releaseHidden(h.load, 60_002, 60_000)).toEqual([]);
    expect(await registry.releaseHidden(h.load, 120_001, 60_000)).toEqual(["a"]);
  });

  it("keeps the bodies of a tool opened while its saved copy is being read", async () => {
    const { registry, h } = await twoTools();
    registry.open("b", 0);
    const gated = gatedLoad(h);
    const before = registry.get("a").getState();
    const releasing = registry.releaseHidden(gated.load, 0, 0);
    registry.open("a", 1);
    gated.open();
    expect(await releasing).toEqual([]);
    expect(registry.get("a").getState()).toBe(before);
  });
});
