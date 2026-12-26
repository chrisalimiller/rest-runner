import { describe, expect, it } from "vitest";
import { newRequest } from "./defaults";
import { prepareRequest } from "./request";
import { authConfigured, authSummary, bodyModePatch, bodySummary, countsLabel, loadEditorTab, methodPatch, paramsText, requestSummaryLine, requestTarget, resolvedUrl, placeholderAt, rowCounts, splitPlaceholders, maskSentUrl } from "./requestSummary";
import type { KeyValue, RequestDef } from "./types";

const row = (key: string, value: string, enabled = true): KeyValue => ({ id: key + value, key, value, enabled });
const req = (p: Partial<RequestDef>): RequestDef => ({ ...newRequest(), ...p });

describe("section summaries", () => {
  it("counts named rows on and off", () => {
    const rows = [row("a", "1"), row("b", "2", false), row("", "")];
    expect(rowCounts(rows)).toEqual({ on: 1, off: 1 });
    expect(countsLabel(rowCounts(rows))).toBe("1 on · 1 off");
    expect(countsLabel({ on: 3, off: 0 })).toBe("3 on");
    expect(countsLabel({ on: 0, off: 0 })).toBe("");
  });

  it("writes enabled params like a query string", () => {
    expect(paramsText([row("fields", "id,status"), row("x", "1", false), row("flag", "")])).toBe("fields=id,status&flag");
  });

  it("summarizes auth", () => {
    expect(authSummary({ type: "bearer", token: "{{token}}" })).toEqual({ label: "Bearer", value: "{{token}}" });
    expect(authSummary({ type: "basic", username: "me", password: "x" })).toEqual({ label: "Basic", value: "me" });
    expect(authSummary({ type: "apikey", key: "X-Key", value: "v", addTo: "query" }).label).toBe("API key in query");
    expect(authSummary({ type: "none" })).toEqual({ label: "None", value: "" });
  });

  it("says whether a JSON body is valid", () => {
    expect(bodySummary({ bodyMode: "json", body: '{"a": {{n}}}' })).toEqual({ label: "Raw JSON", status: "valid" });
    expect(bodySummary({ bodyMode: "json", body: '{"a": ' })).toEqual({ label: "Raw JSON", status: "invalid" });
    expect(bodySummary({ bodyMode: "text", body: "hi" })).toEqual({ label: "Raw text", status: null });
  });

  it("builds the one-line case summary", () => {
    const def = req({
      method: "POST",
      params: [row("a", "1")],
      headers: [row("A", "1"), row("B", "2"), row("C", "3")],
      auth: { type: "bearer", token: "t" },
      bodyMode: "json",
    });
    expect(requestSummaryLine(def)).toBe("Params 1 · Bearer · Headers 3 · JSON body");
    expect(requestSummaryLine(req({}))).toBe("No params, auth, headers or body");
  });
});

describe("resolvedUrl", () => {
  it("matches what prepareRequest sends, query params included", () => {
    const def = req({ url: "{{baseUrl}}/tickets", params: [row("fields", "id,status"), row("off", "1", false)], auth: { type: "apikey", key: "k", value: "{{key}}", addTo: "query" } });
    const vars = { baseUrl: "https://sit.example.net", key: "abc" };
    expect(resolvedUrl(def, vars)).toBe(prepareRequest(def, vars).url);
    expect(resolvedUrl(def, vars)).toBe("https://sit.example.net/tickets?fields=id%2Cstatus&k=abc");
  });

  it("keeps placeholders with no value as written", () => {
    expect(resolvedUrl(req({ url: "https://a.com/{{id}}" }), {})).toBe("https://a.com/{{id}}");
  });

  it("is empty with no URL", () => {
    expect(resolvedUrl(req({ url: "  " }), {})).toBe("");
  });
});

describe("requestTarget", () => {
  it("uses the prepared target and masks credentials, even in encoded query values", () => {
    const def = req({
      method: "POST",
      url: "https://example.test/{{account}}",
      params: [row("key", "{{secret}}")],
      auth: { type: "apikey", key: "token", value: "synthetic API key", addTo: "query" },
      preScript: "rr.vars.set('account', 'later');",
    });
    expect(requestTarget(def, { account: "sample", secret: "synthetic & value" }, ["synthetic & value"])).toEqual({
      method: "POST", url: "https://example.test/sample?key=••••••&token=••••••", beforeScript: true,
    });
  });
});

describe("splitPlaceholders", () => {
  it("finds written and URL-encoded placeholders", () => {
    expect(splitPlaceholders("a/{{id}}?q=%7B%7Bx%7D%7D")).toEqual([
      { text: "a/", placeholder: false },
      { text: "{{id}}", placeholder: true, name: "id" },
      { text: "?q=", placeholder: false },
      { text: "%7B%7Bx%7D%7D", placeholder: true, name: "x" },
    ]);
    expect(splitPlaceholders("plain")).toEqual([{ text: "plain", placeholder: false }]);
  });

  it("flags each placeholder as resolved or not when vars are given", () => {
    expect(splitPlaceholders("{{a}}/%7B%7Bb%7D%7D/{{ c }}", { a: "1", c: "" }).filter((p) => p.placeholder).map((p) => p.resolved)).toEqual([true, false, true]);
  });
});

