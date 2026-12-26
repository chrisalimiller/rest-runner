import { describe, expect, it } from "vitest";
import { DEFAULT_BATCH_OPTIONS, runBatch, type BatchItemResult } from "./batch";
import { settleBatch } from "./batchRun";
import { newRequest } from "./defaults";
import { buildRun } from "./run";
import type { SendOutcome } from "./types";

const def = { ...newRequest(), url: "https://a.test/{{id}}" };
const rows = [{ id: "1" }, { id: "2" }, { id: "3" }, { id: "4" }];
const one = { ...DEFAULT_BATCH_OPTIONS, concurrency: 1 };
const ok = (url: string): SendOutcome => ({ ok: true, request: { method: "GET", url, headers: [] }, sentAt: "2026-10-22T10:00:00.000Z", response: { status: 200, statusText: "OK", headers: [], body: "", sizeBytes: 0, durationMs: 1 } });

describe("settleBatch", () => {
  it("passes an ordinary end through", async () => {
    const got = await settleBatch(async () => "completed", new AbortController(), () => {});
    expect(got).toEqual({ end: "completed" });
  });

  it("ends the run when something throws, keeping the results so far", async () => {
    const controller = new AbortController();
    const kept: BatchItemResult[] = [];
    const got = await settleBatch(
      async (_signal, onResult) => {
        for (const index of [0, 1]) onResult({ index, vars: rows[index], outcome: ok("https://a.test"), failed: false });
        throw new Error("boom");
      },
      controller,
      (r) => kept.push(r),
    );
    expect(got).toEqual({ end: "cancelled", error: "boom" });
    expect(kept.map((r) => r.index)).toEqual([0, 1]);
    expect(controller.signal.aborted).toBe(true);
  });

  it("fails only the row whose send throws", async () => {
    const kept: BatchItemResult[] = [];
    const got = await settleBatch(
      (signal, onResult) =>
        runBatch(def, rows, one, async (req) => {
          if (req.url.endsWith("/3")) throw new Error("boom");
          return ok(req.url);
        }, onResult, signal),
      new AbortController(),
      (r) => kept.push(r),
    );
    expect(got).toEqual({ end: "completed" });
    expect(kept.map((r) => r.failed)).toEqual([false, false, true, false]);
  });

  it("drops results that arrive after the run has ended", async () => {
    let late = () => {};
    const kept: unknown[] = [];
    await settleBatch(
      async (_signal, onResult) => {
        late = () => onResult({} as BatchItemResult);
        throw "not an Error";
      },
      new AbortController(),
      (r) => kept.push(r),
    );
    late();
    expect(kept).toEqual([]);
  });
});

describe("a run that ended with an error", () => {
  it("says so in its log instead of saying it was stopped by you", () => {
    const run = buildRun({ id: "r", request: def, csvName: "d.csv", csvId: "v1:d", columns: ["id"], totalRows: 4, options: one, startedAt: "a", finishedAt: "b", end: "cancelled", error: "boom", results: [], missingPlaceholders: [] });
    const log = run.log.map((l) => l.message).join("\n");
    expect(run.error).toBe("boom");
    expect(log).toContain("The run ended early because of an unexpected error: boom.");
    expect(log).not.toContain("Stopped by you");
  });
});
