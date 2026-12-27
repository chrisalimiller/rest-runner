import { describe, expect, it } from "vitest";
import { savedSuite } from "./savedTestHelper";
import { importSuitesFile, toSuitesFile } from "./suiteFile";
import { newAssertion, newSuite, newTestCase } from "./suites";
import { buildTestRun } from "./testRun";
import { parseRecords } from "../csv";
import { CALL_COLUMNS } from "../reportCsv";
import { failureCheckLabel, failureCheckNames, groupFailures, toTestCsvReport, toTestHtmlReport } from "./testReport";
import type { CaseResult } from "./types";
import { evaluateAssertion } from "./assertions";
import { clearReportCheck, matchesReportSelection, reportSelection, toggleReportCase, type ReportSelection } from "./reportSelection";

const suite = { ...newSuite("Smoke <tests>"), cases: [newTestCase()] };
suite.cases[0].name = "Get user";

const result = (passed: boolean, iteration: number): CaseResult => ({
  iteration,
  rowIndex: iteration,
  repeatIndex: 0,
  caseId: suite.cases[0].id,
  caseName: "Get user",
  caseIndex: 0,
  vars: { id: String(iteration + 1) },
  outcome: {
    ok: true,
    sentAt: "2026-01-01T00:00:00.000Z",
    request: { method: "GET", url: `https://x/users/${iteration + 1}`, headers: [["Accept", "application/json"]] },
    response: { status: passed ? 200 : 404, statusText: "", headers: [], body: '{"id":1}', sizeBytes: 8, durationMs: 12 },
  },
  postScript: { tests: [], logs: ["hello, \"world\""], vars: {}, durationMs: 1 },
  checks: [{ name: "Status code equals 200", passed, message: passed ? "Got 200" : "Got 404", source: "assertion" }],
  passed,
  notes: [],
  startedAt: "2026-01-01T00:00:00.000Z",
  durationMs: 15,
});

const run = buildTestRun({
  id: "r",
  suite,
  csvName: "users.csv",
  columns: ["id"],
  iterations: 2,
  startedAt: "2026-01-01T00:00:00.000Z",
  finishedAt: "2026-01-01T00:00:02.000Z",
  end: "completed",
  results: [result(true, 0), result(false, 1)],
});

