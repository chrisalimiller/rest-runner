import { describe, expect, it, vi } from "vitest";
import { DEFAULT_BATCH_OPTIONS, runBatch, buildRerunInput, type BatchItemResult } from "./batch";
import type { CaptureRule } from "./capture";
import { newRequest } from "./defaults";
import { toCsvReport, toHtmlReport } from "./report";
import { buildRun, MAX_SAVED_BODY, summaryOf, type Run } from "./run";
import { redactRunForStorage } from "./redactStorage";
import type { SendOutcome } from "./types";

const req = { method: "GET" as const, url: "https://a.test/accounts/1", headers: [] as [string, string][], body: undefined };
function ok(body: string, status = 200): SendOutcome {
  return { ok: true, request: req, sentAt: "2026-10-22T10:00:00.000Z", response: { status, statusText: "", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 5 } };
}
const down: SendOutcome = { ok: false, request: req, sentAt: "2026-10-22T10:00:01.000Z", error: "connection refused", durationMs: 3 };
const item = (index: number, outcome: SendOutcome, failed = false): BatchItemResult => ({ index, vars: { id: String(index + 1) }, outcome, failed });
const rule = (id: string, label: string, path: string): CaptureRule => ({ id, label, path });

function build(results: BatchItemResult[], rules: CaptureRule[], extra: { secrets?: string[]; rerunOf?: string } = {}): Run {
  return buildRun({
    id: "r1",
    request: { ...newRequest(), name: "Get account", url: "https://a.test/accounts/{{id}}" },
    csvName: "ids.csv",
    columns: ["id"],
    totalRows: results.length,
    options: DEFAULT_BATCH_OPTIONS,
    startedAt: "2026-10-22T10:00:00.000Z",
    finishedAt: "2026-10-22T10:00:02.000Z",
    end: "completed",
    results,
    missingPlaceholders: [],
    captureRules: rules,
    captureSecrets: extra.secrets,
    rerunOf: extra.rerunOf,
  });
}

