import { describe, expect, it, vi } from "vitest";
import { DEFAULT_BATCH_OPTIONS, runBatch, type BatchItemResult } from "./batch";
import { newRequest } from "./defaults";
import { buildRun, entryNotes, MAX_SAVED_BODY, runStats, statusLabel, withCaptureColumn } from "./run";
import type { PreparedRequest, SendOutcome } from "./types";

const req = { method: "POST" as const, url: "https://a.test/u/1", headers: [] as [string, string][], body: '{"a":1}' };

function ok(status: number, ms: number, body = "{}", contentType = "application/json"): SendOutcome {
  return {
    ok: true,
    request: req,
    sentAt: "2026-10-22T10:00:00.000Z",
    response: { status, statusText: "", headers: [["content-type", contentType]], body, sizeBytes: body.length, durationMs: ms },
  };
}

function err(ms: number): SendOutcome {
  return { ok: false, request: req, sentAt: "2026-10-22T10:00:01.000Z", error: "connection refused", durationMs: ms };
}

const item = (index: number, outcome: SendOutcome, failed: boolean): BatchItemResult => ({ index, vars: { id: String(index + 1) }, outcome, failed });

describe("entryNotes", () => {
  const opts = DEFAULT_BATCH_OPTIONS;
  it("is empty for a clean 200", () => {
    expect(entryNotes(item(0, ok(200, 5), false), opts)).toEqual([]);
  });
  it("explains HTTP errors depending on the setting", () => {
    expect(entryNotes(item(0, ok(500, 5), true), opts)[0]).toMatch(/HTTP 500 counted as a failure/);
    expect(entryNotes(item(0, ok(404, 5), false), { ...opts, httpErrorsFail: false })[0]).toMatch(/not counted/);
  });
  it("explains connection errors", () => {
    expect(entryNotes(item(0, err(3), true), opts)).toEqual(["No response: connection refused. Counted as a failure."]);
    const sentence: SendOutcome = { ok: false, request: req, sentAt: "2026-10-22T10:00:01.000Z", kind: "timeout", error: "The request timed out after 5 minutes.", durationMs: 3 };
    expect(entryNotes(item(0, sentence, true), opts)).toEqual(["No response: The request timed out after 5 minutes. Counted as a failure."]);
  });
  it("flags unfilled placeholders and bad JSON", () => {
    const o = ok(200, 5, "<html>", "application/json; charset=utf-8");
    const withPlaceholder: SendOutcome = { ...o, request: { ...req, headers: [["Authorization", "Bearer {{token}}"]] } };
    const notes = entryNotes(item(0, withPlaceholder, false), opts);
    expect(notes[0]).toMatch(/\{\{token\}\}/);
    expect(notes[1]).toMatch(/does not parse as JSON/);
  });
});

describe("script failures in the run log", () => {
  const scripted = (index: number, stopped?: true): BatchItemResult => ({
    ...item(index, ok(200, 5), !stopped),
    postScript: { tests: [], logs: [], vars: {}, error: "no", stopped, durationMs: 1 },
  });
  const messages = (results: BatchItemResult[]) =>
    buildRun({
      id: "r", request: newRequest(), csvName: "a.csv", columns: [], totalRows: results.length, options: DEFAULT_BATCH_OPTIONS,
      startedAt: "2026-10-22T10:00:00.000Z", finishedAt: "2026-10-22T10:00:01.000Z", end: "cancelled", results, missingPlaceholders: [],
    }).log.map((l) => l.message).filter((m) => m.startsWith("Scripts failed"));

  it("counts a failed script but not one that was stopped", () => {
    expect(messages([scripted(0), scripted(1, true)])).toEqual(["Scripts failed or had failing tests on 1 row."]);
    expect(messages([scripted(0, true)])).toEqual([]);
  });
});

