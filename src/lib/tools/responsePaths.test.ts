import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { newRequest } from "../defaults";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { RequestDef, SendOutcome } from "../types";
import { callBody, readCallField, readCallValue, resolvePlaceholders, runLookup, valueResolver, type LookupContext } from "./engine";
import { newCall, newTool } from "./tools";
import type { CallResult, PlaceholderMapping, ToolCall } from "./types";
import { emptyMessage } from "./responseValue";
import { sampleFindRequest, sampleTool } from "./sample";
import { toToolSnapshot } from "./snapshot";
import { newBlock } from "./tools";
import { callView, fieldRows, numberView, statusBadgeView, tableView } from "./view";

function fixedServer(status: number, headers: [string, string][], body: string, delay = 7): SendFn {
  return async (req) =>
    ({ ok: true, request: req, sentAt: "2026-01-01T00:00:00Z", response: { status, statusText: "", headers, body, sizeBytes: body.length, durationMs: delay } }) satisfies SendOutcome;
}

function setup(urls: Record<string, string>) {
  const defs = new Map<string, RequestDef>();
  for (const [id, url] of Object.entries(urls)) defs.set(id, { ...newRequest(), id, name: id, url });
  return (id: string) => defs.get(id) ?? null;
}

const mk = (id: string, requestId: string, mappings: Record<string, PlaceholderMapping> = {}, extra: Partial<ToolCall> = {}): ToolCall => ({ ...newCall(requestId, id.toUpperCase()), id, mappings, ...extra });

function resultOf(callId: string, status: number, headers: [string, string][], body: string, durationMs = 7): CallResult {
  return { callId, name: callId, state: "done", status, durationMs, response: { status, statusText: "", headers, body, sizeBytes: body.length, durationMs } };
}

describe("@status, @duration and @header in mappings", () => {
  it("fills a {{placeholder}} from another call's status, time and header", async () => {
    const find = setup({ r1: "https://x/first", r2: "https://x/next/{{cursor}}/{{code}}/{{ms}}" });
    const sent: string[] = [];
    const send: SendFn = (req) => {
      sent.push(req.url);
      return fixedServer(202, [["X-Next-Cursor", "abc123"]], "<ok/>")(req);
    };
    const tool = {
      ...newTool("T"),
      calls: [
        mk("a", "r1"),
        mk("b", "r2", { cursor: { call: { callId: "a", path: "@header.x-next-cursor" } }, code: { call: { callId: "a", path: "@status" } }, ms: { call: { callId: "a", path: "@duration" } } }),
      ],
    };
    const ctx: LookupContext = { findRequest: find, envVars: {}, send, scripts: inlineScriptRunner };
    const run = await runLookup(tool, {}, ctx);
    expect(run.results.map((r) => r.state)).toEqual(["done", "done"]);
    expect(sent[1]).toBe("https://x/next/abc123/202/7");
  });

  it("skips the call when the header is not there, like any mapped field with no value", () => {
    const def = { ...newRequest(), url: "https://x/{{cursor}}" };
    const a = mk("a", "r1");
    const b = mk("b", "r2", { cursor: { call: { callId: "a", path: "@header.x-missing" } } });
    const got = resolvePlaceholders(b, def, {}, new Map([["a", a]]), { a: resultOf("a", 200, [], "{}") });
    expect(got.data).toEqual({});
    expect(got.missing).toEqual([{ placeholder: "cursor", callName: "A" }]);
  });

  it("a mapping with an @ path ignores a list reference (it describes the whole response)", () => {
    const list = { id: "L", name: "Items", path: "$.items", labelPath: "", choose: { kind: "index" as const, index: 0 } };
    const a = mk("a", "r1", {}, { lists: [list] });
    const r = resultOf("a", 200, [["etag", '"v1"']], JSON.stringify({ items: [{ id: 1 }] }));
    expect(readCallField(a, r, "@header.etag", { listId: "L" })).toBe('"v1"');
    expect(readCallField(a, r, "id", { listId: "L" })).toBe(1);
  });

  it("a where rule can compare with a header of another call", () => {
    const a = mk("a", "r1");
    const tool = { ...newTool("T"), calls: [a] };
    const resolve = valueResolver(tool, {}, { a: resultOf("a", 200, [["x-id", "7"]], "x") });
    expect(resolve({ call: { callId: "a", path: "@header.x-id" } })).toBe("7");
  });
});

