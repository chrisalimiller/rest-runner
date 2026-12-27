// Reviewer recheck of package A after the fix round (feat/tools-any-response at 8445e12). Goes past packageA.review.test.ts
// where a fix might be narrow. Each test states the behavior a user should get; a failing test is a finding.
import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { newRequest } from "../defaults";
import { bytesToBase64, lossyText } from "../responseBody";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, RequestDef, ResponseResult, SendOutcome } from "../types";
import { runLookup, type LookupContext } from "./engine";
import { parseRecords } from "../csv";
import { redactRunForStorage } from "../redactStorage";
import { restoreBodies, trimLookup } from "./lookupStore";
import { initialTableState, tableText } from "./tableState";
import { toolsVersionNeeded } from "./toolsFile";
import { formatFieldValue } from "./view";
import { newCall, newTool } from "./tools";
import type { LookupRecord, Paginate, Tool, ToolCall } from "./types";

/** What a saved lookup holds. */
const lookupForStorage = (record: LookupRecord, secrets?: readonly string[]) => redactRunForStorage(trimLookup(record), secrets);

const SECRET = "sk-live-0123456789abcdef";

type Reply = { body: unknown; headers?: [string, string][] };

function server(reply: (req: PreparedRequest, n: number) => Reply) {
  const sent: PreparedRequest[] = [];
  const send: SendFn = async (req) => {
    sent.push(req);
    const r = reply(req, sent.length);
    const body = JSON.stringify(r.body);
    return { request: req, sentAt: new Date().toISOString(), ok: true, response: { status: 200, statusText: "", headers: [["content-type", "application/json"], ...(r.headers ?? [])], body, sizeBytes: body.length, durationMs: 1 } } satisfies SendOutcome;
  };
  return { send, sent };
}

const baseDef: RequestDef = { ...newRequest(), id: "r1", name: "Things", url: "https://api.test/things" };
const ctx = (send: SendFn, def: RequestDef = baseDef): LookupContext => ({ findRequest: (id) => (id === "r1" ? def : null), envVars: { otherApiToken: SECRET, otherApi: "PART" }, send, scripts: inlineScriptRunner });
const toolWith = (paginate: Paginate): Tool => ({ ...newTool("T"), calls: [{ ...newCall("r1", "Things"), id: "a", paginate } as ToolCall] });
const urls = (sent: PreparedRequest[]) => sent.map((r) => r.url);

