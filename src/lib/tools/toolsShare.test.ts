import { describe, expect, it } from "vitest";
import { newCollection, requestNode } from "../collections";
import { newRequest } from "../defaults";
import { newEnvironment, type Environment } from "../environments";
import { applyToolSetup, computeImport, defaultChoice, defaultToolSetup, scanText, setupEnvironment, type ToolSetup } from "../importFlow";
import type { Workspace } from "../workspace";
import { SAMPLE_CALL_CAP, buildSamples, cleanNeeds, describeNeeds, cleanSamples, isDefinedIn, needsOfTool, sampleLookup, toolsNeeds } from "./toolsShare";
import { importToolsFile, readToolsShare, toToolsFile, toolsFileVersionNeeded, TOOLS_FILE_VERSION } from "./toolsFile";
import { newCall, newTool } from "./tools";
import type { CallResult, LookupRecord, Tool } from "./types";

const SECRET = "sk-live-9f8e7d6c5b4a-PLANTED";
const BASE = "https://dev.internal.example.test";

function env(vars: [string, string, boolean?][], name = "Dev"): Environment {
  return { ...newEnvironment(name), vars: vars.map(([key, value, secret], i) => ({ id: `${name}-${i}`, key, value, enabled: true, ...(secret ? { secret: true } : {}) })) };
}

/** One request that uses the environment (`{{baseUrl}}`, a bearer `{{apiToken}}`) and one tool input (`{{city}}`). */
function setup() {
  const req = { ...newRequest(), id: "req-1", name: "Weather", method: "GET" as const, url: "{{baseUrl}}/weather/{{city}}?page={{__page_0}}", auth: { type: "bearer" as const, token: "{{apiToken}}" } };
  const c = newCollection("API");
  c.items = [requestNode(req)];
  const tool: Tool = { ...newTool("Weather"), inputs: [{ name: "city", label: "City", kind: "text" }] };
  const call = { ...newCall("req-1", "Get weather"), mappings: { city: { input: "city" } } };
  tool.calls = [call];
  return { collections: [c], tool, call, req };
}

function good(callId: string, body: string, extra: Partial<CallResult> = {}): CallResult {
  return { callId, name: "Get weather", state: "done", status: 200, response: { status: 200, statusText: "OK", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 5 }, request: { method: "GET", url: `${BASE}/weather/Oslo` }, ...extra };
}

function record(toolId: string, startedAt: string, results: CallResult[], inputs: Record<string, string> = { city: "Oslo" }): LookupRecord {
  return { id: `l-${startedAt}`, toolId, toolName: "Weather", startedAt, inputs, results, stopped: false };
}

describe("what the tools need", () => {
  it("lists the environment variables, not the inputs, mapped values or page variables", () => {
    const { collections, tool } = setup();
    const needs = toolsNeeds([tool], collections, [env([["baseUrl", BASE], ["apiToken", SECRET, true]])]);
    expect(needs.variables).toEqual([
      { name: "baseUrl", usedBy: ["Get weather"], secret: false },
      { name: "apiToken", usedBy: ["Get weather"], secret: true },
    ]);
  });

  it("names every call that uses a variable once, and skips a variable a call field or a fixed value fills", () => {
    const { collections, tool } = setup();
    const again = { ...newCall("req-1", "Again"), mappings: { city: { fixed: "Bergen" }, baseUrl: { fixed: "https://x.test" }, apiToken: { call: { callId: tool.calls[0].id, path: "token" } } } };
    const needs = toolsNeeds([{ ...tool, calls: [...tool.calls, again, { ...again, id: "other", name: "Again" }] }], collections);
    expect(needs.variables.map((v) => [v.name, v.usedBy])).toEqual([
      ["baseUrl", ["Get weather"]],
      ["apiToken", ["Get weather"]],
    ]);
  });

  it("does not list a name that is an input, a date-range part or a derived value", () => {
    const { collections, tool } = setup();
    const req = { ...newRequest(), id: "req-2", url: "{{baseUrl}}/{{when.from}}/{{when.to}}/{{since}}/{{city}}" };
    collections[0].items.push(requestNode(req));
    const t: Tool = { ...tool, inputs: [...tool.inputs, { name: "when", label: "When", kind: "date-range" }], derived: [{ name: "since", expr: "today()" }], calls: [newCall("req-2", "Range")] };
    expect(toolsNeeds([t], collections).variables.map((v) => v.name)).toEqual(["baseUrl"]);
  });

  it("is not secret when no environment says so, whatever the name", () => {
    const { collections, tool } = setup();
    expect(toolsNeeds([tool], collections, [env([["apiToken", SECRET]])]).variables.find((v) => v.name === "apiToken")?.secret).toBe(false);
    expect(toolsNeeds([tool], collections, [env([["x", "1"]]), env([["apiToken", SECRET, true]], "Prod")]).variables.find((v) => v.name === "apiToken")?.secret).toBe(true);
  });

  it("reads a call to an example's own request", () => {
    const { collections } = setup();
    const node = requestNode({ ...newRequest(), id: "req-3", url: "{{host}}/a" }, [{ id: "ex-1", name: "Ex", request: { ...newRequest(), id: "ex-1", url: "{{exampleHost}}/b" } }]);
    collections[0].items.push(node);
    const t: Tool = { ...newTool("T"), calls: [newCall("ex-1", "Example call")] };
    expect(toolsNeeds([t], collections).variables.map((v) => v.name)).toEqual(["exampleHost"]);
  });
});