describe("readCallValue", () => {
  const call = mk("a", "r1");

  it("reads JSON, and says why when it cannot", () => {
    const ok = resultOf("a", 200, [], JSON.stringify({ total: 5 }));
    expect(readCallValue(call, ok, "$.total")).toEqual({ ok: true, value: 5 });
    const miss = readCallValue(call, ok, "$.count");
    expect(miss.ok ? "" : emptyMessage(miss.reason)).toBe('No field "count" in the response');
    const html = readCallValue(call, resultOf("a", 200, [["content-type", "text/html"]], "<html></html>"), "$.total");
    expect(html.ok ? "" : emptyMessage(html.reason)).toBe("Response is HTML, not JSON");
  });

  it("says a call that did not answer has no value", () => {
    const failed: CallResult = { callId: "a", name: "A", state: "network-error", error: "refused" };
    const gone = readCallValue(call, failed, "$.total");
    expect(gone.ok ? "" : emptyMessage(gone.reason)).toBe("Request failed: refused");
    const notRun = readCallValue(call, undefined, "$.total");
    expect(notRun.ok ? "" : emptyMessage(notRun.reason)).toBe("Not looked up yet");
  });

  it("reads a picked row of a pick-a-row call, and says when none is picked", () => {
    const pick = mk("a", "r1", {}, { pickRow: { listPath: "$.rows", labelPath: "$.n" } });
    const r = resultOf("a", 200, [], JSON.stringify({ rows: [{ n: "x", v: 1 }, { n: "y", v: 2 }] }));
    expect(readCallValue(pick, { ...r, picked: { index: 1 } }, "$.v")).toEqual({ ok: true, value: 2 });
    expect(readCallValue(pick, r, "$.v")).toEqual({ ok: false, reason: { kind: "no-row" } });
  });

  it("keeps callBody reading the same for JSON, reads CSV and XML as data, and is undefined for the rest", () => {
    expect(callBody(resultOf("a", 200, [], '{"a":1}'))).toEqual({ a: 1 });
    expect(callBody(resultOf("a", 200, [], "<a>1</a>"))).toEqual({ a: "1" });
    expect(callBody(resultOf("a", 200, [["content-type", "text/csv"]], "a\n1"))).toEqual([{ a: "1" }]);
    expect(callBody(resultOf("a", 200, [], "plain text"))).toBeUndefined();
    expect(callBody({ callId: "a", name: "A", state: "skipped" })).toBeUndefined();
  });
});

