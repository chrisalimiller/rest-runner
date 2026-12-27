import { describe, expect, it } from "vitest";
import { newRequest } from "../defaults";
import { newEdge, newFlow, newNode } from "./flows";
import type { FlowItems } from "./items";
import type { Flow, RunRequestNode } from "./types";
import {
  addKeep,
  addPickedKeep,
  addTake,
  checkKeepPath,
  checkValueName,
  cleanKeeps,
  cleanTakes,
  describeKeep,
  describeKept,
  describeTaken,
  displayKeepPath,
  evaluateKeeps,
  flowAvailableVars,
  flowUsesValues,
  MAX_FLOW_KEEPS,
  MAX_FLOW_KEEP_PATH,
  MAX_FLOW_TAKES,
  MAX_FLOW_VALUE_NAME,
  removeKeep,
  removeTake,
  renameKeep,
  renameTake,
  takeNameSuggestions,
  takeValueSuggestions,
  updateKeep,
  updateTake,
} from "./values";
import { maskSecrets } from "../secrets";
import { shortNote } from "./values";

const runReq = (extra: Partial<RunRequestNode> = {}): RunRequestNode => ({
  ...(newNode("run-request") as RunRequestNode),
  requestId: "r1",
  ...extra,
});

describe("keep and take descriptions", () => {
  it("formats paths and descriptions in plain words", () => {
    expect(displayKeepPath("$.json.city")).toBe("json.city");
    expect(displayKeepPath("json.city")).toBe("json.city");
    expect(displayKeepPath("$[0].id")).toBe("[0].id");
    expect(describeKeep({ path: "$.json.city", name: "name" })).toBe("Keep json.city as {{name}}");
    expect(describeKeep({ path: "$.json.city", name: "" })).toBe("Keep json.city");
    expect(describeKeep({ path: "", name: "city" })).toBe("Keep as {{city}}");
    expect(describeKeep({ path: "", name: "" })).toBe("Keep a value");
    expect(describeKept("$.json.city", "name", "London")).toBe("Kept json.city as {{name}}: London");
    expect(describeKept("$.json.city", "name", "")).toBe("Kept json.city as {{name}}: (empty)");
    expect(describeTaken("name", "London")).toBe("Set {{name}} for this step: London");
    expect(describeTaken("name", "")).toBe("Set {{name}} for this step: (empty)");
  });
});

describe("cleaning and limits", () => {
  it("drops malformed entries, caps at 20, and trims lengths", () => {
    const manyKeeps = Array.from({ length: 25 }, (_, i) => ({
      id: `k${i}`,
      name: `n${i}`.repeat(50),
      path: `$.${"a".repeat(600)}`,
    }));
    const cleanedKeeps = cleanKeeps([null, { id: "", name: "a", path: "$.a" }, { id: "k0", name: "dup", path: "$.x" }, ...manyKeeps]);
    expect(cleanedKeeps).toHaveLength(MAX_FLOW_KEEPS);
    expect(cleanedKeeps[0].id).toBe("k0");
    expect(cleanedKeeps[0].name).toBe("dup");
    expect(cleanedKeeps[1].name.length).toBe(MAX_FLOW_VALUE_NAME);
    expect(cleanedKeeps[1].path.length).toBe(MAX_FLOW_KEEP_PATH);

    const manyTakes = Array.from({ length: 25 }, (_, i) => ({
      name: `t${i}`.repeat(50),
      value: `v${i}`,
    }));
    const cleanedTakes = cleanTakes([null, { name: 5, value: "x" }, ...manyTakes]);
    expect(cleanedTakes).toHaveLength(MAX_FLOW_TAKES);
    expect(cleanedTakes[0].name.length).toBe(MAX_FLOW_VALUE_NAME);
  });

  it("validates paths and names", () => {
    expect(checkKeepPath("$.json.city")).toBeNull();
    expect(checkKeepPath("json.city")).toBeNull();
    expect(checkKeepPath("")).toMatch(/Enter a path/);
    expect(checkKeepPath("$")).toMatch(/Enter a path/);
    expect(checkKeepPath("$.")).toMatch(/Enter a path/);
    expect(checkKeepPath("@status")).toMatch(/response body can be kept/);
    expect(checkKeepPath("$.a[*]")).toMatch(/Wildcards/);
    expect(checkKeepPath("$.a[0")).toMatch(/Missing \]/);
    expect(checkValueName("city")).toBeNull();
    expect(checkValueName("   ")).toMatch(/Enter a variable name/);
    expect(checkValueName("x".repeat(MAX_FLOW_VALUE_NAME + 1))).toMatch(/at most 80/);
  });
});

