import { describe, expect, it } from "vitest";
import type { ResponseResult } from "../types";
import { emptyMessage, isMetaPath, metaLabel, parsedBody, readResponseValue, responseDetailPaths, responseJson, type EmptyReason, type ResponseSource } from "./responseValue";

function response(body: string, headers: [string, string][] = [], status = 200): ResponseResult {
  return { status, statusText: "", headers, body, sizeBytes: body.length, durationMs: 120 };
}

function done(body: string, headers: [string, string][] = [], status = 200): ResponseSource {
  return { state: "done", status, durationMs: 120, response: response(body, headers, status) };
}

const reasonOf = (r: ReturnType<typeof readResponseValue>): EmptyReason => {
  if (r.ok) throw new Error("expected no value");
  return r.reason;
};

describe("response kind", () => {
  const kindOf = (body: string, contentType?: string) => parsedBody(response(body, contentType ? [["Content-Type", contentType]] : [])).kind;

  it("is json when the body parses, whatever the Content-Type says", () => {
    expect(kindOf('{"a":1}', "application/json")).toBe("json");
    expect(kindOf("[1,2]", "text/plain")).toBe("json");
    expect(kindOf("42")).toBe("json");
  });

  it("is empty for a body with only whitespace", () => {
    expect(kindOf("")).toBe("empty");
    expect(kindOf("  \n")).toBe("empty");
  });

  it("goes by Content-Type when it is specific", () => {
    expect(kindOf("<p>hi</p>", "text/html; charset=utf-8")).toBe("html");
    expect(kindOf("<a/>", "application/atom+xml")).toBe("xml");
    expect(kindOf("a,b\n1,2", "text/csv")).toBe("csv");
    expect(kindOf("PNG", "image/png")).toBe("binary");
    expect(kindOf("hello", "text/plain")).toBe("text");
  });

  it("sniffs the body when Content-Type says nothing useful", () => {
    expect(kindOf("<!DOCTYPE html><html></html>")).toBe("html");
    expect(kindOf('<?xml version="1.0"?><a><b/></a>')).toBe("xml");
    expect(kindOf("<a><b>1</b></a>", "text/plain")).toBe("xml");
    expect(kindOf("just some words")).toBe("text");
    expect(kindOf("a<b")).toBe("text");
    expect(kindOf("����abc\u0000")).toBe("binary");
  });

  it("calls JSON that does not parse text, not json", () => {
    expect(kindOf('{"a":', "application/json")).toBe("text");
  });

  it("returns the same parsed JSON for repeated calls and copied response objects", () => {
    const r = response('{"a":1}');
    expect(parsedBody(r)).toEqual({ kind: "json", value: { a: 1 } });
    expect(parsedBody(r)).toEqual(parsedBody({ ...r }));
  });
});