describe("blocks read @ paths", () => {
  const call = mk("a", "r1");
  const result = resultOf("a", 201, [["X-Total-Count", "42"]], "plain text", 130);
  const block = (type: "fields" | "number" | "status" | "table", paths: string[]) => ({ id: "b", type, callId: "a", title: "", row: 0, fields: paths.map((path) => ({ path, label: path, format: "text" as const })) });

  it("Fields, Number and Status show the status, time and header even when the body is not JSON", () => {
    expect(fieldRows(block("fields", ["@status", "@duration", "@header.x-total-count"]), call, result).map((r) => r.value)).toEqual(["201", "130", "42"]);
    expect(numberView(block("number", ["@duration"]), call, result).value).toBe("130");
    expect(statusBadgeView({ ...block("status", ["@status"]), text: "201 = green" }, call, result)).toEqual({ text: "201", colour: "green" });
  });

  it("reads any other @ path as the JSON key of that name, as a path always did (JSON-LD, XML attributes)", () => {
    const ld = resultOf("a", 200, [], JSON.stringify({ "@id": "urn:7", "@type": "Person", "@status": "key", name: "Ada" }));
    expect(fieldRows(block("fields", ["@id", "@type", "$[\"@id\"]", "@status"]), call, ld).map((r) => r.value)).toEqual(["urn:7", "Person", "urn:7", "200"]);
  });

  it("says why a Fields value is empty instead of a bare dash, and keeps the dash for a value that is empty", () => {
    const json = resultOf("a", 200, [], JSON.stringify({ name: "Ada", nick: null }));
    const rows = fieldRows(block("fields", ["$.name", "$.total", "$.nick"]), call, json);
    expect(rows.map((r) => r.value)).toEqual(["Ada", "—", "—"]);
    expect(rows[0].empty).toBeUndefined();
    expect(rows[1].empty).toEqual({ kind: "path-missing", step: "total", at: "$" });
    expect(rows[2].empty).toBeUndefined();
    expect(fieldRows(block("fields", ["$.total"]), call, result)[0].empty).toEqual({ kind: "not-json", body: "text" });
  });

  it("Number and Status say why too", () => {
    expect(numberView(block("number", ["$.total"]), call, result).empty).toEqual({ kind: "not-json", body: "text" });
    expect(statusBadgeView(block("status", ["$.state"]), call, resultOf("a", 200, [], "{}")).empty).toEqual({ kind: "path-missing", step: "state", at: "$" });
  });

  it("a Table with no JSON to read rows from says why", () => {
    const t = tableView(block("table", ["$.id"]), call, result);
    expect(t.rows).toEqual([]);
    expect(t.empty).toEqual({ kind: "not-json", body: "text" });
    const noList = tableView(block("table", ["$.id"]), call, resultOf("a", 200, [], '{"a":1}'));
    expect(noList.empty).toEqual({ kind: "no-list" });
    const filled = tableView(block("table", ["$.id"]), call, resultOf("a", 200, [], '[{"id":1}]'));
    expect(filled.empty).toBeUndefined();
    expect(filled.rows).toEqual([["1"]]);
  });
});

describe("a GraphQL 200 with errors and data", () => {
  const call = mk("a", "r1");
  const body = JSON.stringify({ data: { user: { name: "Ada" } }, errors: [{ message: "Field x is not allowed" }] });
  const partial: CallResult = { ...resultOf("a", 200, [], body), graphqlErrors: ["Field x is not allowed"] };
  const failed: CallResult = { ...resultOf("a", 200, [], JSON.stringify({ data: null, errors: [{ message: "boom" }] })), graphqlErrors: ["boom"] };

  it("is still an error for the header, and says the data is there", () => {
    expect(callView({ result: partial, sending: false, lookingUp: false })).toEqual({ kind: "http-error", status: 200, ms: 7, graphqlErrors: ["Field x is not allowed"], partialData: true });
    expect(callView({ result: failed, sending: false, lookingUp: false })).toEqual({ kind: "http-error", status: 200, ms: 7, graphqlErrors: ["boom"] });
  });

  it("blocks and mappings read the data", () => {
    expect(readCallField(call, partial, "$.data.user.name")).toBe("Ada");
    const rows = fieldRows({ id: "b", type: "fields", callId: "a", title: "", row: 0, fields: [{ path: "$.data.user.name", label: "Name", format: "text" }] }, call, partial);
    expect(rows).toEqual([{ label: "Name", value: "Ada" }]);
  });

  it("Save as HTML shows the errors and the data", async () => {
    const tool = sampleTool();
    tool.blocks = [newBlock("fields", 0, { callId: "c-subscriber", title: "Who", fields: [{ path: "$.data.user.name", label: "Name", format: "text" }] })];
    const html = await toToolSnapshot({ tool, results: { "c-subscriber": { ...partial, callId: "c-subscriber" } }, inputs: {}, findRequest: sampleFindRequest() });
    expect(html).toContain("Field x is not allowed");
    expect(html).toContain("<dd>Ada</dd>");
  });

  it("Save as HTML says why a value is empty", async () => {
    const tool = sampleTool();
    tool.blocks = [newBlock("fields", 0, { callId: "c-subscriber", title: "Who", fields: [{ path: "$.name", label: "Name", format: "text" }] })];
    const page = resultOf("c-subscriber", 200, [["content-type", "text/html"]], "<html></html>");
    const html = await toToolSnapshot({ tool, results: { "c-subscriber": page }, inputs: {}, findRequest: sampleFindRequest() });
    expect(html).toContain("Response is HTML, not JSON");
  });
});