describe("R1 recheck: other page styles", () => {
  it("page numbers are sent as numbers on every page, with no {{__page_N}} left in the URL", async () => {
    const s = server((_r, n) => ({ body: { data: n <= 2 ? [{ id: n }] : [] } }));
    await runLookup(toolWith({ kind: "page", param: "page", start: 1, itemsPath: "$.data" }), {}, ctx(s.send));
    expect(urls(s.sent)).toEqual(["https://api.test/things?page=1", "https://api.test/things?page=2", "https://api.test/things?page=3"]);
  });

  it("offset with a size param sends both params, filled", async () => {
    const s = server((_r, n) => ({ body: { data: n <= 2 ? [{ id: 1 }, { id: 2 }] : [] } }));
    await runLookup(toolWith({ kind: "offset", param: "offset", size: 2, sizeParam: "limit", itemsPath: "$.data" }), {}, ctx(s.send));
    expect(urls(s.sent)[0]).toBe("https://api.test/things?offset=0&limit=2");
    expect(urls(s.sent)[1]).toBe("https://api.test/things?offset=2&limit=2");
    expect(urls(s.sent).join(" ")).not.toContain("__page");
  });

  it("a Link header next link holding {{name}} is sent as written", async () => {
    const s = server((_r, n) => (n === 1 ? { body: { data: [{ id: 1 }] }, headers: [["link", '<https://api.test/things?page=2&x={{otherApiToken}}>; rel="next"']] } : { body: { data: [] } }));
    await runLookup(toolWith({ kind: "next-link", path: "@header.link", itemsPath: "$.data" }), {}, ctx(s.send));
    expect(s.sent).toHaveLength(2);
    expect(s.sent[1].url).not.toContain(SECRET);
    expect(s.sent[1].url).toContain("page=2");
  });

  it("a Location-style header (no rel) holding {{name}} is sent as written", async () => {
    const s = server((_r, n) => (n === 1 ? { body: { data: [{ id: 1 }] }, headers: [["x-next", "https://api.test/things?c={{otherApiToken}}"]] } : { body: { data: [] } }));
    await runLookup(toolWith({ kind: "next-link", path: "@header.x-next", itemsPath: "$.data" }), {}, ctx(s.send));
    expect(s.sent).toHaveLength(2);
    expect(s.sent[1].url).not.toContain(SECRET);
  });

  it("a {{ split between the cursor and the request's own param is never joined into a placeholder", async () => {
    const def: RequestDef = { ...baseDef, params: [{ id: "p", key: "q", value: "ApiToken}}", enabled: true }] };
    const s = server((_r, n) => (n === 1 ? { body: { data: [{ id: 1 }], next: "{{other" } } : { body: { data: [], next: null } }));
    await runLookup(toolWith({ kind: "cursor", cursorPath: "$.next", param: "cursor", itemsPath: "$.data" }), {}, ctx(s.send, def));
    expect(s.sent).toHaveLength(2);
    expect(s.sent[1].url).not.toContain(SECRET);
    expect(s.sent[1].url).not.toContain("PART");
  });

  it("a cursor that names the page variable itself is sent as written", async () => {
    const s = server((_r, n) => (n === 1 ? { body: { data: [{ id: 1 }], next: "{{__page_0}}{{otherApiToken}}" } } : { body: { data: [], next: null } }));
    await runLookup(toolWith({ kind: "cursor", cursorPath: "$.next", param: "cursor", itemsPath: "$.data" }), {}, ctx(s.send));
    expect(s.sent[1].url).not.toContain(SECRET);
  });

  it("a pre-request script sees the page's real URL on page 2 of a next link, as it did before the fix", async () => {
    // The script copies rr.request.url into a header, so the test can read what it saw.
    const def: RequestDef = { ...baseDef, preScript: "rr.vars.set('seen', rr.request.url)", headers: [{ id: "h", key: "X-Seen", value: "{{seen}}", enabled: true }] };
    const s = server((_r, n) => (n === 1 ? { body: { data: [{ id: 1 }], next: "https://api.test/things?page=2" } } : { body: { data: [] } }));
    await runLookup(toolWith({ kind: "next-link", path: "$.next", itemsPath: "$.data" }), {}, ctx(s.send, def));
    expect(s.sent).toHaveLength(2);
    const seen = (r: PreparedRequest) => r.headers.find(([k]) => k === "X-Seen")?.[1];
    expect(seen(s.sent[0])).toBe("https://api.test/things");
    expect(seen(s.sent[1])).toBe("https://api.test/things?page=2");
  });
});

describe("R4 recheck: bytes kept for an image are masked too", () => {
  it("an SVG in Latin-1 that echoes a secret does not bring the secret back when the lookup is reopened", () => {
    const bytes = new Uint8Array([...new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg"><text>token=${SECRET} caf`), 0xe9, ...new TextEncoder().encode("</text></svg>")]);
    const response: ResponseResult = { status: 200, statusText: "OK", headers: [["content-type", "image/svg+xml; charset=iso-8859-1"]], body: lossyText(bytes), bodyBase64: bytesToBase64(bytes), sizeBytes: bytes.length, durationMs: 1 };
    const rec: LookupRecord = { id: "l1", toolId: "t1", toolName: "T", startedAt: "2026-12-14T00:00:00.000Z", inputs: {}, stopped: false, results: [{ callId: "a", name: "A", state: "done", status: 200, response }] };
    const stored = lookupForStorage(rec, [SECRET]);
    expect(restoreBodies(stored).results[0].response!.body).not.toContain(SECRET);
  });
});

describe("R7 recheck: the guard does not turn numbers into text", () => {
  it("a negative number from the response is copied as a number a spreadsheet can add up", () => {
    const cell = formatFieldValue(-12.5, "number");
    const text = tableText({ columns: ["delta"], rows: [[cell]], sortKeys: [[null]] }, initialTableState(), "\t");
    expect(parseRecords(text, "\t")[1][0]).toBe(cell);
  });
});

describe("R6 recheck: version gating counts response paths everywhere, and only those", () => {
  const withField = (path: string): Tool => ({ ...newTool("T"), calls: [{ ...newCall("r1", "Things"), id: "a" }], blocks: [{ id: "b", type: "fields", title: "", callId: "a", fields: [{ path, label: "x", format: "text" }], row: 0 }] });
  it("a JSON-LD key @id is a plain path and needs no newer version", () => {
    expect(toolsVersionNeeded([withField("@id")])).toBe(1);
  });
  it("@header.x in a mapping needs version 5", () => {
    const tool: Tool = { ...newTool("T"), calls: [{ ...newCall("r1", "A"), id: "a" }, { ...newCall("r1", "B"), id: "b", mappings: { loc: { call: { callId: "a", path: "@header.location" } } } } as ToolCall] };
    expect(toolsVersionNeeded([tool])).toBe(5);
  });
});
