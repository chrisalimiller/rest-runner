import { describe, expect, it } from "vitest";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { SendFn } from "../batch";
import { sampleFindRequest, sampleReply, sampleTool } from "./sample";
import { answersElsewhere, ToolSession, type ActionDeps } from "./session";
import type { LookupRecord } from "./types";

const send: SendFn = async (request) => {
  const body = JSON.stringify(sampleReply(request.url));
  return { request, sentAt: new Date().toISOString(), ok: true, response: { status: 200, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: 1 } };
};
const on = (id: string, name: string): ActionDeps => ({ findRequest: sampleFindRequest(), envVars: { baseUrl: `https://${id}.test` }, environmentId: id, environmentName: name, send, scripts: inlineScriptRunner, confirm: async () => true });

describe("answers that could not be restored", () => {
  it("does not leave an action answer from Local on a page that now runs on Staging", async () => {
    const tool = sampleTool();
    const write = tool.calls.find((c) => c.write)!.id;
    const s = new ToolSession(tool.id);
    let saved: LookupRecord | undefined;
    await s.lookup(tool, { ...on("local", "Local"), save: async (r) => ((saved = structuredClone(r)), true) }, { subscriberId: "100234" });
    await s.runAction(tool, write, on("local", "Local"));
    expect(await s.release(async () => saved)).toBe(true);
    await s.restore(async () => undefined);
    const state = s.getState();
    const left = Object.values(state.writes).map((w) => w.request?.url);
    expect({ left, from: answersElsewhere(state, { id: "staging", name: "Staging" }) }).toSatisfy((x: { left: unknown[]; from: string | null }) => x.left.length === 0 || x.from === "Local");
  });
});

it("runs an action-only tool after switching and replaces the old answer", async () => {
  const sample = sampleTool();
  const write = sample.calls.find((c) => c.write)!;
  const tool = { ...sample, calls: [write] };
  const s = new ToolSession(tool.id);
  s.setInput("subscriberId", "100234");
  await s.runAction(tool, write.id, on("local", "Local"));
  expect(answersElsewhere(s.getState(), { id: "staging" })).toBe("Local");
  const response = await s.runAction(tool, write.id, on("staging", "Staging"));
  expect(response?.request?.url).toContain("staging.test");
  expect(s.getState().answersFrom?.name).toBe("Staging");
});
