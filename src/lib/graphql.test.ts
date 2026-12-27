import { describe, expect, it } from "vitest";
import { savedSuite } from "./testing/savedTestHelper";
import { newRequest } from "./defaults";
import { applyGraphqlTemplate, containsGraphql, graphqlToJsonRequest, graphqlWithoutComments } from "./graphql";
import { toFlowsFile, importFlowsFile } from "./flows/flowFile";
import { newFlow } from "./flows/flows";
import { sendRequest } from "./http";
import { prepareRequest, requestPlaceholders, unresolvedPlaceholders } from "./request";
import { importSuitesFile, toSuitesFile } from "./testing/suiteFile";
import { newSuite, newTestCase } from "./testing/suites";
import { toToolsFile } from "./tools/toolsFile";
import { newBlock, newCall, newTool } from "./tools/tools";
import { importWorkspace, toWorkspaceFile } from "./workspace";
import { newCollection, requestNode } from "./collections";
import { completeRequest } from "./defaults";
import type { RequestDef } from "./types";

function gql(p: Partial<RequestDef> = {}): RequestDef {
  return { ...newRequest(), method: "POST", url: "https://api.test/graphql", bodyMode: "graphql", body: "query($id: ID!) { user(id: $id) { name } }", ...p };
}

describe("prepareRequest for GraphQL", () => {
  it("never echoes malformed variables JSON", () => {
    expect(prepareRequest(gql({ graphqlVariables: "synthetic-sensitive-value" })).error).toBe("GraphQL variables are not valid JSON.");
  });
  it("sends the standard JSON body with query, variables and operationName", () => {
    const p = prepareRequest(gql({ graphqlVariables: '{"id": 7}', graphqlOperationName: "Q" }));
    expect(JSON.parse(p.body!)).toEqual({ query: "query($id: ID!) { user(id: $id) { name } }", variables: { id: 7 }, operationName: "Q" });
    expect(p.headers).toContainEqual(["Content-Type", "application/json"]);
    expect(p.graphql).toEqual({ errorsFail: true });
    expect(p.error).toBeUndefined();
  });

  it("omits variables and operationName when empty, and keeps a custom Content-Type", () => {
    const p = prepareRequest(gql({ headers: [{ id: "1", key: "content-type", value: "application/graphql-response+json", enabled: true }] }));
    expect(JSON.parse(p.body!)).toEqual({ query: "query($id: ID!) { user(id: $id) { name } }" });
    expect(p.headers.filter(([k]) => k.toLowerCase() === "content-type")).toHaveLength(1);
  });

  it("reads the errors setting from the request", () => {
    expect(prepareRequest(gql({ graphqlErrorsFail: false })).graphql).toEqual({ errorsFail: false });
    expect(prepareRequest(newRequest()).graphql).toBeUndefined();
  });

  it("fills a CSV row into variables like a JSON body: bare values as written, quoted values escaped", () => {
    const def = gql({ graphqlVariables: '// who\n{"id": {{id}}, "name": "{{name}}", "ok": {{ok}}}' });
    const p = prepareRequest(def, { id: "42", name: 'Ann "A"\nB', ok: "true" });
    expect(JSON.parse(p.body!).variables).toEqual({ id: 42, name: 'Ann "A"\nB', ok: true });
  });

  it("keeps large integers in variables exact", () => {
    const p = prepareRequest(gql({ graphqlVariables: '{"id": {{id}}}' }), { id: "12345678901234567890" });
    expect(p.body).toContain('"variables":{"id": 12345678901234567890}');
  });

  it("fails the call, not the app, when the variables are not valid JSON", async () => {
    const p = prepareRequest(gql({ graphqlVariables: '{"id": {{id}}}' }), { id: "1 2" });
    expect(p.error).toMatch(/^GraphQL variables are not valid JSON/);
    const out = await sendRequest(p);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toMatch(/GraphQL variables are not valid JSON/);
  });

  it("requires the variables to be an object", () => {
    expect(prepareRequest(gql({ graphqlVariables: "[1]" })).error).toBe("GraphQL variables must be a JSON object.");
  });

  it("sends no body for GET, which is out of scope", () => {
    expect(prepareRequest(gql({ method: "GET" })).body).toBeUndefined();
  });

  it("is untouched for other body types", () => {
    const j = prepareRequest({ ...newRequest(), method: "POST", bodyMode: "json", body: '{"a": {{x}}}' }, { x: "1" });
    expect(j.body).toBe('{"a": 1}');
    expect(j.graphql).toBeUndefined();
  });
});