describe("the tools file", () => {
  it("stays exactly as before when the tools need nothing", () => {
    const c = newCollection("API");
    c.items = [requestNode({ ...newRequest(), id: "r", url: "https://x.test/a" })];
    const tool = { ...newTool("T"), calls: [newCall("r", "A")] };
    const file = JSON.parse(toToolsFile([tool], [c], { environments: [env([["baseUrl", BASE]])] }));
    expect(Object.keys(file)).toEqual(["app", "kind", "version", "exportedAt", "tools", "requests"]);
    expect(file.version).toBe(1);
  });

  it("adds the needs, needs version 6, and an old reader refuses it", () => {
    const { collections, tool } = setup();
    const file = JSON.parse(toToolsFile([tool], collections, { environments: [env([["baseUrl", BASE], ["apiToken", SECRET, true]])] }));
    expect(file.needs.variables.map((v: { name: string }) => v.name)).toEqual(["baseUrl", "apiToken"]);
    expect(file.version).toBe(6);
    expect(toolsFileVersionNeeded([tool], [], { needs: { variables: [{ name: "a", usedBy: [], secret: false }] } })).toBe(6);
    expect(toolsFileVersionNeeded([tool], [], { samples: [{ toolId: "t", takenAt: "", inputs: {}, results: [] }] })).toBe(6);
    expect(TOOLS_FILE_VERSION).toBe(7);
    expect(() => importToolsFile(JSON.stringify({ app: "rest-runner", kind: "tools", version: 8, tools: [], requests: [] }), { tools: [], collections: [], environments: [] })).toThrow(/newer REST Runner/);
  });

  it("never writes a variable value, secret or not, anywhere in the file", () => {
    const { collections, tool, call } = setup();
    const environments = [env([["baseUrl", BASE], ["apiToken", SECRET, true], ["note", "visible-value-123"]])];
    const secrets = [SECRET];
    // The lookup also holds the address it sent to (BASE is in its request line) and a server that echoed the token back.
    const echoed = JSON.stringify({ city: "Oslo", sent: `Bearer ${SECRET}` });
    const lookups = { [tool.id]: [record(tool.id, "2026-12-14T10:00:00.000Z", [good(call.id, echoed)], { city: "Oslo", key: SECRET })] };
    const { samples } = buildSamples([tool], lookups, secrets);
    const text = toToolsFile([tool], collections, { environments, samples });
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(encodeURIComponent(SECRET));
    expect(text).not.toContain(BASE);
    expect(text).not.toContain("visible-value-123");
    expect(text).toContain("apiToken");
    expect(text).toContain("••••••");
  });

  it("drops credential headers from sample responses", () => {
    const { collections, tool, call } = setup();
    const result = good(call.id, '{"value":4}');
    result.response!.headers.push(["X-Auth-Token", "sample-token"]);
    const lookup = record(tool.id, "2026-12-14T10:00:00.000Z", [result]);
    const { samples } = buildSamples([tool], { [tool.id]: [lookup] }, [], collections);
    expect(samples[0].results[0].response?.headers).toEqual([["content-type", "application/json"]]);
  });

  it("omits responses containing credential fields", () => {
    const { collections, tool, call } = setup();
    const result = good(call.id, '{"data":[{"access_token":"sample-token"}]}');
    const lookup = record(tool.id, "2026-12-14T10:00:00.000Z", [result]);
    const { samples, omitted } = buildSamples([tool], { [tool.id]: [lookup] }, [], collections);
    expect(samples).toEqual([]);
    expect(omitted).toMatchObject([{ reason: "credential" }]);
  });

  it("keeps ordinary record identifiers, cursor tokens, and URLs in samples", () => {
    const { collections, tool, call } = setup();
    const body = '{"key":"RR-1","nextPageToken":"page-2","keys_url":"https://example.test/keys"}';
    const lookup = record(tool.id, "2026-12-14T10:00:00.000Z", [good(call.id, body)]);
    const { samples, omitted } = buildSamples([tool], { [tool.id]: [lookup] }, [], collections);
    expect(omitted).toEqual([]);
    expect(samples[0].results[0].response?.body).toBe(body);
  });

  it("keeps samples off when authentication depends on tool-supplied values", () => {
    const { collections, tool, call } = setup();
    tool.calls = [{ ...call, mappings: { ...call.mappings, apiToken: { input: "city" } } }];
    const lookup = record(tool.id, "2026-12-14T10:00:00.000Z", [good(call.id, '{"value":4}')]);
    const { samples, omitted } = buildSamples([tool], { [tool.id]: [lookup] }, [], collections);
    expect(samples).toEqual([]);
    expect(omitted).toMatchObject([{ reason: "credential" }]);
  });

  it("leaves the sample answers out unless they are given", () => {
    const { collections, tool } = setup();
    expect(JSON.parse(toToolsFile([tool], collections)).samples).toBeUndefined();
  });

  it("round-trips the needs and the samples, and offers them to the importer", () => {
    const { collections, tool, call } = setup();
    const { samples } = buildSamples([tool], { [tool.id]: [record(tool.id, "2026-12-14T10:00:00.000Z", [good(call.id, '{"temp":4}')])] }, []);
    const text = toToolsFile([tool], collections, { environments: [env([["apiToken", SECRET, true]])], samples });
    const share = readToolsShare(text);
    expect(share.needs).toEqual([
      { name: "baseUrl", usedBy: ["Get weather"], secret: false },
      { name: "apiToken", usedBy: ["Get weather"], secret: true },
    ]);
    expect(share.samples).toHaveLength(1);
    expect(share.samples[0].results[0].response?.body).toBe('{"temp":4}');
    expect(importToolsFile(text, { tools: [], collections: [], environments: [] }).counts).toEqual({ tools: [1, 0], requests: [1, 0] });
  });
});