describe("CSV and XML responses feed blocks and mappings like JSON", () => {
  const call = mk("a", "r1");
  const csv = resultOf("a", 200, [["content-type", "text/csv"]], "id,name\n7,Ada\n9,Grace\n");
  const xml = resultOf("a", 200, [["content-type", "application/xml"]], '<account id="A1"><balance>12.5</balance><state>open</state></account>');
  const block = (type: "fields" | "number" | "status" | "table", paths: string[]) => ({ id: "b", type, callId: "a", title: "", row: 0, fields: paths.map((path) => ({ path, label: path, format: "text" as const })) });

  it("a Table shows CSV rows, and Fields, Number and Status read CSV and XML paths", () => {
    expect(tableView(block("table", ["$.id", "$.name"]), call, csv).rows).toEqual([["7", "Ada"], ["9", "Grace"]]);
    expect(fieldRows(block("fields", ["$[1].name"]), call, csv).map((r) => r.value)).toEqual(["Grace"]);
    expect(fieldRows(block("fields", ["$.account.@id"]), call, xml).map((r) => r.value)).toEqual(["A1"]);
    expect(numberView({ ...block("number", ["$.account.balance"]), fields: [{ path: "$.account.balance", label: "", format: "number" }] }, call, xml).value).toBe("12.5");
    expect(statusBadgeView({ ...block("status", ["$.account.state"]), text: "open = green" }, call, xml)).toEqual({ text: "open", colour: "green" });
  });

  it("a Table with no list configured fills from the first list two keys down, as XML repeats nest", () => {
    const orders = resultOf("a", 200, [["content-type", "application/xml"]], '<orders count="2"><order><id>7</id></order><order><id>9</id></order></orders>');
    const view = tableView(block("table", ["$.id"]), call, orders);
    expect(view.rows).toEqual([["7"], ["9"]]);
    expect(view.empty).toBeUndefined();
    const one = tableView(block("table", ["$.id"]), call, resultOf("a", 200, [["content-type", "application/xml"]], "<orders><order><id>7</id></order></orders>"));
    expect(one.rows).toEqual([]);
    expect(one.empty).toEqual({ kind: "no-list" });
    const graphql = resultOf("a", 200, [["content-type", "application/json"]], '{"data":{"orders":[{"id":1},{"id":2}]}}');
    expect(tableView(block("table", ["$.id"]), call, graphql).rows).toEqual([["1"], ["2"]]);
  });

  it("fills a {{placeholder}} from a CSV cell", async () => {
    const find = setup({ r1: "https://x/people.csv", r2: "https://x/people/{{id}}" });
    const sent: string[] = [];
    const send: SendFn = (req) => {
      sent.push(req.url);
      return fixedServer(200, [["Content-Type", "text/csv"]], "id,name\n7,Ada\n9,Grace\n")(req);
    };
    const tool = { ...newTool("T"), calls: [mk("a", "r1"), mk("b", "r2", { id: { call: { callId: "a", path: "$[1].id" } } })] };
    await runLookup(tool, {}, { findRequest: find, envVars: {}, send, scripts: inlineScriptRunner });
    expect(sent[1]).toBe("https://x/people/9");
  });
});
