import { describe, expect, it } from "vitest";
import { requestNode, updateRequest, type Collection } from "../collections";
import { newRequest } from "../defaults";
import type { FlowNode } from "../flows/types";
import { newFlow, newNode } from "../flows/flows";
import { validateFlow } from "../flows/validate";
import type { RequestDef } from "../types";
import { applyOverrides, cleanCaseRequest, duplicateCase, editCase, editSuite, linkCaseTo, linkRequest, overriddenParts, REQUEST_MISSING, requestFinder, resetParts, resolveCase, resolveSuite, restoreParts } from "./caseRequest";
import { differingParts, REQUEST_PARTS } from "./requestSame";
import { runSuite } from "./runner";
import { inlineScriptRunner } from "./scriptTestHelper";
import { newSuite, newTestCase } from "./suites";
import type { RequestOverrides, SavedCase } from "./types";

const req = (id: string, over: Partial<RequestDef> = {}): RequestDef => ({ ...newRequest(), id, name: id, method: "POST", url: `https://a.test/${id}`, bodyMode: "text", body: id, ...over });
const cols = (...requests: RequestDef[]): Collection[] => [{ id: "c", name: "API", items: requests.map((r) => requestNode(r)) }];
const linked = (requestId: string, overrides: RequestOverrides = {}, extra: Partial<SavedCase> = {}): SavedCase => {
  const { request: _r, sourceRequestId: _s, ...rest } = newTestCase();
  void _r;
  void _s;
  return { ...rest, id: "k", name: "K", assertions: [], request: { kind: "linked", requestId, overrides }, ...extra };
};

describe("a linked case", () => {
  it("follows its saved request, and keeps the parts it changed", () => {
    const c = linked("r", { url: "https://mine" });
    const later = updateRequest(cols(req("r")), req("r", { url: "https://b.test", body: "v2" }));
    const { request } = resolveCase(c, requestFinder(later));
    expect([request.url, request.body]).toEqual(["https://mine", "v2"]);
  });

  it("does not take a body field from the saved request that its own body lacks, also after a restart", () => {
    const source = req("r", { bodyMode: "graphql", body: "query { a }", graphqlVariables: '{"id":1}' });
    const copy = { ...source, id: "k", graphqlVariables: undefined };
    const stored = JSON.parse(JSON.stringify(linkRequest(copy, "r", requestFinder(cols(source)))));
    expect(stored.kind).toBe("linked");
    expect(differingParts(applyOverrides(source, stored.overrides, "k"), copy)).toEqual([]);
  });

  it("is refused as a whole when one part of it cannot be used", () => {
    expect(cleanCaseRequest({ kind: "linked", requestId: "r", overrides: { url: "https://mine" } })).not.toBeNull();
    expect(cleanCaseRequest({ kind: "linked", requestId: "r", overrides: { url: 5 } })).toBeNull();
  });
});

describe("an edit of a case", () => {
  const find = requestFinder(cols(req("r", { headers: [{ id: "h", key: "A", value: "1", enabled: true }] })));
  const edit = (saved: SavedCase, change: Partial<RequestDef>) => {
    const whole = resolveCase(saved, find);
    return editCase(saved, { ...whole, request: { ...whole.request, ...change } }, find);
  };

  it("stores the edited part only, and follows the request again once the part is as saved", () => {
    const changed = edit(linked("r"), { url: "https://mine" });
    expect(changed.request).toEqual({ kind: "linked", requestId: "r", overrides: { url: "https://mine" } });
    expect(edit(changed, { url: "https://a.test/r" }).request).toEqual({ kind: "linked", requestId: "r", overrides: {} });
  });

  it("follows the request again after an edit that is taken back, also with the blank row or the empty field that the editor leaves", () => {
    const row = { id: "h", key: "A", value: "1", enabled: true };
    const blank = { id: "b", key: "", value: "", enabled: true };
    const same = { kind: "linked", requestId: "r", overrides: {} };
    expect(edit(edit(linked("r"), { headers: [{ ...row, value: "2" }, blank] }), { headers: [row, blank] }).request).toEqual(same);
    expect(edit(edit(linked("r"), { graphqlVariables: "{}" }), { graphqlVariables: "" }).request).toEqual(same);
    expect(edit(edit(linked("r"), { graphqlErrorsFail: false }), { graphqlErrorsFail: undefined }).request).toEqual(same);
  });

  it("can remove a blank row between others", () => {
    const [a, b] = ["1", "2"].map((value) => ({ id: value, key: "A", value, enabled: true }));
    const blank = { id: "b", key: "", value: "", enabled: true };
    const headers = (c: SavedCase) => resolveCase(c, find).request.headers;
    const saved = edit(linked("r"), { headers: [a, blank, b] });
    expect(headers(saved)).toEqual([a, blank, b]);
    expect(headers(edit(saved, { headers: [a, b] }))).toEqual([a, b]);
  });

  it("leaves the parts alone that were not edited, also one that is now as saved", () => {
    const saved = linked("r", { body: { bodyMode: "text", body: "r", formBody: newRequest().formBody } });
    expect(edit(saved, { method: "PUT" }).request).toMatchObject({ overrides: { body: { body: "r" }, method: "PUT" } });
  });

  it("keeps the link object when only the name changes", () => {
    const saved = linked("r");
    const next = editCase(saved, { ...resolveCase(saved, find), name: "New name" }, find);
    expect(next.name).toBe("New name");
    expect(next.request).toBe(saved.request);
  });

  it("links a case that is new in the suite", () => {
    const suite = { ...newSuite("S"), cases: [linked("r")] };
    const whole = resolveSuite(suite, find);
    const next = editSuite(suite, { ...whole, cases: [...whole.cases, newTestCase(req("r"))] }, find);
    expect(next.cases.map((c) => c.request.kind)).toEqual(["linked", "linked"]);
  });
});