describe("sample answers", () => {
  it("takes each call's newest successful answer, skipping a newer failure", () => {
    const { tool, call } = setup();
    const second = { ...newCall("req-1", "Second"), mappings: {} };
    const t = { ...tool, calls: [call, second] };
    const failed = good(call.id, "{}", { status: 500, response: { status: 500, statusText: "x", headers: [], body: "err", sizeBytes: 3, durationMs: 1 } });
    const lookups = {
      [t.id]: [
        record(t.id, "2026-12-14T09:00:00.000Z", [good(call.id, '{"v":"old"}'), good(second.id, '{"v":"second"}', { callId: second.id })]),
        record(t.id, "2026-12-14T11:00:00.000Z", [failed, { callId: second.id, name: "Second", state: "network-error", error: "refused" }], { city: "Bergen" }),
        record(t.id, "2026-12-14T10:00:00.000Z", [good(call.id, '{"v":"new"}')], { city: "Oslo" }),
      ],
    };
    const { samples } = buildSamples([t], lookups, []);
    expect(samples).toHaveLength(1);
    expect(samples[0].results.map((r) => [r.callId === call.id ? "first" : "second", r.response?.body])).toEqual([["first", '{"v":"new"}'], ["second", '{"v":"second"}']]);
    expect(samples[0].takenAt).toBe("2026-12-14T10:00:00.000Z");
    expect(samples[0].inputs).toEqual({ city: "Oslo" });
  });

  it("leaves out an image and an answer over the size cap, and says which", () => {
    const { tool, call } = setup();
    const second = newCall("req-1", "Big");
    const third = newCall("req-1", "Pic");
    const big = "x".repeat(SAMPLE_CALL_CAP + 1);
    const pic = good(third.id, "�PNG", { callId: third.id, response: { status: 200, statusText: "OK", headers: [["content-type", "image/png"]], body: "�PNG", bodyBase64: "iVBORw==" as never, sizeBytes: 4, durationMs: 1 } });
    const t = { ...tool, calls: [call, second, third] };
    const { samples, omitted } = buildSamples([t], { [t.id]: [record(t.id, "2026-12-14T10:00:00.000Z", [good(call.id, "{}"), good(second.id, big, { callId: second.id }), pic])] }, []);
    expect(samples[0].results.map((r) => r.callId)).toEqual([call.id]);
    expect(omitted).toEqual([{ tool: "Weather", call: "Big", reason: "too-large" }, { tool: "Weather", call: "Pic", reason: "image" }]);
    expect(JSON.stringify(samples)).not.toContain("bodyBase64");
  });

  it("keeps a call that runs once per item when one item got an answer, and drops no-one's cookies", () => {
    const { tool, call } = setup();
    const each: CallResult = {
      callId: call.id,
      name: "Get weather",
      state: "done",
      each: [
        { index: 0, key: "Oslo", state: "done", status: 200, response: { status: 200, statusText: "OK", headers: [["set-cookie", "sid=abc"], ["content-type", "application/json"]], body: "{}", sizeBytes: 2, durationMs: 1 } },
        { index: 1, key: "Bergen", state: "network-error", error: "refused" },
      ],
      eachTotal: 2,
    };
    const { samples } = buildSamples([tool], { [tool.id]: [record(tool.id, "2026-12-14T10:00:00.000Z", [each])] }, []);
    expect(samples[0].results[0].each).toHaveLength(2);
    expect(JSON.stringify(samples)).not.toContain("sid=abc");
  });

  it("gives a tool with nothing successful no sample", () => {
    const { tool } = setup();
    expect(buildSamples([tool], {}, []).samples).toEqual([]);
  });
});

