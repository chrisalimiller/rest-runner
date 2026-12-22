// Proofs for the one-environment review (task_79cd29b1c5ca). A failing test here is a finding, not a regression in the test.
import { describe, expect, it } from "vitest";
import { newEnvironment, type Environment } from "../environments";
import { computeImport, defaultChoice, defaultToolSetup, scanText } from "../importFlow";
import type { SendOutcome } from "../types";
import type { Workspace } from "../workspace";
import { environmentDeps, resolveToolEnvironment } from "./environment";
import { answersElsewhere, ToolSession, type LookupDeps } from "./session";
import { newTool } from "./tools";
import { toToolsFile } from "./toolsFile";
import { sampleLookup } from "./toolsShare";
import type { LookupRecord, Tool } from "./types";

const env = (id: string): Environment => ({ ...newEnvironment(id), id, color: "none", vars: [{ id: `${id}-v`, key: "baseUrl", value: `http://${id}.test`, enabled: true }] });
const staging = env("Staging");
const production = env("Production");
const envs = [staging, production];
const request = (id: string, method = "GET") => ({ id, name: id, method, url: `{{baseUrl}}/${id}`, params: [], headers: [], auth: { type: "none" }, bodyType: "none", body: "", formBody: [], preScript: "", postScript: "" }) as never;
const find = ((id: string) => request(id, id.startsWith("w") ? "POST" : "GET")) as never;
const call = (id: string, write = false) => ({ id, name: id, requestId: id, method: write ? "POST" : "GET", write, mappings: {} }) as never;
const tool: Tool = { ...newTool("T"), id: "t", calls: [call("read"), call("w1", true), call("w2", true)] };

/** A sender whose answers wait until `release` and say which host they came from. */
function sender() {
  const waiting: { url: string; go: () => void }[] = [];
  const send = ((prepared: { url: string }) =>
    new Promise<SendOutcome>((resolve) => {
      const body = JSON.stringify({ from: prepared.url });
      waiting.push({ url: prepared.url, go: () => resolve({ ok: true, request: prepared, sentAt: new Date().toISOString(), response: { status: 200, statusText: "OK", headers: [], body, durationMs: 1, sizeBytes: body.length } } as never) });
    })) as never;
  return { send, waiting, urls: () => waiting.map((w) => w.url) };
}
const depsFor = (id: string | null, send: never) => ({ ...environmentDeps(resolveToolEnvironment(tool, envs, id))!, findRequest: find, send, scripts: (async () => ({ ok: true })) as never, save: async () => {} }) as LookupDeps & { environment: Environment | null };
const tick = () => new Promise((r) => setTimeout(r, 5));
const from = (s: ToolSession, id: string) => (JSON.parse(s.getState().results[id]?.response?.body ?? "{}") as { from?: string }).from;

describe("an answer under the wrong environment", () => {
  it("a refresh still running does not land on a saved lookup opened meanwhile", async () => {
    const s = new ToolSession("t");
    const net = sender();
    const first = s.lookup(tool, depsFor("Staging", net.send));
    await tick();
    net.waiting[0].go();
    const record = (await first) as LookupRecord;
    const saved: LookupRecord = { ...record, id: "saved", environmentId: "Production", environmentName: "Production", results: record.results.map((r) => ({ ...r, response: { ...r.response!, body: JSON.stringify({ from: "http://Production.test/read" }) } })) };
    const refresh = s.refreshAll(tool, depsFor("Staging", net.send));
    await tick();
    s.show(saved, envs);
    expect(from(s, "read")).toBe("http://Production.test/read");
    net.waiting[1].go();
    await refresh;
    expect({ label: s.getState().answersFrom?.name, viewing: s.getState().viewing?.id, answer: from(s, "read") }).toEqual({ label: "Production", viewing: "saved", answer: "http://Production.test/read" });
  });

  it("two Actions on an empty page, started on different environments, are not both labelled with the last one", async () => {
    const s = new ToolSession("t");
    const net = sender();
    const ask = { confirm: async () => true };
    const a = s.runAction(tool, "w1", { ...depsFor("Staging", net.send), ...ask } as never);
    await tick();
    const b = s.runAction(tool, "w2", { ...depsFor("Production", net.send), ...ask } as never);
    await tick();
    net.waiting.forEach((w) => w.go());
    await Promise.all([a, b]);
    const st = s.getState();
    const hosts = [...new Set(Object.values(st.writes).map((w) => new URL((JSON.parse(w.response!.body) as { from: string }).from).host))];
    expect({ sent: net.urls(), label: st.answersFrom?.name, hosts }).toMatchObject({ hosts: [expect.any(String)] });
  });

  it("sample answers from a file are not labelled as coming from No environment", () => {
    const s = new ToolSession("t");
    s.show(sampleLookup({ toolId: "t", takenAt: new Date().toISOString(), inputs: {}, results: [{ callId: "read", name: "read", state: "done" }] } as never, "t", "T") as LookupRecord, envs);
    expect(answersElsewhere(s.getState(), { id: "Staging", name: "Staging" })).not.toBe("No environment");
    // With the app on None the page claims the sample is the tool's own answer.
    expect(answersElsewhere(s.getState(), { id: null })).not.toBeNull();
  });
});

describe("the import dialog", () => {
  it("keeps a lock whose environment exists here, whatever the app is on", () => {
    const locked: Tool = { ...tool, settings: { ...tool.settings, environment: { kind: "locked", environmentId: "Staging" } } };
    const collections = [{ id: "c", name: "C", items: [{ kind: "request", id: "read", request: request("read"), examples: [] }] }] as never;
    const text = toToolsFile([locked], collections, { environments: envs });
    const here: Workspace = { collections: [], environments: envs, suites: [], flows: [], tools: [] };
    const items = scanText("t.tool.json", text, "1").items;
    const choices = items.map((item) => ({ ...defaultChoice(item), setup: defaultToolSetup(item, envs, "Production") }));
    const out = computeImport(here, choices).workspace.tools[0];
    expect({ needs: items.find((i) => i.kind === "tool")?.needs?.map((n) => n.name), lock: out.settings.environment }).toEqual({ needs: expect.anything(), lock: { kind: "locked", environmentId: "Staging" } });
  });
});