describe("test reports", () => {
  it("writes one CSV line per case result with checks, script output and CSV values", () => {
    const csv = toTestCsvReport(run);
    const lines = csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0].split(",").slice(0, 6)).toEqual(["iteration", "csv_row", "repeat", "case_number", "case", "result"]);
    expect(lines[0].endsWith("var:id")).toBe(true);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toContain("FAIL");
    expect(lines[2]).toContain("Status code equals 200: Got 404");
    expect(csv).toContain('"[post] hello, ""world"""');
    const [head] = parseRecords(csv.slice(1).trimEnd(), ",");
    const at = head.indexOf("started_at");
    expect(head.slice(at + 1, at + 1 + CALL_COLUMNS.length)).toEqual([...CALL_COLUMNS]);
    expect(head).toContain("status_text");
    expect(head).toContain("response_size_bytes");
  });

  it("writes a self-contained HTML report with escaped names", () => {
    const html = toTestHtmlReport(run);
    expect(html).toContain("Smoke &lt;tests&gt;");
    expect(html).not.toContain("Smoke <tests>");
    expect(html).toContain("1 / 2");
    expect((html.match(/<details class="call/g) ?? []).length).toBe(2);
  });
});

it("exports a stopped script as a note and keeps real script errors", () => {
  const script = { tests: [], logs: [], vars: {}, durationMs: 1 };
  const scripted: typeof run = { ...run, results: [
    { ...run.results[0], postScript: { ...script, error: "Stopped before it finished", stopped: true } },
    { ...run.results[1], postScript: { ...script, error: "Script timed out" } },
  ] };
  const html = toTestHtmlReport(scripted);
  const csv = toTestCsvReport(scripted);
  expect.soft(html).toContain('<p class="muted">Stopped before it finished</p>');
  expect.soft(html).toContain('<p class="status bad">Error: Script timed out</p>');
  expect.soft(csv).toContain("[post] Stopped before it finished");
  expect.soft(csv).toContain("[post] ERROR Script timed out");
});

it("guards untrusted case names, notes and variables in CSV", () => {
  const modified = { ...run, results: run.results.map((r) => ({ ...r, caseName: "=case", notes: ["+1+2"], vars: { id: "\t@x" } })) };
  const [head, row] = parseRecords(toTestCsvReport(modified).slice(1).trimEnd(), ",");
  expect(row[head.indexOf("case")]).toBe("'=case");
  expect(row[head.indexOf("notes")]).toBe("'+1+2");
  expect(row[head.indexOf("var:id")]).toBe("'\t@x");
});

describe("suite files", () => {
  it("round-trips suites and merges by id", () => {
    const none = { suites: [], collections: [] };
    const a = savedSuite({ ...newSuite("A"), cases: [{ ...newTestCase(), assertions: [newAssertion({ source: "time", op: "lt", expected: "300" })] }] });
    const text = toSuitesFile([a], []);
    const first = importSuitesFile(text, none);
    expect(first.added).toBe(1);
    expect(first.suites[0].cases[0].assertions[0]).toMatchObject({ source: "time", op: "lt", expected: "300" });
    const again = importSuitesFile(text, first);
    expect([again.added, again.replaced, again.suites.length]).toEqual([0, 1, 1]);
  });

  it("rejects other files", () => {
    expect(() => importSuitesFile('{"app":"rest-runner","version":1}', { suites: [], collections: [] })).toThrow(/not a REST Runner test suites file/);
    expect(() => importSuitesFile("nope", { suites: [], collections: [] })).toThrow(/not valid JSON/);
  });
});

describe("groupFailures", () => {
  it("clears a positional check when the report case is removed or changed", () => {
    const bodyOk = newAssertion({ source: "body", op: "contains", expected: "ok" });
    const cases = [
      { ...newTestCase(), name: "Get user", assertions: [bodyOk] },
      { ...newTestCase(), name: "Health", assertions: [newAssertion(), bodyOk] },
      { ...newTestCase(), name: "List orders", assertions: [newAssertion({ source: "time", op: "lt", expected: "1" })] },
    ];
    const results = [0, 1, 2].flatMap((row) => cases.map((tc, caseIndex) => {
      const r = result(true, row);
      if (!r.outcome?.ok) throw new Error("Missing fixture response");
      const response = r.outcome.response;
      const checks = tc.assertions.map((a) => evaluateAssertion(a, response, r.vars));
      return { ...r, caseId: tc.id, caseName: tc.name, caseIndex, checks, passed: checks.every((c) => c.passed) };
    }));
    const group = groupFailures(results, cases).find((g) => g.caseName === "Get user")!;
    expect(group).toMatchObject({ checkFilter: "Assertion 1", checkName: "Body contains ok" });

    const selected = reportSelection(group.caseId, group.checkFilter);
    const shown = (selection: ReportSelection) => results
      .filter((r) => matchesReportSelection(r, selection))
      .map((r) => r.caseName);
    expect(shown(selected)).toEqual(Array(3).fill("Get user"));
    expect(shown(toggleReportCase(selected, group.caseId))).toEqual(results.map((r) => r.caseName));
    const changedCase = toggleReportCase(selected, cases[2].id);
    expect(changedCase?.check).toBeUndefined();
    expect(shown(changedCase)).toEqual(Array(3).fill("List orders"));
    expect(clearReportCheck(selected)).toEqual(reportSelection(group.caseId));
    expect(reportSelection(undefined, group.checkFilter)).toBeNull();
  });

  it("recovers assertion identity and its template from a saved run with resolved check names", () => {
    const assertion = newAssertion({ source: "json", property: "$.id", expected: "{{id}}" });
    const twin = newAssertion({ ...assertion, id: "another-assertion" });
    const cases = [
      { ...newTestCase(), name: "First case", assertions: [newAssertion({ enabled: false }), assertion, twin] },
      { ...newTestCase(), name: "Second case", assertions: [assertion] },
    ];
    const results = ["Ada", "Grace", "Linus"].flatMap((id, row) => cases.map((tc) => {
      const r = result(false, row);
      if (!r.outcome?.ok) throw new Error("Missing fixture response");
      const response = r.outcome.response;
      const checks = tc.assertions.filter((a) => a.enabled).map((a) => evaluateAssertion(a, response, { id }));
      if (tc === cases[0] && row > 0) checks[1].passed = true;
      return { ...r, caseId: tc.id, caseName: tc.name, checks };
    }));
    const saved = JSON.parse(JSON.stringify({ ...run, suite: { ...suite, cases }, results })) as typeof run;
    expect(saved.results[0].checks[0]).toMatchObject({ name: "JSON path $.id equals Ada", passed: false });
    const groups = groupFailures(saved.results, saved.suite.cases);
    expect(groups.map(({ caseName, checkName, rows }) => ({ caseName, checkName, rows }))).toEqual([
      { caseName: "First case", checkName: "JSON path $.id equals {{id}}", rows: [0, 1, 2] },
      { caseName: "Second case", checkName: "JSON path $.id equals {{id}}", rows: [0, 1, 2] },
      { caseName: "First case", checkName: "JSON path $.id equals {{id}}", rows: [0] },
    ]);
    for (const group of groups) {
      expect(failureCheckLabel(saved, group.caseId, group.checkFilter)).toEqual({
        caseName: group.caseName,
        checkName: group.checkName,
      });
      const matchedRows = saved.results
        .filter((r) => r.caseId === group.caseId && failureCheckNames(r).includes(group.checkFilter))
        .map((r) => r.rowIndex);
      expect(matchedRows).toEqual(group.rows);
    }
  });

  const timed = (row: number, caseId: string, ms: number, over = true): CaseResult => ({
    ...result(!over, row),
    caseId,
    caseName: caseId === "a" ? "Get ticket" : "Create ticket",
    rowIndex: row,
    checks: [{ name: "Response time < 250 ms", passed: !over, message: `Got ${ms}`, source: "assertion" }],
  });

  it("groups by case and check, with rows ascending and the worst value", () => {
    const groups = groupFailures([timed(5, "a", 300), timed(1, "a", 371), timed(3, "a", 260), timed(2, "a", 100, false), timed(0, "b", 999)]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ caseId: "a", checkName: "Response time < 250 ms", rows: [1, 3, 5], count: 3, worstActual: "371 ms" });
    expect(groups[1]).toMatchObject({ caseId: "b", rows: [0], count: 1 });
  });

  it("sorts by count, most first", () => {
    const groups = groupFailures([timed(0, "b", 300), timed(0, "a", 300), timed(1, "a", 300)]);
    expect(groups.map((g) => g.caseId)).toEqual(["a", "b"]);
  });

  it("keeps different checks of one case apart and ignores passes", () => {
    const r = result(false, 0);
    r.checks = [
      { name: "Status code equals 200", passed: false, message: "Got 404", source: "assertion" },
      { name: "Body contains id", passed: false, message: 'Got "x"', source: "assertion" },
      { name: "Fine", passed: true, source: "assertion" },
    ];
    expect(groupFailures([r, result(true, 1)]).map((g) => g.checkName)).toEqual(["Status code equals 200", "Body contains id"]);
  });

  it("covers a case that failed without a check", () => {
    const noResponse: CaseResult = { ...result(false, 0), checks: [], outcome: { ok: false, error: "timeout", durationMs: 5, sentAt: "x", request: { method: "GET", url: "u", headers: [] } } };
    const notSent: CaseResult = { ...result(false, 1), checks: [], outcome: undefined };
    const groups = groupFailures([noResponse, notSent]);
    expect(groups.map((g) => g.checkName).sort()).toEqual(["No response", "Not sent"]);
    expect(groups.find((g) => g.checkName === "No response")?.worstActual).toBe("timeout");
    expect(failureCheckLabel({ ...run, results: [noResponse, notSent] }, noResponse.caseId, "No response"))
      .toEqual({ caseName: "Get user", checkName: "No response" });
    expect(failureCheckNames(noResponse)).toEqual(["No response"]);
  });

  it("looks up script failures by their source and name", () => {
    const pre = { ...result(false, 0), checks: [{ name: "Validate user", passed: false, source: "pre-script" as const }] };
    const post = { ...result(false, 1), checks: [{ name: "Validate user", passed: false, source: "post-script" as const }] };
    const scriptRun = { ...run, results: [pre, post] };
    const groups = groupFailures(scriptRun.results, scriptRun.suite.cases);
    expect(groups.map((group) => group.checkFilter)).toEqual([
      "Pre-request script · Validate user",
      "Post-response script · Validate user",
    ]);
    for (const [index, group] of groups.entries()) {
      expect(failureCheckLabel(scriptRun, group.caseId, group.checkFilter))
        .toEqual({ caseName: "Get user", checkName: "Validate user" });
      expect(scriptRun.results.filter((row) => failureCheckNames(row).includes(group.checkFilter)))
        .toEqual([scriptRun.results[index]]);
    }
  });

  it("uses the iteration when there is no CSV", () => {
    const r = { ...timed(0, "a", 300), rowIndex: null, iteration: 4 };
    expect(groupFailures([r])[0].rows).toEqual([4]);
  });
});