describe("pure CRUD helpers", () => {
  it("adds, renames, updates, picks and removes keeps without mutating", () => {
    let n = runReq();
    n = addKeep(n, { path: "$.json.city", name: "city" });
    expect(n.keeps).toHaveLength(1);
    const id = n.keeps![0].id;
    n = renameKeep(n, id, "town");
    expect(n.keeps![0].name).toBe("town");
    n = updateKeep(n, id, { path: "$.data.town" });
    expect(n.keeps![0].path).toBe("$.data.town");
    // Picking reuses a blank draft row and makes names unique
    n = addKeep(n);
    expect(n.keeps).toHaveLength(2);
    n = addPickedKeep(n, "$.data.other", "town");
    expect(n.keeps).toHaveLength(2);
    expect(n.keeps![1]).toMatchObject({ path: "$.data.other", name: "town2" });
    n = removeKeep(n, id);
    n = removeKeep(n, n.keeps![0].id);
    expect("keeps" in n).toBe(false);
  });

  it("enforces the limit of 20 keeps and 20 takes", () => {
    let n = runReq();
    for (let i = 0; i < 25; i++) {
      n = addKeep(n, { path: `$.k${i}`, name: `k${i}` });
      n = addTake(n, { name: `t${i}`, value: `${i}` });
    }
    expect(n.keeps).toHaveLength(MAX_FLOW_KEEPS);
    expect(n.takes).toHaveLength(MAX_FLOW_TAKES);
    n = renameTake(n, 0, "first");
    n = updateTake(n, 0, { value: "hello" });
    expect(n.takes![0]).toEqual({ name: "first", value: "hello" });
    for (let i = 0; i < MAX_FLOW_TAKES; i++) n = removeTake(n, 0);
    expect("takes" in n).toBe(false);
  });
});

describe("evaluateKeeps", () => {
  const response = (body: string, extra: Partial<Parameters<typeof evaluateKeeps>[1]> = {}) => ({
    status: 200,
    statusText: "OK",
    headers: [] as [string, string][],
    body,
    sizeBytes: body.length,
    durationMs: 1,
    ...extra,
  });

  it("reads strings, numbers and booleans without truncating long strings", () => {
    const big = "x".repeat(3000);
    const out = evaluateKeeps(
      [
        { id: "1", path: "$.big", name: "big" },
        { id: "2", path: "$.n", name: "count" },
        { id: "3", path: "$.ok", name: "ok" },
      ],
      response(JSON.stringify({ big, n: 42, ok: true })),
    );
    expect(out).toEqual({
      ok: true,
      kept: [
        { id: "1", path: "$.big", name: "big", value: big },
        { id: "2", path: "$.n", name: "count", value: "42" },
        { id: "3", path: "$.ok", name: "ok", value: "true" },
      ],
    });
  });

  it("fails on missing, null, array, object, binary or non-JSON answers", () => {
    expect(evaluateKeeps([{ id: "1", path: "$.city", name: "city" }], response('{"other":1}'))).toEqual({
      ok: false,
      reason: "city is not in the answer",
    });
    expect(evaluateKeeps([{ id: "1", path: "$.json.city", name: "city" }], response('{"json":{}}'))).toEqual({
      ok: false,
      reason: "city is not in the answer (json.city)",
    });
    expect(evaluateKeeps([{ id: "1", path: "$.city", name: "city" }], response('{"city":null}'))).toEqual({
      ok: false,
      reason: "city is null in the answer",
    });
    expect(evaluateKeeps([{ id: "1", path: "$.items", name: "items" }], response('{"items":[1,2]}'))).toEqual({
      ok: false,
      reason: "items is a list, not a single value",
    });
    expect(evaluateKeeps([{ id: "1", path: "$.user", name: "user" }], response('{"user":{"a":1}}'))).toEqual({
      ok: false,
      reason: "user is an object, not a single value",
    });
    expect(evaluateKeeps([{ id: "1", path: "$.city", name: "city" }], response("not json"))).toEqual({
      ok: false,
      reason: "city cannot be kept: the answer is not JSON",
    });
    expect(evaluateKeeps([{ id: "1", path: "$.city", name: "city" }], response("", { bodyBase64: "AA==" as never }))).toEqual({
      ok: false,
      reason: "city cannot be kept: the answer is not text",
    });
  });
});

