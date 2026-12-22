import { describe, expect, it } from "vitest";
import { newRequest } from "./defaults";
import type { Vars } from "./template";
import { runUrlLabels, urlPathAndQuery, VISIBLE_URL_CHARS } from "./runUrl";

describe("urlPathAndQuery", () => {
  it("drops the scheme and host", () => {
    expect(urlPathAndQuery("http://127.0.0.1:4599/row?name=Ada&id=1")).toBe("/row?name=Ada&id=1");
    expect(urlPathAndQuery("https://user:pw@api.example.com/a/b#top")).toBe("/a/b#top");
  });

  it("shows / for a bare host and keeps a query with no path", () => {
    expect(urlPathAndQuery("https://api.example.com")).toBe("/");
    expect(urlPathAndQuery("https://api.example.com?q=1")).toBe("/?q=1");
  });

  it("leaves text without a scheme as it is", () => {
    expect(urlPathAndQuery("{{baseUrl}}/row")).toBe("{{baseUrl}}/row");
  });
});

const plain = (s: string) => s;

function labels(template: string, urlOf: (v: Vars) => string, rows: Vars[], mask = plain) {
  const run = {
    request: { ...newRequest(), url: template },
    columns: Object.keys(rows[0]),
    entries: rows.map((vars, index) => ({ index, vars, outcome: { request: { url: urlOf(vars) } } })),
  };
  return [...runUrlLabels(run, mask).values()];
}

describe("runUrlLabels", () => {
  const long = "/api/v2/organisations/acme/subscribers/search?region=eu&name={{name}}";
  const longUrl = (v: Vars) => `http://h${long.replace("{{name}}", v.name)}`;

  it("shows no CSV values when the path and query already tell rows apart", () => {
    const out = labels("http://h/row?name={{name}}", (v) => `http://h/row?name=${v.name}`, [{ name: "Ada" }, { name: "Grace" }]);
    expect(out.map((l) => l.path)).toEqual(["/row?name=Ada", "/row?name=Grace"]);
    expect(out.map((l) => l.values)).toEqual([null, null]);
  });

  it("shows the substituted values when rows only differ past the cut", () => {
    expect(longUrl({ name: "Ada" }).indexOf("Ada") - "http://h".length).toBeGreaterThan(VISIBLE_URL_CHARS);
    const out = labels(`http://h${long}`, longUrl, [{ name: "Ada", note: "x" }, { name: "Grace", note: "y" }]);
    expect(out.map((l) => l.values)).toEqual([[["name", "Ada"]], [["name", "Grace"]]]);
    expect(out[0].url).toBe(longUrl({ name: "Ada" }));
  });

  it("leaves out a column that is the same on every row", () => {
    const template = `http://h${long}&r={{realm}}`;
    const out = labels(template, longUrl, [{ name: "Ada", realm: "a" }, { name: "Grace", realm: "a" }]);
    expect(out[1].values).toEqual([["name", "Grace"]]);
  });

  it("uses body placeholders when every row has the same URL", () => {
    const run = {
      request: { ...newRequest(), url: "http://h/search", body: '{"n":"{{name}}"}' },
      columns: ["name"],
      entries: ["Ada", "Grace"].map((name, index) => ({ index, vars: { name }, outcome: { request: { url: "http://h/search" } } })),
    };
    expect([...runUrlLabels(run, plain).values()].map((l) => l.values)).toEqual([[["name", "Ada"]], [["name", "Grace"]]]);
  });

  it("keeps the URL when two rows are truly the same", () => {
    const out = labels(`http://h${long}`, longUrl, [{ name: "Ada" }, { name: "Ada" }]);
    expect(out.map((l) => l.values)).toEqual([null, null]);
  });

  it("masks the URL and the values", () => {
    const mask = (s: string) => s.replace(/hunter2/g, "••••");
    const out = labels(`http://h${long}`, longUrl, [{ name: "hunter2" }, { name: "Grace" }], mask);
    expect(out[0].url).not.toContain("hunter2");
    expect(out[0].path).not.toContain("hunter2");
    expect(out[0].values).toEqual([["name", "••••"]]);
  });
});