describe("reading the file's needs and samples", () => {
  it("drops junk without throwing", () => {
    expect(cleanNeeds(undefined)).toEqual([]);
    expect(cleanNeeds("x")).toEqual([]);
    expect(cleanNeeds({ variables: "no" })).toEqual([]);
    expect(
      cleanNeeds({
        variables: [null, 5, { name: 3 }, { name: "" }, { name: "{{bad}}" }, { name: "ok", usedBy: ["A", 7, null], secret: "yes" }, { name: "ok" }, { name: "key", usedBy: "x", secret: true }],
      }),
    ).toEqual([
      { name: "ok", usedBy: ["A"], secret: false },
      { name: "key", usedBy: [], secret: true },
    ]);
  });

  it("drops samples that are not the expected shape, and bytes", () => {
    const { tool, call } = setup();
    const t = [tool];
    expect(cleanSamples(undefined, t)).toEqual([]);
    expect(cleanSamples([null, "x", { toolId: "nope", results: [] }, { toolId: tool.id, results: "x" }, { toolId: tool.id, results: [{ callId: "nope" }, { callId: call.id }] }], t)).toEqual([]);
    const ok = cleanSamples(
      [
        {
          toolId: tool.id,
          takenAt: "not a date",
          inputs: { city: "Oslo", n: 4 },
          results: [
            { callId: call.id, state: "failed", response: { status: 200, statusText: "OK", headers: [["a", "b"], ["bad"], 5], body: "{}", bodyBase64: "AAAA", extra: 1 }, request: { url: "x" }, evil: true },
            { callId: call.id, response: { status: 200, body: "dup" } },
          ],
        },
      ],
      t,
    );
    expect(ok).toHaveLength(1);
    expect(ok[0].inputs).toEqual({ city: "Oslo" });
    expect(Number.isNaN(Date.parse(ok[0].takenAt))).toBe(false);
    expect(ok[0].results).toHaveLength(1);
    expect(ok[0].results[0]).toEqual({
      callId: call.id,
      name: "Get weather",
      state: "done",
      status: 200,
      response: { status: 200, statusText: "OK", headers: [["a", "b"]], body: "{}", sizeBytes: 2, durationMs: 0 },
    });
  });

  it("refuses a body over the cap, a status that is not one, and per-item answers with none done", () => {
    const { tool, call } = setup();
    const base = { toolId: tool.id, takenAt: "2026-12-14T10:00:00.000Z", inputs: {} };
    const body = (b: string, status = 200) => ({ callId: call.id, response: { status, body: b } });
    expect(cleanSamples([{ ...base, results: [body("x".repeat(SAMPLE_CALL_CAP + 1))] }], [tool])).toEqual([]);
    expect(cleanSamples([{ ...base, results: [body("{}", 99)] }], [tool])).toEqual([]);
    expect(cleanSamples([{ ...base, results: [{ callId: call.id, each: [{ index: 0, state: "network-error", error: "x" }] }] }], [tool])).toEqual([]);
  });

  it("survives a file whose needs and samples are junk", () => {
    const text = JSON.stringify({ app: "rest-runner", kind: "tools", version: 6, tools: [], requests: [], needs: 7, samples: { a: 1 } });
    expect(readToolsShare(text)).toEqual({ needs: [], samples: [] });
    expect(readToolsShare("not json")).toEqual({ needs: [], samples: [] });
    expect(() => importToolsFile(text, { tools: [], collections: [], environments: [] })).not.toThrow();
  });

  it("makes a saved lookup marked as a sample, under the imported tool's id", () => {
    const { tool, call } = setup();
    const { samples } = buildSamples([tool], { [tool.id]: [record(tool.id, "2026-12-14T10:00:00.000Z", [good(call.id, "{}")])] }, []);
    const lookup = sampleLookup(samples[0], "new-id", "Weather (2)");
    expect(lookup).toMatchObject({ toolId: "new-id", toolName: "Weather (2)", startedAt: "2026-12-14T10:00:00.000Z", sample: true, stopped: false });
    expect(lookup.id).not.toBe("");
  });

  it("gives a tool the needs its own calls use", () => {
    const { tool } = setup();
    const needs = [{ name: "a", usedBy: ["Get weather"], secret: false }, { name: "b", usedBy: ["Other tool's call"], secret: false }, { name: "c", usedBy: [], secret: true }];
    expect(needsOfTool(tool, needs).map((n) => n.name)).toEqual(["a", "c"]);
  });
});