describe("batch send reporting", () => {
  const options = { ...DEFAULT_BATCH_OPTIONS, concurrency: 1 };
  const rows = [{ id: "1" }, { id: "2" }];

  const runRows = async (
    extra: Partial<ReturnType<typeof newRequest>>,
    send = vi.fn<(request: PreparedRequest) => Promise<SendOutcome>>(async () => ok(200, 5)),
    controller = new AbortController(),
    scripts?: Parameters<typeof runBatch>[7],
  ) => {
    const request = { ...newRequest(), url: "https://a.test/u/{{id}}", ...extra };
    const results: BatchItemResult[] = [];
    const end = await runBatch(request, rows, options, send, (r) => results.push(r), controller.signal, {}, scripts);
    return buildRun({
      id: "test", request, csvName: "a.csv", columns: ["id"], totalRows: rows.length, options,
      startedAt: "2026-10-22T10:00:00.000Z", finishedAt: "2026-10-22T10:00:01.000Z",
      end, results, missingPlaceholders: [],
    });
  };

  it("explains preparation failures and excludes unsent rows from the sent tally", async () => {
    const send = vi.fn(async (): Promise<SendOutcome> => ok(200, 5));
    const run = await runRows({ method: "POST", bodyMode: "graphql", body: "{ a }", graphqlVariables: '{"id": {{id}}' }, send);
    expect(send).not.toHaveBeenCalled();
    expect.soft(run.entries.map((entry) => entry.notes)).toEqual([
      ["Not sent: GraphQL variables are not valid JSON."],
      ["Not sent: GraphQL variables are not valid JSON."],
    ]);
    expect.soft(run.log.at(-2)?.message).not.toBe("All rows were sent.");
    expect.soft(run.log.at(-1)?.message).toBe("Finished: 0 of 2 sent, 0 passed, 2 failed.");
  });

  it("counts a Stop during the last row's script as a Stop after all rows were sent", async () => {
    const controller = new AbortController();
    const send = vi.fn(async (): Promise<SendOutcome> => ok(200, 5));
    const run = await runRows({ postScript: "run" }, send, controller, { runner: async (_code, ctx) => {
      const output = { tests: [], logs: [], vars: ctx.vars, durationMs: 1 };
      if (ctx.iteration !== 1) return output;
      controller.abort();
      return { ...output, error: "Stopped before it finished", stopped: true };
    } });
    expect(send).toHaveBeenCalledTimes(2);
    expect(run.log.slice(-2).map((line) => line.message)).toEqual([
      "Stopped by you after all rows were sent.",
      "Finished: 2 of 2 sent, 2 passed, 0 failed.",
    ]);
  });

  it("names encoded and plain placeholders recorded by the send", async () => {
    const send = vi.fn(async (prepared: PreparedRequest): Promise<SendOutcome> => ({
      ...ok(200, 5), request: prepared,
    }));
    const run = await runRows({
      url: "https://a.test/{{plain}}/{{id}}",
      params: [{ id: "p", key: "q", value: "{{encoded}}", enabled: true }],
    }, send);
    expect(run.entries[0].outcome).toMatchObject({ ok: true, unfilledPlaceholders: ["plain", "encoded"] });
    expect(run.entries[0].notes).toEqual(["Placeholders with no value were sent as written: {{plain}}, {{encoded}}."]);
  });
});