describe("applyGraphqlTemplate", () => {
  it("inserts bare values as written", () => {
    expect(applyGraphqlTemplate("{ user(id: {{id}}) { name } }", { id: "5" })).toBe("{ user(id: 5) { name } }");
  });

  it("escapes values inside a string literal: quotes, backslashes, newlines", () => {
    const out = applyGraphqlTemplate('{ find(name: "{{n}}") }', { n: 'a"b\\c\nd' });
    expect(out).toBe('{ find(name: "a\\"b\\\\c\\nd") }');
  });

  it("does not let a quote break out of the string", () => {
    const out = applyGraphqlTemplate('{ find(name: "{{n}}") { id } }', { n: '") { id } } query X { evil("' });
    expect(out.startsWith('{ find(name: "\\") { id } } query X { evil(\\"")')).toBe(true);
  });

  it("escapes triple quotes in block strings and leaves newlines", () => {
    const out = applyGraphqlTemplate('{ post(body: """{{b}}""") }', { b: 'line1\nsay """hi"""' });
    expect(out).toBe('{ post(body: """line1\nsay \\"""hi\\"""""") }');
  });

  it("keeps a trailing backslash from escaping the closing quotes of a block string", () => {
    expect(applyGraphqlTemplate('{ a(b: """{{v}}""") c }', { v: "C:\\dir\\" })).toBe('{ a(b: """C:\\dir\\ """) c }');
  });

  it("skips # comments, even with a placeholder or quote in them", () => {
    const q = '# who is {{name}}\n{ user(name: "{{name}}") } # "tail {{name}}';
    expect(applyGraphqlTemplate(q, { name: "Bo" })).toBe('# who is {{name}}\n{ user(name: "Bo") } # "tail {{name}}');
  });

  it("does not treat a # inside a string as a comment", () => {
    expect(applyGraphqlTemplate('{ a(x: "#{{v}}") b(y: {{w}}) }', { v: "1", w: "2" })).toBe('{ a(x: "#1") b(y: 2) }');
  });

  it("leaves unknown placeholders and plain braces alone", () => {
    expect(applyGraphqlTemplate("{ a { b } } {{missing}}", {})).toBe("{ a { b } } {{missing}}");
  });

  it("strips comments for placeholder discovery", () => {
    expect(graphqlWithoutComments("# {{x}}\n{ a }")).toBe("\n{ a }");
  });
});

describe("placeholders", () => {
  it("lists those in query, variables and operation name, but not in comments", () => {
    const def = gql({ body: "# {{ignored}}\nquery { user(id: {{id}}) }", graphqlVariables: '// {{nope}}\n{"n": "{{name}}"}', graphqlOperationName: "{{op}}", url: "https://{{host}}/g" });
    expect(requestPlaceholders(def).sort()).toEqual(["host", "id", "name", "op"]);
    expect(unresolvedPlaceholders(def, { host: "h", id: "1" }).sort()).toEqual(["name", "op"]);
  });
});

describe("completeRequest", () => {
  it("keeps GraphQL fields and the body type", () => {
    const r = completeRequest({ ...gql({ graphqlVariables: "{}", graphqlOperationName: "Q", graphqlErrorsFail: false }) })!;
    expect(r.bodyMode).toBe("graphql");
    expect([r.graphqlVariables, r.graphqlOperationName, r.graphqlErrorsFail]).toEqual(["{}", "Q", false]);
  });

  it("adds no GraphQL fields to older requests", () => {
    const r = completeRequest(newRequest())!;
    expect("graphqlVariables" in r).toBe(false);
    expect("graphqlErrorsFail" in r).toBe(false);
  });
});

