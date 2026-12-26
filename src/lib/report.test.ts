import { describe, expect, it } from "vitest";
import { DEFAULT_BATCH_OPTIONS } from "./batch";
import { parseRecords } from "./csv";
import { newRequest } from "./defaults";
import { reportFileName, toCsvReport, toHtmlReport } from "./report";
import { buildRun } from "./run";
import type { SendOutcome } from "./types";

const outcome = (status: number, body: string): SendOutcome => ({
  ok: true,
  request: { method: "POST", url: "https://a.test/u/1", headers: [["Content-Type", "application/json"]], body: '{"note":"say \\"hi\\", ok"}' },
  sentAt: "2026-10-22T10:00:00.000Z",
  response: { status, statusText: "OK", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 12 },
});

const run = buildRun({
  id: "r1",
  request: { ...newRequest(), name: "Create: user/<test>", url: "https://a.test/u/{{id}}" },
  csvName: "users.csv",
  columns: ["id", "note"],
  totalRows: 2,
  options: DEFAULT_BATCH_OPTIONS,
  startedAt: "2026-10-22T10:00:00.000Z",
  finishedAt: "2026-10-22T10:00:01.000Z",
  end: "completed",
  results: [
    { index: 0, vars: { id: "1", note: 'line1\nline2, "quoted"' }, outcome: outcome(200, '{"ok":true}'), failed: false },
    { index: 1, vars: { id: "2", note: "<script>alert(1)</script>" }, outcome: outcome(500, "<b>boom</b>"), failed: true },
  ],
  missingPlaceholders: [],
});

describe("toCsvReport", () => {
  it("round-trips through a CSV parser with every field intact", () => {
    const csv = toCsvReport(run);
    expect(csv.startsWith("﻿")).toBe(true);
    const records = parseRecords(csv.slice(1).trimEnd(), ",");
    const [head, first, second] = records;
    expect(head.slice(0, 3)).toEqual(["row", "result", "status"]);
    expect(head.slice(-2)).toEqual(["var:id", "var:note"]);
    const col = (name: string) => head.indexOf(name);
    expect(first[col("result")]).toBe("PASS");
    expect(first[col("request_body")]).toBe('{"note":"say \\"hi\\", ok"}');
    expect(first[col("request_headers")]).toBe("Content-Type: application/json");
    expect(first[col("var:note")]).toBe('line1\nline2, "quoted"');
    expect(second[col("result")]).toBe("FAIL");
    expect(second[col("status")]).toBe("500");
    expect(second[col("notes")]).toMatch(/HTTP 500 counted as a failure/);
    expect(records).toHaveLength(3);
    expect(head.slice(0, 21)).toEqual([
      "row", "result", "status", "status_text", "duration_ms", "sent_at", "method", "url", "request_headers", "request_body",
      "response_headers", "response_body", "response_size_bytes", "error", "certificate", "final_url", "notes", "script_tests", "script_log", "var:id", "var:note",
    ]);
  });
});

it("reports unsent rows without a send timestamp and keeps legacy sends", () => {
  const mixed = { ...run, entries: [
    run.entries[0],
    {
      ...run.entries[1],
      sent: false,
      outcome: { ok: false as const, request: run.entries[1].outcome.request, sentAt: run.startedAt, durationMs: 0, error: "Invalid variables" },
    },
  ] };
  const [head, legacy, unsent] = parseRecords(toCsvReport(mixed).slice(1).trimEnd(), ",");
  const col = (name: string) => head.indexOf(name);
  expect.soft(head).toEqual(parseRecords(toCsvReport(run).slice(1).trimEnd(), ",")[0]);
  expect.soft(legacy[col("sent_at")]).toBe(run.startedAt);
  expect.soft(unsent[col("sent_at")]).toBe("");
  expect.soft(unsent[col("status")]).toBe("Not sent");
  expect.soft(unsent[col("result")]).toBe("FAIL");
  expect.soft(unsent[col("error")]).toBe("Invalid variables");

  const html = toHtmlReport(mixed);
  expect.soft(html).toContain("<b>1 / 2</b><span>requests sent · 1 not sent</span>");
  expect.soft(html).toContain("All (2)");
  expect.soft(html.match(/<p class="muted">Sent /g)).toHaveLength(1);
  expect.soft(html).toContain('<span class="status bad">Not sent</span>');
});