describe("reading a path", () => {
  const json = done(JSON.stringify({ total: 3, customer: { name: "Ada", devices: [{ id: 1 }], nothing: null }, "odd key": 1 }));

  it("reads JSON paths as before, and null is a value", () => {
    expect(readResponseValue(json, "$.total")).toEqual({ ok: true, value: 3 });
    expect(readResponseValue(json, "customer.devices[0].id")).toEqual({ ok: true, value: 1 });
    expect(readResponseValue(json, "$.customer.devices.length")).toEqual({ ok: true, value: 1 });
    expect(readResponseValue(json, '$["odd key"]')).toEqual({ ok: true, value: 1 });
    expect(readResponseValue(json, "$.customer.nothing")).toEqual({ ok: true, value: null });
    expect(readResponseValue(json, "$")).toMatchObject({ ok: true });
  });

  it("names the first missing step", () => {
    expect(reasonOf(readResponseValue(json, "$.totl"))).toEqual({ kind: "path-missing", step: "totl", at: "$" });
    expect(reasonOf(readResponseValue(json, "$.customer.address.city"))).toEqual({ kind: "path-missing", step: "address", at: "$.customer" });
    expect(reasonOf(readResponseValue(json, "$.customer.devices[3].id"))).toEqual({ kind: "path-missing", step: 3, at: "$.customer.devices" });
    expect(reasonOf(readResponseValue(json, "$.customer.nothing.x"))).toEqual({ kind: "path-missing", step: "x", at: "$.customer.nothing" });
    expect(emptyMessage(reasonOf(readResponseValue(json, "$.totl")))).toBe('No field "totl" in the response');
    expect(emptyMessage(reasonOf(readResponseValue(json, "$.customer.address.city")))).toBe('No field "address" in $.customer');
    expect(emptyMessage(reasonOf(readResponseValue(json, "$.customer.devices[3]")))).toBe("No item [3] in $.customer.devices");
  });

  it("says a path that cannot be read is bad instead of throwing", () => {
    expect(reasonOf(readResponseValue(json, "$.customer[*]")).kind).toBe("bad-path");
    expect(reasonOf(readResponseValue(json, "$.a[0")).kind).toBe("bad-path");
  });

  it.each([
    ["<html></html>", "text/html", "Response is HTML, not JSON"],
    ["hello", "text/plain", "Response is text, not JSON"],
    ["\u0000\u0001", "application/octet-stream", "Response is binary data, not JSON"],
    ["", "application/json", "Response body is empty"],
  ])("says the response is not JSON: %s", (body, contentType, message) => {
    const r = readResponseValue(done(body, [["content-type", contentType]]), "$.total");
    expect(reasonOf(r).kind).toBe("not-json");
    expect(emptyMessage(reasonOf(r))).toBe(message);
  });

  it("says why a call that did not answer has no value", () => {
    expect(reasonOf(readResponseValue(undefined, "$.a"))).toEqual({ kind: "not-run", state: "not-sent" });
    expect(reasonOf(readResponseValue({ state: "pending" }, "$.a"))).toEqual({ kind: "not-run", state: "not-sent" });
    expect(emptyMessage(reasonOf(readResponseValue({ state: "skipped", message: "Needs id from Customer" }, "$.a")))).toBe("Needs id from Customer");
    expect(emptyMessage(reasonOf(readResponseValue({ state: "stopped" }, "$.a")))).toBe("Stopped before this ran");
    expect(reasonOf(readResponseValue({ state: "network-error", error: "timed out" }, "$.a"))).toEqual({ kind: "call-failed", error: "timed out" });
    expect(emptyMessage(reasonOf(readResponseValue({ state: "network-error", error: "timed out" }, "$.a")))).toBe("Request failed: timed out");
  });

  it("responseJson gives the parsed body or the reason", () => {
    expect(responseJson(json)).toMatchObject({ ok: true });
    expect(responseJson(done("<a/>", [["content-type", "text/xml"]]))).toEqual({ ok: true, value: { a: "" } });
    expect(reasonOf(responseJson(done("hello", [["content-type", "text/plain"]])))).toEqual({ kind: "not-json", body: "text" });
  });

  it("reads CSV and XML with the same paths as JSON", () => {
    const csv = done("id,name\n1,Ada\n2,Grace\n", [["content-type", "text/csv; charset=utf-8"]]);
    expect(readResponseValue(csv, "$[1].name")).toEqual({ ok: true, value: "Grace" });
    expect(readResponseValue(csv, "$.length")).toEqual({ ok: true, value: 2 });
    expect(emptyMessage(reasonOf(readResponseValue(csv, "$[0].email")))).toBe('No field "email" in $[0]');
    const xml = done('<orders><order id="7"><total>9.50</total></order><order id="8"><total>3</total></order></orders>', [["content-type", "application/xml"]]);
    expect(readResponseValue(xml, "$.orders.order[1].@id")).toEqual({ ok: true, value: "8" });
    expect(readResponseValue(xml, "$.orders.order[0].total")).toEqual({ ok: true, value: "9.50" });
  });

  it("says why a CSV or XML body cannot be read, instead of throwing", () => {
    const xml = reasonOf(readResponseValue(done("<a><b></a>", [["content-type", "text/xml"]]), "$.a"));
    expect(xml).toEqual({ kind: "unreadable", body: "xml", message: "line 1: expected </b>, found </a>" });
    expect(emptyMessage(xml)).toBe("Response is XML that cannot be read (line 1: expected </b>, found </a>)");
    const csv = reasonOf(readResponseValue(done('a,b\n"1,2', [["content-type", "text/csv"]]), "$[0].a"));
    expect(emptyMessage(csv)).toBe("Response is CSV that cannot be read (a quoted value is never closed)");
  });
});

