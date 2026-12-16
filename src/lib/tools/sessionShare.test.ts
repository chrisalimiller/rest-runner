import { describe, expect, it, vi } from "vitest";
import type { SendFn } from "../batch";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, SendOutcome } from "../types";
import { CallShare } from "./callShare";
import type { CallSharing } from "./engine";
import { sampleFindRequest, sampleReply, sampleTool } from "./sample";
import { ToolSession, type LookupDeps } from "./session";
import type { Tool } from "./types";
import { reuseNote } from "./view";

/** Local fake server: answers from the sample replies and counts every send. */
function server() {
  const sent: string[] = [];
  const send: SendFn = async (req: PreparedRequest) => {
    sent.push(`${req.method} ${req.url}`);
    await new Promise((r) => setTimeout(r, 1));
    const body = JSON.stringify(sampleReply(req.url));
    return { ok: true, request: req, sentAt: new Date().toISOString(), response: { status: 200, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: 1 } } satisfies SendOutcome;
  };
  return { send, sent };
}

/** The sample tool with a Reuse answers time on every lookup call. */
function cachedTool(seconds = 60): Tool {
  const t = sampleTool();
  return { ...t, calls: t.calls.map((c) => (c.write ? c : { ...c, cacheSeconds: seconds })) };
}

const LOOKUP_CALLS = sampleTool().calls.filter((c) => !c.write).length;
const inputs = { subscriberId: "100234" };

function deps(send: SendFn, share: CallSharing | undefined): LookupDeps {
  return { findRequest: sampleFindRequest(), envVars: { baseUrl: "https://api.test" }, send, scripts: inlineScriptRunner, save: async () => true, share };
}

function sharing(cache: CallShare, fresh = false, environmentId: string | null = "env-1", transportRevision = "0:4194304"): CallSharing {
  return { cache, environmentId, transportRevision, fresh };
}

describe("Use mode call sharing through ToolSession", () => {
  it("a second Look up within the Reuse answers time sends nothing, and each block says its answer was reused", async () => {
    const s = server();
    const cache = new CallShare();
    const session = new ToolSession("t");
    await session.lookup(cachedTool(), deps(s.send, sharing(cache)), inputs);
    expect(s.sent).toHaveLength(LOOKUP_CALLS);
    await session.lookup(cachedTool(), deps(s.send, sharing(cache)), inputs);
    expect(s.sent).toHaveLength(LOOKUP_CALLS);
    const results = Object.values(session.getState().results);
    expect(results.every((r) => r.state === "done" && r.reused === "stored")).toBe(true);
    expect(reuseNote(results[0])).toMatchObject({ kind: "stored" });
  });

  it("without a Reuse answers time every Look up sends", async () => {
    const s = server();
    const cache = new CallShare();
    const session = new ToolSession("t");
    await session.lookup(sampleTool(), deps(s.send, sharing(cache)), inputs);
    await session.lookup(sampleTool(), deps(s.send, sharing(cache)), inputs);
    expect(s.sent).toHaveLength(2 * LOOKUP_CALLS);
  });

  it("Build's sample runs (no share) always send, even with a time set and a filled Use store", async () => {
    const s = server();
    const cache = new CallShare();
    await new ToolSession("use").lookup(cachedTool(), deps(s.send, sharing(cache)), inputs);
    const build = new ToolSession("build");
    await build.lookup(cachedTool(), deps(s.send, undefined), inputs);
    await build.lookup(cachedTool(), deps(s.send, undefined), inputs);
    expect(s.sent).toHaveLength(3 * LOOKUP_CALLS);
    expect(Object.values(build.getState().results).some((r) => r.reused)).toBe(false);
  });

  it("Retry and a block's Refresh (fresh) send again; a timed refresh (not fresh) reuses", async () => {
    const s = server();
    const cache = new CallShare();
    const session = new ToolSession("t");
    const tool = cachedTool();
    await session.lookup(tool, deps(s.send, sharing(cache)), inputs);
    s.sent.length = 0;
    await session.retryCall(tool, "c-devices", deps(s.send, sharing(cache, true)));
    expect(s.sent).toEqual(["GET https://api.test/subscribers/100234/devices"]);
    expect(session.getState().results["c-devices"].reused).toBeUndefined();
    s.sent.length = 0;
    await session.refreshCall(tool, "c-devices", deps(s.send, sharing(cache, true)));
    expect(s.sent).toHaveLength(1);
    s.sent.length = 0;
    await session.refreshAll(tool, deps(s.send, sharing(cache, false)));
    expect(s.sent).toHaveLength(0);
    await session.refreshAll(tool, deps(s.send, sharing(cache, true)));
    expect(s.sent).toHaveLength(LOOKUP_CALLS);
  });

  it("another environment or a certificate change is a different answer", async () => {
    const s = server();
    const cache = new CallShare();
    const session = new ToolSession("t");
    await session.lookup(cachedTool(), deps(s.send, sharing(cache, false, "env-1")), inputs);
    await session.lookup(cachedTool(), deps(s.send, sharing(cache, false, "env-2")), inputs);
    await session.lookup(cachedTool(), deps(s.send, sharing(cache, false, "env-1", "1:4194304")), inputs);
    expect(s.sent).toHaveLength(3 * LOOKUP_CALLS);
  });

  it("an Action button's write empties the store, so the next Look up sends", async () => {
    const s = server();
    const cache = new CallShare();
    const session = new ToolSession("t");
    const tool = cachedTool();
    await session.lookup(tool, deps(s.send, sharing(cache)), inputs);
    const r = await session.runAction(tool, "c-suspend", { ...deps(s.send, sharing(cache, true)), environment: null, confirm: vi.fn(async () => true) });
    expect(r?.state).toBe("done");
    s.sent.length = 0;
    await session.lookup(tool, deps(s.send, sharing(cache)), inputs);
    expect(s.sent).toHaveLength(LOOKUP_CALLS);
  });
});

describe("reuseNote", () => {
  it("is null for an answer sent for this call", () => {
    expect(reuseNote(undefined)).toBeNull();
    expect(reuseNote({ sentAt: "2026-12-16T10:00:00.000Z" })).toBeNull();
  });
  it("gives when a kept answer was fetched, and marks a joined send", () => {
    expect(reuseNote({ reused: "stored", sentAt: "2026-12-16T10:00:00.000Z" })).toEqual({ kind: "stored", fetchedAt: Date.parse("2026-12-16T10:00:00.000Z") });
    expect(reuseNote({ reused: "stored", sentAt: "not a date" })).toEqual({ kind: "stored", fetchedAt: null });
    expect(reuseNote({ reused: "in-flight" })).toEqual({ kind: "in-flight" });
  });
});