it("exports a stopped script as a note and keeps real script errors", () => {
  const script = { tests: [], logs: [], vars: {}, durationMs: 1 };
  const scripted: typeof run = { ...run, entries: [
    { ...run.entries[0], postScript: { ...script, error: "Stopped before it finished", stopped: true } },
    { ...run.entries[1], postScript: { ...script, error: "Script timed out" } },
  ] };
  const html = toHtmlReport(scripted);
  const csv = toCsvReport(scripted);
  expect.soft(html).toContain('<p class="muted">Stopped before it finished</p>');
  expect.soft(html).toContain('<p class="status bad">Script error: Script timed out</p>');
  expect.soft(csv).toContain("[post] Stopped before it finished");
  expect.soft(csv).toContain("[post] ERROR Script timed out");
});

it("guards batch variables, notes and script text at export", () => {
  const modified = { ...run, columns: ["=heading"], entries: run.entries.map((e) => ({ ...e, vars: { "=heading": "+1+2" }, notes: ["=note"] })) };
  const [head, row] = parseRecords(toCsvReport(modified).slice(1).trimEnd(), ",");
  expect(row[head.indexOf("var:=heading")]).toBe("'+1+2");
  expect(row[head.indexOf("notes")]).toBe("'=note");
});

describe("toHtmlReport", () => {
  const html = toHtmlReport(run);
  it("escapes all user content", () => {
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<b>boom</b>");
    expect(html).toContain("Create: user/&lt;test&gt;");
  });
  it("includes summary, log, notes and every call", () => {
    expect(html.match(/<details class="call/g)).toHaveLength(2);
    expect(html).toContain("Run log");
    expect(html).toContain("HTTP 500 counted as a failure.");
    expect(html).toContain("&quot;ok&quot;: true");
  });
});

describe("reportFileName", () => {
  it("removes characters that are not allowed in file names", () => {
    expect(reportFileName(run, "html")).toMatch(/^Create user test \d{4}-\d{2}-\d{2} \d{2}-\d{2}\.html$/);
    expect(reportFileName(run, "csv")).not.toMatch(/[\\/:*?"|]/);
  });
});

describe("certificate in reports", () => {
  const withCert = {
    ...run,
    entries: run.entries.map((e, i) => (i === 0 ? { ...e, outcome: { ...e.outcome, certificate: { id: "c", name: "Acme <staging>", sha256: "ab12cd34".repeat(8) } } } : e)),
  };

  it("adds a certificate column to the CSV, empty for calls without one", () => {
    const [head, first, second] = parseRecords(toCsvReport(withCert).slice(1).trimEnd(), ",");
    const col = head.indexOf("certificate");
    expect(first[col]).toBe("Acme <staging> (ab12cd34)");
    expect(second[col]).toBe("");
  });

  it("names the certificate in the HTML, escaped", () => {
    expect(toHtmlReport(withCert)).toContain("Certificate: Acme &lt;staging&gt; (ab12cd34)");
    expect(toHtmlReport(run)).not.toContain("Certificate:");
  });
});

describe("HTML binary bodies", () => {
  it("prints a note instead of garbled bytes", () => {
    const bin = buildRun({
      id: "r2", request: { ...newRequest(), name: "Img" }, csvName: "a.csv", columns: [], totalRows: 1, options: DEFAULT_BATCH_OPTIONS,
      startedAt: "2026-10-22T10:00:00.000Z", finishedAt: "2026-10-22T10:00:01.000Z", end: "completed", missingPlaceholders: [],
      results: [{ index: 0, vars: {}, failed: false, outcome: { ok: true, request: { method: "GET", url: "https://a.test/i.png", headers: [] }, sentAt: "t",
        response: { status: 200, statusText: "OK", headers: [["Content-Type", "image/png"]], body: "�PNG\0", sizeBytes: 4096, durationMs: 1 } } }],
    });
    const html = toHtmlReport(bin);
    expect(html).toContain("(binary body: 4,096 bytes, image/png)");
    expect(html).not.toContain("PNG\0");
  });
});