describe("@status, @duration and @header", () => {
  const src = done('{"a":1}', [["Content-Type", "application/json"], ["X-Total-Count", "42"], ["Set-Cookie", "a=1"], ["set-cookie", "b=2"]], 201);

  it("reads the status, the time and a header (name in any case)", () => {
    expect(readResponseValue(src, "@status")).toEqual({ ok: true, value: 201 });
    expect(readResponseValue(src, "@duration")).toEqual({ ok: true, value: 120 });
    expect(readResponseValue(src, "@header.x-total-count")).toEqual({ ok: true, value: "42" });
    expect(readResponseValue(src, "@header.X-TOTAL-COUNT")).toEqual({ ok: true, value: "42" });
    expect(readResponseValue(src, " @header.Content-Type ")).toEqual({ ok: true, value: "application/json" });
  });

  it("joins a header that came more than once", () => {
    expect(readResponseValue(src, "@header.set-cookie")).toEqual({ ok: true, value: "a=1, b=2" });
  });

  it("works when the body is not JSON", () => {
    const xml = done("<a/>", [["content-type", "text/xml"], ["etag", '"v1"']], 200);
    expect(readResponseValue(xml, "@status")).toEqual({ ok: true, value: 200 });
    expect(readResponseValue(xml, "@header.etag")).toEqual({ ok: true, value: '"v1"' });
  });

  it("says when a header is missing, or the call has no response", () => {
    expect(reasonOf(readResponseValue(src, "@header.etag"))).toEqual({ kind: "no-header", name: "etag" });
    expect(emptyMessage(reasonOf(readResponseValue(src, "@header.etag")))).toBe('No "etag" header in the response');
    expect(reasonOf(readResponseValue({ state: "network-error", error: "refused" }, "@status")).kind).toBe("call-failed");
    expect(reasonOf(readResponseValue(undefined, "@header.etag")).kind).toBe("not-run");
  });

  it("still gives the time of a request that failed", () => {
    expect(readResponseValue({ state: "network-error", error: "refused", durationMs: 5000 }, "@duration")).toEqual({ ok: true, value: 5000 });
  });

  it("reads an @ name it does not know as a JSON key, so a JSON-LD @id works typed by hand", () => {
    const ld = done('{"@id":"x","@type":"Person"}');
    expect(readResponseValue(ld, "@id")).toEqual({ ok: true, value: "x" });
    expect(readResponseValue(ld, "@type")).toEqual({ ok: true, value: "Person" });
    expect(readResponseValue(ld, '$["@id"]')).toEqual({ ok: true, value: "x" });
    for (const path of ["@size", "@header.", "@status.x"]) {
      expect(isMetaPath(path), path).toBe(false);
      expect(reasonOf(readResponseValue(src, path)).kind, path).toBe("path-missing");
    }
  });

  it("only @status, @duration and @header.name are special", () => {
    expect(["@status", "@duration", "@header.etag"].map(isMetaPath)).toEqual([true, true, true]);
    expect(["$.status", "@id", "@header."].map(isMetaPath)).toEqual([false, false, false]);
  });

  it("offers the status, time and each header once, in lower case", () => {
    expect(responseDetailPaths(src)).toEqual([
      { path: "@status", preview: "201" },
      { path: "@duration", preview: "120 ms" },
      { path: "@header.content-type", preview: "application/json" },
      { path: "@header.x-total-count", preview: "42" },
      { path: "@header.set-cookie", preview: "a=1, b=2" },
    ]);
    expect(responseDetailPaths(undefined)).toEqual([]);
    expect(responseDetailPaths({ state: "network-error" })).toEqual([]);
  });

  it("labels them", () => {
    expect(metaLabel("@status")).toBe("Status");
    expect(metaLabel("@duration")).toBe("Duration");
    expect(metaLabel("@header.x-total-count")).toBe("x-total-count header");
    expect(metaLabel("$.status")).toBeNull();
  });
});
