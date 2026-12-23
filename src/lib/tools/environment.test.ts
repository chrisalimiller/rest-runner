import { describe, expect, it, vi } from "vitest";
import type { SendFn } from "../batch";
import { newEnvironment, type Environment } from "../environments";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, SendOutcome } from "../types";
import { environmentDeps, recordEnvironmentId, resolveToolEnvironment, unlockNeedsConfirm } from "./environment";
import { sampleFindRequest, sampleReply, sampleTool } from "./sample";
import { answersElsewhere, ToolSession, type LookupDeps } from "./session";
import { sampleLookup } from "./toolsShare";
import type { Tool, ToolEnvironment } from "./types";

const env = (id: string, name: string): Environment => ({ ...newEnvironment(name), id });
const environments = [env("staging", "Staging"), env("prod", "Production")];
const tool = (environment: ToolEnvironment): Tool => ({ ...sampleTool(), settings: { environment, runOnOpen: false, keepHistory: true } });
const follow = tool({ kind: "follow" });
const lockedTo = (environmentId: string | null) => tool({ kind: "locked", environmentId });

describe("resolveToolEnvironment", () => {
  it("follows the app selection, none included", () => {
    expect(resolveToolEnvironment(follow, environments, "prod")).toEqual({ usable: true, locked: false, environment: environments[1] });
    expect(resolveToolEnvironment(follow, environments, null)).toEqual({ usable: true, locked: false, environment: null });
    expect(resolveToolEnvironment(follow, environments, "gone")).toEqual({ usable: true, locked: false, environment: null });
  });

  it("stays on the lock whatever the app selects", () => {
    expect(resolveToolEnvironment(lockedTo("staging"), environments, "prod")).toEqual({ usable: true, locked: true, environment: environments[0] });
    expect(resolveToolEnvironment(lockedTo(null), environments, "prod")).toEqual({ usable: true, locked: true, environment: null });
  });

  it("is not usable when the locked environment is gone, so there is nothing to send with", () => {
    const on = resolveToolEnvironment(lockedTo("gone"), environments, "prod");
    expect(on).toEqual({ usable: false, locked: true, environmentId: "gone" });
    expect(environmentDeps(on)).toBeNull();
  });
});

describe("unlockNeedsConfirm", () => {
  const app = (id: string | null) => environments.find((e) => e.id === id) ?? null;
  it.each([
    ["staging", "prod", true],
    ["staging", "staging", false],
    [null, "prod", true],
    [null, null, false],
    ["staging", null, true],
    ["gone", "prod", true],
    ["gone", null, true],
  ])("locked to %s with the app on %s: %s", (lock, selected, asks) => {
    expect(unlockNeedsConfirm(resolveToolEnvironment(lockedTo(lock), environments, selected), app(selected))).toBe(asks);
  });
});

function server() {
  const sent: string[] = [];
  const held: (() => void)[] = [];
  let holding = false;
  const send: SendFn = async (req: PreparedRequest) => {
    sent.push(req.url);
    if (holding) await new Promise<void>((resolve) => held.push(resolve));
    const body = JSON.stringify(sampleReply(req.url));
    return { request: req, sentAt: new Date().toISOString(), ok: true, response: { status: 200, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: 1 } } satisfies SendOutcome;
  };
  return { send, sent, hold: () => (holding = true), release: () => ((holding = false), held.splice(0).forEach((go) => go())) };
}

const deps = (send: SendFn, id: string, name: string): LookupDeps => ({ findRequest: sampleFindRequest(), envVars: { baseUrl: `https://${id}.test` }, environmentId: id, environmentName: name, send, scripts: inlineScriptRunner, save: async () => true });