describe("buildRun and runStats", () => {
  const results = [item(2, ok(200, 30), false), item(0, ok(200, 10), false), item(1, err(20), true)];
  const run = buildRun({
    id: "r1",
    request: { ...newRequest(), name: "Create user", method: "POST", url: "https://a.test/u/{{id}}" },
    csvName: "users.csv",
    columns: ["id"],
    totalRows: 5,
    options: DEFAULT_BATCH_OPTIONS,
    startedAt: "2026-10-22T10:00:00.000Z",
    finishedAt: "2026-10-22T10:00:02.500Z",
    end: "cancelled",
    results,
    missingPlaceholders: ["token"],
  });

  it("sorts entries by row and counts results", () => {
    expect(run.entries.map((e) => e.index)).toEqual([0, 1, 2]);
    expect([run.completed, run.passed, run.failed]).toEqual([3, 2, 1]);
  });

  it("writes a run log", () => {
    const text = run.log.map((l) => l.message).join("\n");
    expect(text).toMatch(/Started POST https:\/\/a.test\/u\/\{\{id\}\} with 5 rows from users.csv/);
    expect(text).toMatch(/No CSV column or environment variable for \{\{token\}\}/);
    expect(text).toMatch(/No environment selected/);
    expect(text).toMatch(/First failure on row 2 \(Error\)/);
    expect(text).toMatch(/Stopped by you/);
    expect(text).toMatch(/3 of 5 sent, 2 passed, 1 failed/);
  });

  it("labels a re-run and leaves ordinary runs without rerunOf", () => {
    expect("rerunOf" in run).toBe(false);
    const re = buildRun({ ...run, missingPlaceholders: [], id: "r2", totalRows: 1, results: [item(1, ok(200, 5), false)], end: "completed", rerunOf: "r1" });
    expect(re.rerunOf).toBe("r1");
    expect(re.entries.map((e) => e.index)).toEqual([1]);
    expect(re.log[0].message).toMatch(/Re-run of the 1 failed row/);
  });

  it("computes stats", () => {
    const st = runStats(run);
    expect(st).toMatchObject({ completed: 3, passed: 2, failed: 1, connectionErrors: 1, notRun: 2, minMs: 10, avgMs: 20, maxMs: 30, p50Ms: 20, wallMs: 2500 });
    expect(st.statusCounts).toEqual([
      ["200", 2],
      ["Error", 1],
    ]);
  });

  it("counts only recorded preparation failures as not sent in a stopped run", () => {
    const stopped = buildRun({
      ...run, missingPlaceholders: [], totalRows: 5, end: "cancelled",
      results: [results[0], { ...item(1, err(0), true), sent: false }],
    });
    expect(runStats(stopped)).toMatchObject({ sent: 1, notSent: 1, completed: 2, notRun: 3 });
  });

  it("cuts very large bodies and says so", () => {
    const big = "x".repeat(MAX_SAVED_BODY + 10);
    const r = buildRun({ ...run, request: run.request, results: [item(0, ok(200, 1, big, "text/plain"), false)], missingPlaceholders: [] });
    const saved = r.entries[0].outcome;
    expect(saved.ok && saved.response.body.length).toBe(MAX_SAVED_BODY);
    expect(r.entries[0].notes.join(" ")).toMatch(/only the first/);
  });

  it("labels unsent rows as Not sent separately from Error and keeps legacy rows as Error", () => {
    expect.soft(statusLabel(err(5), false)).toBe("Not sent");
    expect.soft(statusLabel(err(5), true)).toBe("Error");
    expect.soft(statusLabel(err(5))).toBe("Error");
    expect.soft(statusLabel(ok(200, 5), false)).toBe("Not sent");
    expect.soft(statusLabel(ok(200, 5))).toBe("200");

    const mixed = buildRun({
      id: "r-mixed",
      request: run.request,
      csvName: "users.csv",
      columns: ["id"],
      totalRows: 4,
      options: DEFAULT_BATCH_OPTIONS,
      startedAt: "2026-10-22T10:00:00.000Z",
      finishedAt: "2026-10-22T10:00:01.000Z",
      end: "completed",
      results: [
        item(0, ok(200, 10), false),
        { ...item(1, err(0), true), sent: false },
        item(2, err(20), true),
        item(3, ok(200, 15), false),
      ],
      missingPlaceholders: [],
    });

    const st = runStats(mixed);
    expect.soft(st.statusCounts).toEqual([
      ["200", 2],
      ["Error", 1],
      ["Not sent", 1],
    ]);
    expect.soft(mixed.log.map((l) => l.message).join("\n")).toMatch(/First failure on row 2 \(Not sent\)/);
  });
});

describe("withCaptureColumn", () => {
  const made = (rules: { id: string; label: string; path: string }[]) => {
    const long = JSON.stringify({ pad: "x".repeat(MAX_SAVED_BODY), name: "Ada" });
    const results = [item(0, ok(200, 1, long), false), item(1, ok(200, 1, '{"name":"Grace","token":"s3cret-value"}'), false), item(2, err(1), true)];
    const run = buildRun({ id: "r", request: newRequest(), csvName: "a.csv", columns: ["id"], totalRows: 3, options: DEFAULT_BATCH_OPTIONS, startedAt: "", finishedAt: "", end: "completed", results, captureRules: rules, missingPlaceholders: [] });
    return { run, responses: new Map(results.map((r) => [r.index, r.outcome])) };
  };
  const rule = { id: "n", label: "Name", path: "$.name" };

  it("reads the column from the whole answers, not the cut saved ones", () => {
    const { run, responses } = made([]);
    const out = withCaptureColumn(run, rule, responses);
    expect(out.capture?.columns.map((c) => c.label)).toEqual(["Name"]);
    expect(out.entries.map((e) => e.captures)).toEqual([[{ status: "ok", value: "Ada" }], [{ status: "ok", value: "Grace" }], [{ status: "no-response" }]]);
  });

  it("keeps the earlier columns, masks secrets and adds a column only once", () => {
    const { run, responses } = made([rule]);
    const out = withCaptureColumn(run, { id: "t", label: "Token", path: "$.token" }, responses, () => ["s3cret-value"]);
    expect(out.capture?.columns.map((c) => c.label)).toEqual(["Name", "Token"]);
    expect(out.entries[1].captures?.[0]).toEqual({ status: "ok", value: "Grace" });
    expect(out.entries[1].captures?.[1]).toMatchObject({ redacted: true });
    expect(withCaptureColumn(out, rule, responses)).toBe(out);
  });
});
