import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { newRequest } from "../lib/defaults";
import type { Run, RunEntry } from "../lib/run";
import { urlLabel, urlValueColumns, VISIBLE_URL_CHARS } from "../lib/runUrl";
import { maskSecrets } from "../lib/secrets";
import { applyTemplate } from "../lib/template";
import { RunSummary, UrlCell } from "./RunExplorer";
import { CallDetail } from "./CallDetail";

const url = "http://127.0.0.1:4599/row?name=Ada";

it("shows a preparation time for an unsent row and a send time for a legacy row", () => {
  const entry: RunEntry = {
    index: 0, vars: {}, failed: true, notes: [],
    outcome: { ok: false, request: { method: "POST", url, headers: [], body: "" }, error: "Invalid variables", sentAt: "2026-10-22T10:00:00.000Z", durationMs: 0 },
  };
  expect.soft(renderToStaticMarkup(<CallDetail entry={{ ...entry, sent: false }} />)).toContain("<h4>Timing</h4><p class=\"small\">Preparation failed ");
  expect.soft(renderToStaticMarkup(<CallDetail entry={entry} />)).toContain("<h4>Timing</h4><p class=\"small\">Sent ");
});

describe("run explorer URL cell", () => {
  it("shows the path and query, with the full URL on hover and for screen readers", () => {
    const html = renderToStaticMarkup(<UrlCell label={{ url, path: "/row?name=Ada", values: null }} />);
    expect(html).toContain(`title="${url}"`);
    expect(html).toContain('<span aria-hidden="true">/row?name=Ada</span>');
    expect(html).toContain(`<span class="visually-hidden">${url}</span>`);
  });

  it("shows the row's values and names them on hover", () => {
    const html = renderToStaticMarkup(<UrlCell label={{ url, path: "/row?name=Ada", values: [{ name: "name", value: "Ada", shown: "Ada" }, { name: "id", value: "7", shown: "7" }] }} />);
    expect(html).toContain(`title="${url}\nname=Ada\nid=7"`);
    expect(html).toContain('<span aria-hidden="true">Ada · 7</span>');
    expect(html).toContain(`<span class="visually-hidden">${url}, name=Ada, id=7</span>`);
  });
});

describe("run explorer CSV value cells", () => {
  /** The text a sighted user can see in each row's cell, and everything the cell puts in the DOM. */
  function cells(template: string, rows: Record<string, string>[], body = "", secrets: string[] = []) {
    const request = { ...newRequest(), url: template, body };
    const entries = rows.map((vars, index) => ({ index, vars, outcome: { request: { url: applyTemplate(template, vars) } } }));
    const columns = urlValueColumns({ request, columns: Object.keys(rows[0]), entries });
    return entries.map((entry) => {
      const html = renderToStaticMarkup(<UrlCell label={urlLabel(entry, columns, (s) => maskSecrets(s, secrets))} />);
      return { html, seen: /<td[^>]*><span[^>]*>(.*?)<\/span>/.exec(html)![1].slice(0, VISIBLE_URL_CHARS) };
    });
  }
  const distinct = (out: { seen: string }[]) => new Set(out.map((c) => c.seen)).size;
  const rows = <T,>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));

  it("shows the telling column first when rows share a tenant GUID", () => {
    const tenants = ["7c9e6679-7425-40de-944b-e07fc1f90ae7", "0f8fad5b-d9cb-469f-a165-70867728950e"];
    const out = cells("https://h/v1/tenants/{{tenantId}}/subscribers/{{subscriberId}}", rows(12, (i) => ({ tenantId: tenants[i % 2], subscriberId: String(1001 + i) })));
    expect(distinct(out)).toBe(12);
    expect(out[0].seen.startsWith("1001 · 7c9e")).toBe(true);
    expect(out[0].html).toContain(`tenantId=${tenants[0]}`);
  });

  it("skips the shared start of a message", () => {
    const out = cells("https://h/v1/messages", rows(6, (i) => ({ text: `Hello, your order is on its way. Ref ${i}` })), '{"text":"{{text}}"}');
    expect(distinct(out)).toBe(6);
    expect(out[0].seen).toBe("…Ref 0");
    expect(out[0].html).toContain("text=Hello, your order is on its way. Ref 0");
    expect(out[0].html).toMatch(/class="visually-hidden">[^<]*text=Hello, your order is on its way\. Ref 0/);
  });

  it("finds the telling column among fourteen", () => {
    const data = rows(8, (i) => Object.fromEntries(rows(14, (j) => [`col${j}`, j < 6 ? `batch-2026-${i % 2}` : `v${i}-${j}`])));
    const out = cells("https://h/v1/import", data, rows(14, (j) => `{{col${j}}}`).join());
    expect(distinct(out)).toBe(8);
  });

  it("never shows part of a secret that sits in the shared start", () => {
    const secret = "hunter2secret";
    const data = rows(4, (i) => ({ auth: `Bearer ${secret} for account number ${i}`, other: "same" }));
    // One row's secret runs past the shared start, so masking changes what that start looks like.
    data.push({ auth: `Bearer ${secret} for account number ${secret}-longer`, other: "same" });
    const out = cells("https://h/v1/x", data, "{{auth}}", [secret, `number ${secret}-longer`]);
    expect(distinct(out)).toBe(5);
    for (const { html } of out) for (let i = 0; i + 4 <= secret.length; i++) expect(html).not.toContain(secret.slice(i, i + 4));
  });
});

describe("run explorer header", () => {
  it("masks a secret typed into the URL template", () => {
    const run = { startedAt: "2026-12-20T01:00:00.000Z", method: "GET", urlTemplate: "https://h/v1?key=hunter2secret&id={{id}}", csvName: "a.csv", end: "completed" } as Run;
    const html = renderToStaticMarkup(<RunSummary run={run} mask={(s) => maskSecrets(s, ["hunter2secret"])} />);
    expect(html).not.toContain("hunter2secret");
    expect(html).toContain("key=••••••&amp;id={{id}}");
  });

  it("says No environment when recorded as none and omits it on old records", () => {
    const base = { startedAt: "2026-12-20T01:00:00.000Z", method: "GET", urlTemplate: "https://h/v1", csvName: "a.csv", end: "completed" } as Run;
    const noneHtml = renderToStaticMarkup(<RunSummary run={{ ...base, environmentName: "" }} mask={(s) => s} />);
    expect(noneHtml).toContain("No environment");
    const oldHtml = renderToStaticMarkup(<RunSummary run={{ ...base, environmentName: undefined }} mask={(s) => s} />);
    expect(oldHtml).not.toContain("No environment");
  });
});