describe("importing with a setup", () => {
  const empty: Workspace = { collections: [], environments: [], suites: [], flows: [], tools: [] };
  const needs = [
    { name: "baseUrl", usedBy: ["Get weather"], secret: false },
    { name: "apiToken", usedBy: ["Get weather"], secret: true },
  ];

  function fileItem(withSample = true) {
    const { collections, tool, call } = setup();
    const { samples } = buildSamples([tool], { [tool.id]: [record(tool.id, "2026-12-14T10:00:00.000Z", [good(call.id, '{"temp":4}')])] }, []);
    const text = toToolsFile([tool], collections, { environments: [env([["apiToken", SECRET, true]])], samples: withSample ? samples : undefined });
    return { scanned: scanText("w.tool.json", text), tool };
  }

  it("shows the needs and the sample on the tool item", () => {
    const { scanned } = fileItem();
    const item = scanned.items.find((i) => i.kind === "tool")!;
    expect(item.needs?.map((n) => [n.name, n.secret])).toEqual([["baseUrl", false], ["apiToken", true]]);
    expect(item.sample?.results).toHaveLength(1);
    expect(scanned.items.some((i) => i.kind === "collection"), "its requests come with it").toBe(false);
  });

  it("says what the tool needs in one line", () => {
    expect(describeNeeds(needs)).toBe("baseUrl, apiToken (secret)");
  });

  it("tells which needs an environment already defines", () => {
    const e = env([["baseUrl", BASE], ["apiToken", "", true]]);
    expect(isDefinedIn(e, "baseUrl")).toBe(true);
    expect(isDefinedIn(e, "apiToken")).toBe(false);
    expect(isDefinedIn(e, "nope")).toBe(false);
    expect(isDefinedIn(undefined, "baseUrl")).toBe(false);
  });

  it("fills the missing variables of an environment that exists, leaves the rest alone, and points the tool at it", () => {
    const dev = env([["baseUrl", BASE], ["other", "keep"]]);
    const setup: ToolSetup = { target: { kind: "existing", envId: dev.id }, values: { baseUrl: "https://ignored.test", apiToken: "typed-token-1" } };
    const r = applyToolSetup([dev], needs, setup);
    expect(r.environmentId).toBe(dev.id);
    const vars = r.environments[0].vars;
    expect(vars.find((v) => v.key === "baseUrl")?.value).toBe(BASE);
    expect(vars.find((v) => v.key === "other")?.value).toBe("keep");
    expect(vars.find((v) => v.key === "apiToken")).toMatchObject({ value: "typed-token-1", secret: true, enabled: true });
  });

  it("creates a new environment with only what was typed, secrets marked, and a name nobody has", () => {
    const r = applyToolSetup([env([], "Weather")], needs, { target: { kind: "new", name: "Weather" }, values: { baseUrl: "https://a.test", apiToken: "" } });
    expect(r.environments.map((e) => e.name)).toEqual(["Weather", "Weather (2)"]);
    expect(r.environments[1].vars.map((v) => [v.key, v.value, v.secret])).toEqual([["baseUrl", "https://a.test", undefined]]);
    expect(r.environmentId).toBe(r.environments[1].id);
  });

  it("marks an existing blank variable secret when setup fills a required secret", () => {
    const existing = env([["value", ""]]);
    const needs = [{ name: "value", usedBy: [], secret: true }];
    const setup: ToolSetup = { target: { kind: "existing", envId: existing.id }, values: { value: "sample-value" } };
    const result = applyToolSetup([existing], needs, setup);
    expect(result.environments[0].vars[0]).toMatchObject({ id: existing.vars[0].id, key: "value", value: "sample-value", secret: true, enabled: true });
  });

  it("marks a secret-looking name secret even when the file did not", () => {
    const r = applyToolSetup([], [{ name: "clientSecret", usedBy: [], secret: false }], { target: { kind: "new", name: "X" }, values: { clientSecret: "abcd1234" } });
    expect(r.environments[0].vars[0].secret).toBe(true);
  });

  it("changes nothing for none, or for an environment that is gone", () => {
    const dev = env([["baseUrl", BASE]]);
    expect(applyToolSetup([dev], needs, { target: { kind: "none" }, values: { apiToken: "x" } })).toEqual({ environments: [dev], environmentId: null });
    expect(applyToolSetup([dev], needs, { target: { kind: "existing", envId: "gone" }, values: {} })).toEqual({ environments: [dev], environmentId: null });
  });

  it("defaults to the selected environment, skips setup when none is selected, and offers a new one when there are none", () => {
    const { scanned } = fileItem();
    const item = scanned.items.find((i) => i.kind === "tool")!;
    const a = env([], "A");
    const b = env([], "B");
    expect(defaultToolSetup(item, [a, b], b.id).target).toEqual({ kind: "existing", envId: b.id });
    expect(defaultToolSetup(item, [a, b], null).target).toEqual({ kind: "none" });
    expect(defaultToolSetup(item, [], null).target).toEqual({ kind: "new", name: "Weather" });
    expect(setupEnvironment({ target: { kind: "existing", envId: a.id }, values: {} }, [a, b])).toBe(a);
    expect(defaultToolSetup({ ...item, needs: undefined }, [a], a.id).target).toEqual({ kind: "none" });
  });

  it("adds the tool pointed at the new environment, with the sample as a lookup of the imported tool", () => {
    const { scanned } = fileItem();
    const choices = scanned.items.map(defaultChoice).map((c) => (c.item.kind === "tool" ? { ...c, setup: { target: { kind: "new", name: "Weather env" }, values: { baseUrl: "https://a.test", apiToken: "typed-token-2" } } as ToolSetup } : c));
    const out = computeImport(empty, choices);
    expect(out.workspace.environments.map((e) => e.name)).toEqual(["Weather env"]);
    const imported = out.workspace.tools[0];
    expect(imported.settings.environment).toEqual({ kind: "locked", environmentId: out.workspace.environments[0].id });
    expect(out.samples).toHaveLength(1);
    expect(out.samples[0]).toMatchObject({ toolId: imported.id, sample: true });
    expect(out.workspace.environments[0].vars.find((v) => v.key === "apiToken")?.secret).toBe(true);
  });

  it("keeps the sample under the new id when a clashing tool is kept alongside, and under the old id when replaced", () => {
    const { scanned, tool } = fileItem();
    const existing = { ...tool, name: "Weather", id: "mine" };
    const keep = computeImport({ ...empty, tools: [existing] }, scanned.items.map(defaultChoice).map((c) => (c.item.kind === "tool" ? { ...c, resolution: "keep-both" as const } : c)));
    expect(keep.workspace.tools.map((t) => t.name)).toEqual(["Weather", "Weather (2)"]);
    expect(keep.samples[0].toolId).toBe(keep.workspace.tools[1].id);
    const replace = computeImport({ ...empty, tools: [existing] }, scanned.items.map(defaultChoice).map((c) => (c.item.kind === "tool" ? { ...c, resolution: "replace" as const } : c)));
    expect(replace.samples[0].toolId).toBe("mine");
  });

  it("keeps no sample for a tool that keeps no lookups, and imports no sample when none was included", () => {
    const { scanned } = fileItem();
    const quiet = computeImport(empty, scanned.items.map(defaultChoice).map((c) => (c.item.tool ? { ...c, item: { ...c.item, tool: { ...c.item.tool, settings: { ...c.item.tool.settings, keepHistory: false } } } } : c)));
    expect(quiet.samples).toEqual([]);
    expect(computeImport(empty, fileItem(false).scanned.items.map(defaultChoice)).samples).toEqual([]);
  });

  it("leaves the tool's environment alone when there are no needs", () => {
    const c = newCollection("API");
    c.items = [requestNode({ ...newRequest(), id: "r", url: "https://x.test/a" })];
    const t = { ...newTool("Plain"), calls: [newCall("r", "A")] };
    const out = computeImport(empty, scanText("p.json", toToolsFile([t], [c])).items.map(defaultChoice));
    expect(out.workspace.environments).toEqual([]);
    expect(out.workspace.tools[0].settings.environment).toEqual({ kind: "follow" });
  });

  it("round-trips the saved layout, B6 inputs and derived values through export and the Import path, with no secret value on the way", () => {
    const { collections, tool, call } = setup();
    const full: Tool = {
      ...tool,
      inputs: [
        { name: "city", label: "City", kind: "text" },
        { name: "days", label: "Days", kind: "number", min: 1, max: 30, step: 1, default: "7" },
        { name: "range", label: "Range", kind: "date-range", default: "2026-01-01/2026-01-31" },
        { name: "live", label: "Live", kind: "toggle", default: "true", onText: "on", offText: "off" },
      ],
      derived: [{ name: "since", expr: "daysAgo(days)" }],
      layout: { sections: [{ id: "now", title: "Now" }, { id: "later", title: "Later" }], tabs: true },
      blocks: [
        { id: "b1", type: "note", title: "Now", fields: [], row: 0, span: 8, sectionId: "now" },
        { id: "b2", type: "note", title: "Side", fields: [], row: 0, span: 4, sectionId: "now" },
        { id: "b3", type: "note", title: "Later", fields: [], row: 1, span: 12, sectionId: "later" },
      ],
    };
    const environments = [env([["baseUrl", BASE], ["apiToken", SECRET, true]])];
    const lookups = { [full.id]: [record(full.id, "2026-12-14T10:00:00.000Z", [good(call.id, JSON.stringify({ t: 4, echo: SECRET }))])] };
    const { samples } = buildSamples([full], lookups, [SECRET]);
    const text = toToolsFile([full], collections, { environments, samples });
    expect(JSON.parse(text).version).toBe(6);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(BASE);

    const scanned = scanText("w.tool.json", text);
    const typed = "typed-dummy-token-1";
    const choices = scanned.items.map(defaultChoice).map((c) =>
      c.item.kind === "tool" ? { ...c, setup: { target: { kind: "new", name: "Imported env" }, values: { apiToken: typed } } as ToolSetup } : c,
    );
    const out = computeImport({ collections: [], environments: [], suites: [], flows: [], tools: [] }, choices);
    const back = out.workspace.tools[0];
    expect(back.inputs).toEqual(full.inputs);
    expect(back.derived).toEqual(full.derived);
    expect(back.layout).toEqual(full.layout);
    expect(back.blocks.map((b) => [b.id, b.row, b.span, b.sectionId])).toEqual(full.blocks.map((b) => [b.id, b.row, b.span, b.sectionId]));
    expect(out.workspace.collections).toHaveLength(1);
    expect(out.samples).toHaveLength(1);
    const result = JSON.stringify({ workspace: out.workspace, samples: out.samples });
    expect(result).not.toContain(SECRET);
    expect(result).not.toContain(BASE);
    expect(out.workspace.environments[0].vars.map((v) => [v.key, v.value, v.secret])).toEqual([["apiToken", typed, true]]);
  });
});