describe("answers from another environment", () => {
  const staging = (s: SendFn) => deps(s, "staging", "Staging");
  const prod = (s: SendFn) => deps(s, "prod", "Production");

  async function onStaging() {
    const s = server();
    const session = new ToolSession("t");
    await session.lookup(follow, staging(s.send), { subscriberId: "100234" });
    s.sent.length = 0;
    return { ...s, session };
  }

  it("are named, and no follow-up call adds another environment's answer to them", async () => {
    const { session, send, sent } = await onStaging();
    const before = session.getState().results;
    expect(answersElsewhere(session.getState(), { id: "prod", name: "Production" })).toBe("Staging");
    expect(answersElsewhere(session.getState(), { id: "staging", name: "Staging" })).toBeNull();

    await session.retryCall(follow, "c-account", prod(send));
    await session.retryItem(follow, "c-account", 0, prod(send));
    await session.changePick(follow, "c-subscriber", null, prod(send));
    await session.refreshCall(follow, "c-account", prod(send));
    await session.refreshAll(follow, prod(send));
    const action = await session.runAction(follow, "c-suspend", { ...prod(send), confirm: async () => true });

    expect(sent).toEqual([]);
    expect(session.getState().results).toBe(before);
    expect(action).toMatchObject({ state: "skipped", message: "Not sent: the answers on this page are from Staging. Look up again first." });
  });

  it("do not include a follow-up still in flight when a new lookup starts", async () => {
    const { session, send, hold, release } = await onStaging();
    hold();
    const late = session.retryCall(follow, "c-account", staging(send));
    await new Promise((r) => setTimeout(r, 5));
    const next = server();
    await session.lookup(follow, prod(next.send));
    const fresh = session.getState().results;
    release();
    await late;
    expect(session.getState().results).toBe(fresh);
  });

  it("keeps a saved lookup on screen when an earlier refresh finishes", async () => {
    const { session, send, hold, release } = await onStaging();
    const saved = (await new ToolSession("t").lookup(follow, prod(server().send)))!;
    hold();
    const refreshing = session.refreshAll(follow, staging(send));
    session.show(saved, environments);
    release();
    await refreshing;
    expect(session.getState()).toMatchObject({ refreshing: false, viewing: saved, answersFrom: { name: "Production" } });
    expect(session.getState().results["c-subscriber"]).toBe(saved.results.find((r) => r.callId === "c-subscriber"));
  });

  it("names the environment of each Action started on an empty page", async () => {
    const s = server();
    const session = new ToolSession("t");
    const suspend = follow.calls.find((c) => c.id === "c-suspend")!;
    const twoActions = { ...follow, calls: [...follow.calls, { ...suspend, id: "second", name: "Second Action" }] };
    const confirm = async () => true;
    s.hold();
    const first = session.runAction(twoActions, suspend.id, { ...staging(s.send), confirm });
    await vi.waitFor(() => expect(s.sent).toHaveLength(1));
    const second = session.runAction(twoActions, "second", { ...prod(s.send), confirm });
    await vi.waitFor(() => expect(s.sent).toHaveLength(2));
    s.release();
    await Promise.all([first, second]);

    expect(s.sent.map((url) => new URL(url).host)).toEqual(["staging.test", "prod.test"]);
    expect(Object.keys(session.getState().writes)).toEqual([suspend.id]);
    expect(session.getState().answersFrom?.name).toBe("Staging");
    expect(session.getState().lateAction).toBe("Second Action on Production answered 200.");
  });

  it("treats imported sample answers as a sample even when the app uses no environment", () => {
    const session = new ToolSession("t");
    session.show(sampleLookup({
      toolId: "t",
      takenAt: new Date().toISOString(),
      inputs: {},
      results: [{ callId: "read", name: "Read", state: "done" }],
    }, "t", "Tool"), environments);
    expect(answersElsewhere(session.getState(), { id: null })).toBe("the imported sample");
    expect(answersElsewhere(session.getState(), { id: "staging", name: "Staging" })).toBe("the imported sample");
  });

  it("a saved lookup keeps the environment it ran on", async () => {
    const s = server();
    const session = new ToolSession("t");
    const record = (await session.lookup(follow, staging(s.send), { subscriberId: "100234" }))!;
    expect(record.environmentId).toBe("staging");
    const other = new ToolSession("t");
    other.show(record, environments);
    expect(answersElsewhere(other.getState(), { id: "prod", name: "Production" })).toBe("Staging");
  });

  it("reads the environment of a lookup saved before ids were kept from its name", () => {
    expect(recordEnvironmentId({ environmentName: "Production" }, environments)).toBe("prod");
    expect(recordEnvironmentId({ environmentName: "Renamed since" }, environments)).toBeUndefined();
    expect(recordEnvironmentId({}, environments)).toBeNull();
  });
  it("resolves duplicate names to the current tool environment only when it matches", () => {
    const duplicate = [...environments, { ...environments.find((e) => e.id === "prod")!, id: "duplicate" }];
    const record = { environmentName: "Production" };
    expect(recordEnvironmentId(record, duplicate, "duplicate")).toBe("duplicate");
    expect(recordEnvironmentId(record, duplicate, "staging")).toBeUndefined();
    expect(recordEnvironmentId(record, environments, "staging")).toBe("prod");
    expect(recordEnvironmentId(record, environments.filter((e) => e.id !== "prod"), "staging")).toBeUndefined();
    expect(recordEnvironmentId(record, environments.map((e) => e.id === "prod" ? { ...e, name: "Renamed" } : e), "prod")).toBeUndefined();
  });
});

describe("an environment whose name is only spaces", () => {
  it("is named (unnamed) wherever a tool shows it", () => {
    const blank = { ...environments[0], name: "   " };
    expect(environmentDeps({ usable: true, locked: false, environment: blank })?.environmentName).toBe("(unnamed)");
  });
});