describe("a case whose saved request is missing", () => {
  const find = requestFinder(cols(req("wipe", { method: "DELETE" })));
  const suite = { ...newSuite("S"), id: "s", cases: [linked("gone", {}, { id: "k1", name: "Pick the test tenant", runs: "before", retry: { times: 3, delayMs: 0 } }), linked("wipe", {}, { id: "k2" })] };

  it("keeps its place, fails before sending and is not tried again", async () => {
    const sent: string[] = [];
    const failed: [string, string[]][] = [];
    await runSuite(resolveSuite(suite, find), {
      rows: null, envVars: {}, scripts: inlineScriptRunner, signal: new AbortController().signal,
      send: async (request) => (sent.push(request.method), { ok: true, request, sentAt: "", response: { status: 200, statusText: "", headers: [], body: "", sizeBytes: 0, durationMs: 0 } }),
      onResult: (r) => void (r.passed || failed.push([r.caseName, r.notes])),
    });
    expect(sent).toEqual([]);
    expect(failed[0]).toEqual(["Pick the test tenant", [REQUEST_MISSING]]);
    expect(failed.filter(([name]) => name === "Pick the test tenant")).toHaveLength(1);
  });

  it("is a problem of the flow that runs it", () => {
    const flow = newFlow("F");
    const node = { ...newNode("run-case"), suiteId: "s", caseId: "k1" } as FlowNode;
    const problems = validateFlow({ ...flow, nodes: [...flow.nodes, node] }, [resolveSuite(suite, find)], find);
    expect(problems.filter((p) => p.nodeId === node.id && p.level === "error")).toHaveLength(1);
  });

  it("stays linked through an edit of its name and in a copy, so it never sends an empty request", () => {
    const whole = resolveCase(suite.cases[0], find);
    expect(editCase(suite.cases[0], { ...whole, name: "New" }, find).request).toEqual(suite.cases[0].request);
    const changed = linked("gone", { url: "https://api.test/mine" }, { id: "k1" });
    const copy = duplicateCase(changed);
    expect(copy.request).toEqual(changed.request);
    expect(copy.id).not.toBe("k1");
  });

  it("can follow another request, with the parts it holds itself", () => {
    const c = linked("gone", { url: "https://api.test/mine" }, { id: "k1" });
    expect(resolveCase(linkCaseTo(c, "wipe"), find)).toMatchObject({ request: { method: "DELETE", url: "https://api.test/mine" }, sourceRequestId: "wipe" });
    expect(resolveCase(linkCaseTo(c, "wipe"), find).blocked).toBeUndefined();
  });
});

describe("giving a change back", () => {
  const headers = [{ id: "h", key: "X", value: "1", enabled: true }];
  const c = linked("r", { method: "PUT", url: "https://api.test/mine", headers }, { id: "k" });

  it("resets only the parts that are named, and Undo puts them back", () => {
    expect(overriddenParts(c)).toEqual(["method", "url", "headers"]);
    const { testCase, taken } = resetParts(c, ["headers", "body"], req("r"));
    expect(testCase.request).toEqual({ kind: "linked", requestId: "r", overrides: { method: "PUT", url: "https://api.test/mine" } });
    expect(taken).toMatchObject({ requestId: "r", overrides: { headers } });
    expect(restoreParts(testCase, taken!).request).toEqual(c.request);
    expect(overriddenParts(resetParts(c, REQUEST_PARTS, req("r")).testCase)).toEqual([]);
  });

  it("keeps on Undo what was changed again since", () => {
    const { testCase, taken } = resetParts(c, REQUEST_PARTS, req("r"));
    const again = { ...testCase, request: { kind: "linked" as const, requestId: "r", overrides: { method: "PATCH" as const } } };
    expect(restoreParts(again, taken!).request).toEqual({ kind: "linked", requestId: "r", overrides: { method: "PATCH", url: "https://api.test/mine", headers } });
  });

  it("keeps on Undo what was changed again after the saved request was deleted", () => {
    const { testCase, taken } = resetParts(c, ["url", "headers"], req("r"));
    const own = { ...testCase, request: { kind: "own" as const, request: { ...req("r"), id: "k", url: "https://api.test/newer" } } };
    expect(restoreParts(own, taken!).request).toMatchObject({ kind: "own", request: { url: "https://api.test/newer", headers } });
  });

  it("still works on Undo when the saved request was deleted since, but not when the case follows another one", () => {
    const { testCase, taken } = resetParts(c, ["url"], req("r"));
    const own = { ...testCase, request: { kind: "own" as const, request: req("r") } };
    expect(restoreParts(own, taken!).request).toMatchObject({ kind: "own", request: { id: "r", url: "https://api.test/mine" } });
    const other = linkCaseTo(testCase, "other");
    expect(restoreParts(other, taken!)).toBe(other);
  });
});
