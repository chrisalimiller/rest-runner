import { describe, expect, it } from "vitest";
import { isFailure, runBatch, type BatchItemResult, type SendFn } from "./batch";
import { newRequest } from "./defaults";
import { failingGraphqlErrors, findGraphqlErrors, graphqlOperationLabel, summarizeGraphqlErrors } from "./graphqlErrors";
import { prepareRequest } from "./request";
import { entryNotes } from "./run";
import { toCsvReport, toHtmlReport } from "./report";
import { anyGraphql } from "./reportCsv";
import type { RequestDef, SendOutcome } from "./types";
import { DEFAULT_BATCH_OPTIONS } from "./batch";

const errorBody = JSON.stringify({ data: null, errors: [{ message: "Not found", path: ["user", 0, "name"], extensions: { code: "NOT_FOUND" } }, { message: "Second" }, { message: "Third" }] });

function gql(p: Partial<RequestDef> = {}): RequestDef {
  return { ...newRequest(), method: "POST", url: "https://api.test/graphql", bodyMode: "graphql", body: "query Q { user { name } }", ...p };
}

function outcome(def: RequestDef, body: string, status = 200): SendOutcome {
  return {
    ok: true,
    request: prepareRequest(def),
    sentAt: "2026-11-30T00:00:00Z",
    response: { status, statusText: "OK", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 5 },
  };
}

describe("findGraphqlErrors", () => {
  it("reads messages, paths and codes", () => {
    const f = findGraphqlErrors(errorBody)!;
    expect(f.errors[0]).toEqual({ message: "Not found", path: "user.0.name", code: "NOT_FOUND" });
    expect(f.errors).toHaveLength(3);
    expect(f.partialData).toBe(false);
    expect(summarizeGraphqlErrors(f)).toBe("Not found (at user.0.name) [NOT_FOUND]; Second; and 1 more");
  });

  it("flags partial data", () => {
    expect(findGraphqlErrors('{"data":{"a":1},"errors":[{"message":"x"}]}')!.partialData).toBe(true);
  });

  it("ignores empty errors, missing errors, arrays and non-JSON", () => {
    expect(findGraphqlErrors('{"data":{},"errors":[]}')).toBeNull();
    expect(findGraphqlErrors('{"data":{}}')).toBeNull();
    expect(findGraphqlErrors('[{"errors":[{"message":"x"}]}]')).toBeNull();
    expect(findGraphqlErrors('not json "errors"')).toBeNull();
  });

  it("only applies to GraphQL requests", () => {
    const rest = outcome({ ...newRequest(), url: "https://api.test/x" }, errorBody);
    if (!rest.ok) throw new Error();
    expect(failingGraphqlErrors(rest.request, rest.response)).toBeNull();
    const g = outcome(gql(), errorBody);
    if (!g.ok) throw new Error();
    expect(failingGraphqlErrors(g.request, g.response)).not.toBeNull();
    const off = outcome(gql({ graphqlErrorsFail: false }), errorBody);
    if (!off.ok) throw new Error();
    expect(failingGraphqlErrors(off.request, off.response)).toBeNull();
  });
});

describe("graphqlOperationLabel", () => {
  it("names the operation type and name", () => {
    expect(graphqlOperationLabel(prepareRequest(gql()))).toBe("query Q");
    expect(graphqlOperationLabel(prepareRequest(gql({ body: "mutation { go }" })))).toBe("mutation");
    expect(graphqlOperationLabel(prepareRequest(gql({ body: "{ a }" })))).toBe("query");
    expect(graphqlOperationLabel(prepareRequest(gql({ body: "query A { a } mutation B { b }", graphqlOperationName: "B" })))).toBe("mutation B");
    expect(graphqlOperationLabel(prepareRequest({ ...newRequest(), url: "x" }))).toBeNull();
  });
});

describe("batch rules", () => {
  it("fails a 200 with errors, unless the request accepts them", () => {
    expect(isFailure(outcome(gql(), errorBody), true)).toBe(true);
    expect(isFailure(outcome(gql(), errorBody), false)).toBe(true);
    expect(isFailure(outcome(gql({ graphqlErrorsFail: false }), errorBody), true)).toBe(false);
    expect(isFailure(outcome(gql(), '{"data":{"a":1}}'), true)).toBe(false);
    expect(isFailure(outcome({ ...newRequest(), url: "x" }, errorBody), true)).toBe(false);
  });

  it("marks the row failed and writes a note in a run", async () => {
    const send: SendFn = async (req) => ({ ...outcome(gql(), errorBody), request: req });
    const results: BatchItemResult[] = [];
    await runBatch(gql(), [{}, {}], DEFAULT_BATCH_OPTIONS, send, (r) => results.push(r), new AbortController().signal);
    expect(results.every((r) => r.failed)).toBe(true);
    expect(entryNotes(results[0], DEFAULT_BATCH_OPTIONS)[0]).toContain("GraphQL errors counted as a failure: Not found (at user.0.name) [NOT_FOUND]");
    const accepted = outcome(gql({ graphqlErrorsFail: false }), '{"data":{"a":1},"errors":[{"message":"warn"}]}');
    const notes = entryNotes({ index: 0, vars: {}, outcome: accepted, failed: false }, DEFAULT_BATCH_OPTIONS);
    expect(notes[0]).toContain("not counted as a failure");
    expect(notes[0]).toContain("Partial data was returned too");
  });
});

describe("reports", () => {
  function run(o: SendOutcome, failed: boolean) {
    return {
      id: "r",
      requestName: "Q",
      method: "POST",
      urlTemplate: "u",
      csvName: "c.csv",
      totalRows: 1,
      startedAt: "2026-11-30T00:00:00Z",
      finishedAt: "2026-11-30T00:00:01Z",
      end: "completed" as const,
      options: DEFAULT_BATCH_OPTIONS,
      completed: 1,
      passed: failed ? 0 : 1,
      failed: failed ? 1 : 0,
      request: gql(),
      columns: [],
      log: [],
      entries: [{ index: 0, vars: {}, outcome: o, failed, notes: [] }],
    };
  }

  it("adds a graphql_errors column only when the run has a GraphQL call", () => {
    const withGql = toCsvReport(run(outcome(gql(), errorBody), true));
    expect(withGql.split("\r\n")[0]).toContain("final_url,graphql_errors,notes");
    expect(withGql).toContain("Not found (at user.0.name) [NOT_FOUND]");
    const rest = outcome({ ...newRequest(), url: "x" }, errorBody);
    expect(anyGraphql([rest])).toBe(false);
    expect(toCsvReport(run(rest, false))).not.toContain("graphql_errors");
  });

  it("masks a secret in the CSV column and the HTML strip", () => {
    const secretBody = JSON.stringify({ errors: [{ message: "bad token hunter2hunter2" }] });
    const csv = toCsvReport(run(outcome(gql(), secretBody), true), { secrets: ["hunter2hunter2"] });
    expect(csv).not.toContain("hunter2hunter2");
    const html = toHtmlReport(run(outcome(gql(), secretBody), true), { secrets: ["hunter2hunter2"] } as never);
    expect(html).not.toContain("hunter2hunter2");
    expect(html).toContain("gql-errors");
  });
});