describe("Requests capture in buildRun", () => {
  it("captures from the live body even when the saved body is cut, and survives a reload", () => {
    const body = JSON.stringify({ pad: "p".repeat(MAX_SAVED_BODY + 100), status: "late" });
    const run = build([item(0, ok(body))], [rule("s", "Account status", "$.status")]);
    const saved = run.entries[0].outcome;
    expect(saved.ok && saved.response.body.length).toBe(MAX_SAVED_BODY);
    const reopened = structuredClone(run);
    expect(reopened.entries[0].captures).toEqual([{ status: "ok", value: "late" }]);
    expect(reopened.capture?.columns).toEqual([{ ruleId: "s", label: "Account status", path: "$.status" }]);
  });

  it("records no response, a missing field and a failed call without changing the verdict", () => {
    const run = build([item(0, ok('{"status":"open"}', 500), true), item(1, down, true), item(2, ok("{}"))], [rule("s", "Status", "$.status")]);
    expect(run.entries.map((e) => e.captures![0].status)).toEqual(["ok", "no-response", "missing"]);
    expect(run.entries.map((e) => e.failed)).toEqual([true, true, false]);
    expect(run.failed).toBe(2);
  });

  it("adds nothing for a run without rules, and summaries drop the columns", () => {
    const run = build([item(0, ok("{}"))], []);
    expect("capture" in run).toBe(false);
    expect("captures" in run.entries[0]).toBe(false);
    expect("capture" in summaryOf(build([item(0, ok("{}"))], [rule("s", "S", "$.a")]))).toBe(false);
  });

  it("keeps the rules of a failed-row rerun and the original row numbers", () => {
    const first = [item(0, ok('{"s":1}')), item(1, down, true), item(2, ok('{"s":3}'), false)];
    const again = buildRerunInput(first);
    expect(again.indices).toEqual([1]);
    const rerun = build([item(1, ok('{"s":2}'))], [rule("s", "S", "$.s")], { rerunOf: "r0" });
    expect(rerun.entries[0].index).toBe(1);
    expect(rerun.entries[0].captures).toEqual([{ status: "ok", value: 2 }]);
  });

  it("captures both rows from their responses without sending anything extra", async () => {
    const send = vi.fn(async () => ok('{"s":1}'));
    const results: BatchItemResult[] = [];
    await runBatch({ ...newRequest(), url: "https://a.test/{{id}}" }, [{ id: "1" }, { id: "2" }], DEFAULT_BATCH_OPTIONS, send, (r) => results.push(r), new AbortController().signal);
    const run = build(results, [rule("s", "S", "$.s")]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(run.entries.map((e) => e.captures)).toEqual([[{ status: "ok", value: 1 }], [{ status: "ok", value: 1 }]]);
  });
});

describe("Requests capture reports", () => {
  const rules = [rule("n", "N", "$.n"), rule("e", "E", "$.e"), rule("s", "S", "$.s"), rule("m", "M", "$.m")];
  const run = build([item(0, ok('{"n":null,"e":"","s":"null"}')), item(1, down, true)], rules);

  it("appends value and status columns to the CSV, after the existing columns", () => {
    const lines = toCsvReport(run).replace(/^\uFEFF/, "").split("\r\n");
    expect(lines[0].endsWith(",var:id,N,N status,E,E status,S,S status,M,M status")).toBe(true);
    expect(lines[1].endsWith(",1,,null,,ok,null,ok,,missing")).toBe(true);
    expect(lines[2].endsWith(",2,,no-response,,no-response,,no-response,,no-response")).toBe(true);
  });

  it("adds a captured values table to the HTML and escapes it", () => {
    const evil = build([item(0, ok('{"x":"<script>alert(1)</script>"}'))], [rule("x", "<b>X</b>", "$.x")]);
    const html = toHtmlReport(evil);
    expect(html).toContain("<h2>Captured values</h2>");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;b&gt;X&lt;/b&gt;");
  });

  it("guards formulas in values and column names", () => {
    const r = build([item(0, ok('{"x":"=HYPERLINK(\\"http://e\\")","n":-5}'))], [rule("x", "@cmd", "$.x"), rule("n", "Num", "$.n")]);
    const lines = toCsvReport(r).replace(/^\uFEFF/, "").split("\r\n");
    expect(lines[0]).toContain(",'@cmd,");
    expect(lines[1]).toContain("'=HYPERLINK");
    expect(lines[1]).toContain(",-5,ok");
  });

  it("leaves a run without captures exactly as it was", () => {
    const plain = build([item(0, ok('{"a":1}'))], []);
    expect(toHtmlReport(plain)).not.toContain("Captured values");
    expect(toCsvReport(plain).split("\r\n")[0].endsWith(",script_log,var:id")).toBe(true);
  });

  it("masks secrets in values at capture time, in storage and in exports", () => {
    const secret = "tok-123456";
    const r = build([item(0, ok(JSON.stringify({ t: `x${secret}`, n: 424242 })))], [rule("t", "T", "$.t"), rule("n", "N", "$.n")], { secrets: [secret, "424242"] });
    expect(JSON.stringify(r.entries[0].captures)).not.toContain(secret);
    expect(JSON.stringify(r.entries[0].captures)).not.toContain("424242");
    const stored = redactRunForStorage(r, [secret, "ok"]);
    expect(stored.entries[0].captures![0].status).toBe("ok");
    expect(toCsvReport(r, { secrets: [secret] })).not.toContain(secret);
    expect(toHtmlReport(r, { secrets: [secret] })).not.toContain(secret);
  });

  it("stores the expected capture columns in the run snapshot", () => {
    expect(build([item(0, ok("{}"))], rules).capture?.columns).toEqual([
      { ruleId: "n", label: "N", path: "$.n" },
      { ruleId: "e", label: "E", path: "$.e" },
      { ruleId: "s", label: "S", path: "$.s" },
      { ruleId: "m", label: "M", path: "$.m" },
    ]);
  });
});