describe("loadEditorTab", () => {
  it("is Body when nothing is stored", () => {
    expect(loadEditorTab(null)).toBe("body");
    expect(loadEditorTab(undefined)).toBe("body");
  });

  it("reads a stored tab, including one saved by the old drawer", () => {
    expect(loadEditorTab({ tab: "headers" })).toBe("headers");
    expect(loadEditorTab({ open: true, tab: "scripts" })).toBe("scripts");
  });

  it("falls back for a bad value or an unknown tab", () => {
    expect(loadEditorTab("oops")).toBe("body");
    expect(loadEditorTab(42)).toBe("body");
    expect(loadEditorTab({ tab: "nope" })).toBe("body");
  });
});

describe("placeholderAt", () => {
  const text = "a{{ one }}b{{two}}%7B%7Bthree%7D%7D";
  it("finds the placeholder under or touching the caret", () => {
    expect(placeholderAt(text, 1)).toMatchObject({ name: "one", from: 1, to: 10, index: 0 });
    expect(placeholderAt(text, 5)).toMatchObject({ name: "one" });
    expect(placeholderAt(text, 10)).toMatchObject({ name: "one" });
    expect(placeholderAt(text, 13)).toMatchObject({ name: "two", index: 1 });
    expect(placeholderAt(text, text.length)).toMatchObject({ name: "three", index: 2 });
  });
  it("returns null outside any placeholder", () => {
    expect(placeholderAt(text, 0)).toBeNull();
    expect(placeholderAt("plain text", 3)).toBeNull();
  });
});

describe("methodPatch", () => {
  it("starts an empty GET as Raw JSON when it becomes POST, PUT or PATCH", () => {
    const def = newRequest();
    expect(methodPatch(def, "POST")).toEqual({ method: "POST", bodyMode: "json" });
    expect(methodPatch(def, "PATCH")).toEqual({ method: "PATCH", bodyMode: "json" });
    expect(methodPatch(def, "DELETE")).toEqual({ method: "DELETE" });
  });
  it("leaves a request that already has a body choice alone", () => {
    expect(methodPatch({ ...newRequest(), method: "POST", bodyMode: "none" }, "PUT")).toEqual({ method: "PUT" });
    expect(methodPatch({ ...newRequest(), bodyMode: "text", body: "x" }, "POST")).toEqual({ method: "POST" });
    expect(methodPatch({ ...newRequest(), body: "x" }, "POST")).toEqual({ method: "POST" });
  });
});

describe("authConfigured", () => {
  it("is false for none and for a type with every field empty", () => {
    expect(authConfigured({ type: "none" })).toBe(false);
    expect(authConfigured({ type: "bearer", token: " " })).toBe(false);
    expect(authConfigured({ type: "basic", username: "", password: "" })).toBe(false);
    expect(authConfigured({ type: "apikey", key: "", value: "", addTo: "header" })).toBe(false);
  });
  it("is true once something is filled in", () => {
    expect(authConfigured({ type: "bearer", token: "{{token}}" })).toBe(true);
    expect(authConfigured({ type: "basic", username: "me", password: "" })).toBe(true);
    expect(authConfigured({ type: "apikey", key: "X-Key", value: "", addTo: "query" })).toBe(true);
  });
});

describe("bodyModePatch", () => {
  it("makes a GET request a POST when GraphQL is chosen, and keeps the body", () => {
    expect(bodyModePatch(req({ method: "GET" }), "graphql")).toEqual({ bodyMode: "graphql", method: "POST" });
    expect(bodyModePatch(req({ method: "PUT" }), "graphql")).toEqual({ bodyMode: "graphql" });
    expect(bodyModePatch(req({ method: "GET" }), "json")).toEqual({ bodyMode: "json" });
  });
});

describe("maskSentUrl", () => {
  const def = { auth: { type: "apikey", key: "api key", value: "{{k}}", addTo: "query" } as const };

  it("hides the last parameter when the Auth key's name is a variable", () => {
    const named = { auth: { type: "apikey", key: "{{name}}", value: "{{k}}", addTo: "query" } as const };
    expect(maskSentUrl("https://example.test/a?x=1&api_key=abc#top", named, [])).toBe("https://example.test/a?x=1&api_key=••••••#top");
  });

  it("hides the Auth key by name, even when its value came from a variable", () => {
    expect(maskSentUrl("https://u:p@example.test/a?api+key=abc&x=1", def, [])).toBe("https://••••••@example.test/a?api+key=••••••&x=1");
  });
});