describe("suggestions and flowUsesValues", () => {
  it("suggests placeholders for take names and flow/env/loop vars for take values", () => {
    const req1 = { ...newRequest(), id: "r1", url: "https://{{host}}/post" };
    const req2 = { ...newRequest(), id: "r2", url: "https://{{host}}/get?name={{name}}&lang={{lang}}" };
    const step1 = runReq({ requestId: "r1", keeps: [{ id: "k1", path: "$.json.city", name: "city" }] });
    const step2 = runReq({ requestId: "r2" });
    const setVar = { ...newNode("set-var"), name: "token", value: "abc" } as const;
    const base = newFlow("Demo");
    const flow: Flow = {
      ...base,
      nodes: [...base.nodes, step1, setVar, step2],
      edges: [newEdge(base.nodes[0].id, "next", step1.id), newEdge(step1.id, "passed", setVar.id), newEdge(setVar.id, "next", step2.id)],
    };
    const items: FlowItems = {
      suites: [],
      requests: [],
      findRequest: (id) => (id === "r1" ? req1 : id === "r2" ? req2 : null),
    };
    expect(flowUsesValues(flow)).toBe(true);
    expect(takeNameSuggestions(step2, items)).toEqual(["host", "name", "lang"]);
    expect(flowAvailableVars(flow, step2.id, items, { host: "api.test" }).names).toEqual(["city", "token", "host"]);
    expect(takeValueSuggestions(flow, step2.id, items, { host: "api.test" })).toEqual(["{{city}}", "{{token}}", "{{host}}"]);
  });
});

describe("shortNote", () => {
  it("cuts a long kept or set note, leaves other notes, and does not split a character pair", () => {
    const long = describeKept("$.v", "v", "x".repeat(3_000_000));
    expect(shortNote(long).length).toBeLessThan(650);
    expect(shortNote(long)).toContain("more characters)");
    expect(shortNote(describeTaken("v", "y".repeat(3000))).length).toBeLessThan(650);
    expect(shortNote("Set v to " + "z".repeat(3000))).toHaveLength(3009);
    expect(shortNote(describeKept("$.v", "v", "London"))).toBe("Kept v as {{v}}: London");
    expect(shortNote(describeTaken("v", "\u{1F600}".repeat(600)))).not.toMatch(/[\ud800-\udbff]…/);
  });
  it("hides a whole secret when the note is masked first", () => {
    const secret = "s3cret-".repeat(200);
    const note = describeKept("$.v", "v", "a".repeat(560) + secret);
    expect(shortNote(maskSecrets(note, [secret]))).not.toContain("s3cret");
  });
});

describe("names that could not be read back", () => {
  it.each(["__proto__", "{x}", "a}}b", "a{b"])("refuses %s", (name) => {
    expect(checkValueName(name)).not.toBeNull();
  });
  it.each(["constructor", "toString", "my city"])("takes %s and offers it as filled", (name) => {
    expect(checkValueName(name)).toBeNull();
    const flow = newFlow("n");
    const node = runReq({ id: "s", keeps: [{ id: "k", name, path: "$.a" }] });
    const next = runReq({ id: "t" });
    const found = flowAvailableVars({ ...flow, nodes: [...flow.nodes, node, next] }, "t", { suites: [], requests: [], findRequest: () => null }, {});
    expect(Object.prototype.hasOwnProperty.call(found.vars, name)).toBe(true);
  });
});

describe("large numbers", () => {
  const read = (body: string) => evaluateKeeps([{ id: "k", name: "id", path: "$.id" }], { status: 200, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: 1 });
  it("fails rather than keeping a rounded id", () => {
    expect(read('{"id":12345678901234567890}')).toEqual({ ok: false, reason: "id has more digits than the app can keep" });
    expect(read('{"id":9007199254740991}')).toMatchObject({ ok: true, kept: [{ value: "9007199254740991" }] });
    expect(read('{"id":"12345678901234567890"}')).toMatchObject({ ok: true, kept: [{ value: "12345678901234567890" }] });
  });
});
