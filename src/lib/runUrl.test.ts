import { describe, expect, it } from "vitest";
import { newRequest } from "./defaults";
import type { Vars } from "./template";
import { urlLabel, urlPathAndQuery, urlValueColumns, VISIBLE_URL_CHARS, pathLabels } from "./runUrl";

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
  return labelsOf(run, mask);
}

const column = (name: string) => ({ name, sharedStart: "" });
const full = (l: { values: { name: string; value: string }[] | null }) => l.values?.map((v) => [v.name, v.value]) ?? null;

function labelsOf(run: Parameters<typeof urlValueColumns>[0], mask: (text: string) => string) {
  const columns = urlValueColumns(run);
  return run.entries.map((e) => urlLabel(e, columns, mask));
}

describe("run URL labels", () => {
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
    expect(out.map(full)).toEqual([[["name", "Ada"]], [["name", "Grace"]]]);
    expect(out[0].url).toBe(longUrl({ name: "Ada" }));
  });

  it("leaves out a column that is the same on every row", () => {
    const template = `http://h${long}&r={{realm}}`;
    const out = labels(template, longUrl, [{ name: "Ada", realm: "a" }, { name: "Grace", realm: "a" }]);
    expect(full(out[1])).toEqual([["name", "Grace"]]);
  });

  it("uses body placeholders when every row has the same URL", () => {
    const run = {
      request: { ...newRequest(), url: "http://h/search", body: '{"n":"{{name}}"}' },
      columns: ["name"],
      entries: ["Ada", "Grace"].map((name, index) => ({ index, vars: { name }, outcome: { request: { url: "http://h/search" } } })),
    };
    expect(labelsOf(run, plain).map(full)).toEqual([[["name", "Ada"]], [["name", "Grace"]]]);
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
    expect(full(out[0])).toEqual([["name", "••••"]]);
  });
});

describe("masking split", () => {
  const mask = (s: string) => s.replace(/hunter2|s3cr3t/g, "••••");
  const rows = ["Ada", "s3cr3t", "Grace"].map((name, index) => ({
    index,
    vars: { name },
    outcome: { request: { url: `http://h/api/v2/organisations/acme/search?key=hunter2&name=${name}` } },
  }));
  const run = { request: { ...newRequest(), url: "http://h/?name={{name}}" }, columns: ["name"], entries: rows };

  it("chooses the value columns without a masker, once for the whole run", () => {
    expect(urlValueColumns(run)).toEqual([column("name")]);
  });

  it("masks only the row asked for, including a secret in the URL and in a CSV value", () => {
    const seen: string[] = [];
    const out = urlLabel(rows[1], [column("name")], (s) => (seen.push(s), mask(s)));
    expect(seen).toEqual([rows[1].outcome.request.url, "s3cr3t"]);
    expect(out).toEqual({
      url: "http://h/api/v2/organisations/acme/search?key=••••&name=••••",
      path: "/api/v2/organisations/acme/search?key=••••&name=••••",
      values: [{ name: "name", value: "••••", shown: "••••" }],
    });
  });

  it("uses the masker it is given each time", () => {
    expect(full(urlLabel(rows[1], [column("name")], plain))).toEqual([["name", "s3cr3t"]]);
    expect(full(urlLabel(rows[1], [column("name")], mask))).toEqual([["name", "••••"]]);
  });
});

describe("pathLabels", () => {
  it("cuts a long shared start so the differing ends show", () => {
    expect(pathLabels(["/local/customers/orders/1001", "/local/customers/orders/1002", "/short"])).toEqual(["…/1001", "…/1002", "/short"]);
  });

  it("gives different paths different labels", () => {
    const paths = [41, 57].flatMap((customer) => [1, 2].map((order) => `/api/customers/${customer}/orders/${order}`));
    expect(pathLabels(paths)).toEqual(["…ers/41/orders/1", "…ers/41/orders/2", "…ers/57/orders/1", "…ers/57/orders/2"]);
    expect(pathLabels([paths[0], paths[0]])).toEqual([paths[0], paths[0]].map(() => paths[0]));
  });

  it("leaves a path alone when the only similar one extends it", () => {
    expect(pathLabels(["/local/customers/orders", "/local/customers/orders/1001"])[0]).toBe("/local/customers/orders");
  });
});