describe("file versions", () => {
  const restCollection = () => {
    const c = newCollection("C");
    c.items = [requestNode({ ...newRequest(), name: "r" })];
    return c;
  };
  const gqlCollection = () => {
    const c = newCollection("G");
    c.items = [requestNode(gql({ name: "g" }))];
    return c;
  };

  it("detects GraphQL anywhere in nested data", () => {
    expect(containsGraphql([restCollection()])).toBe(false);
    expect(containsGraphql({ a: [{ b: gqlCollection() }] })).toBe(true);
  });

  it("keeps workspace version 4 without GraphQL and uses 5 with it, and reads both back", () => {
    expect(JSON.parse(toWorkspaceFile([restCollection()], [])).version).toBe(4);
    const text = toWorkspaceFile([gqlCollection()], []);
    expect(JSON.parse(text).version).toBe(5);
    const back = importWorkspace(text, { collections: [], environments: [], suites: [], flows: [], tools: [] });
    expect(JSON.stringify(back.collections)).toContain('"graphql"');
  });

  it("round trips a file without GraphQL unchanged", () => {
    const text = toWorkspaceFile([restCollection()], []);
    const back = importWorkspace(text, { collections: [], environments: [], suites: [], flows: [], tools: [] });
    const again = toWorkspaceFile(back.collections, back.environments, { suites: back.suites, flows: back.flows, tools: back.tools });
    const strip = (t: string) => JSON.stringify({ ...JSON.parse(t), exportedAt: "" });
    expect(strip(again)).toBe(strip(text));
  });

  it("refuses a workspace file from a newer app", () => {
    const text = JSON.stringify({ app: "rest-runner", kind: "workspace", version: 9, collections: [] });
    expect(() => importWorkspace(text, { collections: [], environments: [], suites: [], flows: [], tools: [] })).toThrow("This file needs a newer REST Runner.");
  });

  it("bumps a suites file only when a case is GraphQL", () => {
    const withCase = (request: RequestDef) => savedSuite({ ...newSuite("S"), cases: [{ ...newTestCase(), request }] });
    expect(JSON.parse(toSuitesFile([withCase(newRequest())], [])).version).toBe(1);
    const text = toSuitesFile([withCase(gql())], []);
    expect(JSON.parse(text).version).toBe(2);
    expect(importSuitesFile(text, { suites: [], collections: [] }).added).toBe(1);
    expect(() => importSuitesFile(JSON.stringify({ app: "rest-runner", kind: "test-suites", version: 4, suites: [] }), { suites: [], collections: [] })).toThrow("newer REST Runner");
  });

  it("bumps a flows file only when a used request is GraphQL", () => {
    const flow = newFlow("F");
    expect(JSON.parse(toFlowsFile([flow], [], [restCollection()])).version).toBe(1);
    const g = gqlCollection();
    const reqId = (g.items[0] as { id: string }).id;
    const withStep = { ...flow, nodes: [{ id: "n", type: "run-request", requestId: reqId, x: 0, y: 0 } as never] };
    const text = toFlowsFile([withStep], [], [g]);
    expect(JSON.parse(text).version).toBe(2);
    expect(() => importFlowsFile(JSON.stringify({ app: "rest-runner", kind: "flows", version: 6, flows: [] }), { flows: [], suites: [], collections: [] })).toThrow("newer REST Runner");
  });

  it("bumps a tools file to 4 only when a used request is GraphQL", () => {
    const g = gqlCollection();
    const reqId = (g.items[0] as { id: string }).id;
    const tool = newTool("T");
    tool.calls = [newCall(reqId, "c")];
    void newBlock;
    expect(JSON.parse(toToolsFile([tool], [g])).version).toBe(4);
    expect(JSON.parse(toToolsFile([tool], [restCollection()])).version).toBe(1);
  });
});

describe("graphqlToJsonRequest", () => {
  it("builds the JSON body from the query, variables and operation name", () => {
    const def = { ...newRequest(), bodyMode: "graphql" as const, body: "query A { a }", graphqlVariables: '{\n // note\n "x": 1\n}', graphqlOperationName: "A", graphqlErrorsFail: false };
    const json = graphqlToJsonRequest(def);
    expect(json.bodyMode).toBe("json");
    expect(JSON.parse(json.body)).toEqual({ query: "query A { a }", variables: { x: 1 }, operationName: "A" });
    expect("graphqlVariables" in json || "graphqlErrorsFail" in json).toBe(false);
  });
});
