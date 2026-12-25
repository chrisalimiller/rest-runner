import { describe, expect, it } from "vitest";
import { newRequest } from "./defaults";
import { cleanHistory, fitHistory, historyLabel, historyOutcome, historyPreview, MAX_HISTORY_BODY, responseNotKept } from "./history";
import type { HistoryEntry } from "./types";

const now = new Date("2026-10-22T14:00:00");
function entry(p: Partial<HistoryEntry> = {}): HistoryEntry {
  return { id: "h1", method: "GET", url: "http://x/a", status: 200, sentAt: "2026-10-22T13:41:00", def: newRequest(), ...p };
}
const response = { status: 201, statusText: "Created", headers: [] as [string, string][], body: "{}", sizeBytes: 2, durationMs: 142 };

describe("historyOutcome", () => {
  it("restores the optional preparation failure marker without changing older entries", () => {
    const failure = entry({ status: null, error: "Invalid request" });
    const [marked, legacy, malformed] = cleanHistory([
      { ...failure, notSent: true }, failure, { ...failure, notSent: "true" },
    ]);
    expect(historyOutcome(marked)).toMatchObject({ ok: false, kind: "invalid", error: "Invalid request" });
    expect(historyOutcome(legacy)).not.toHaveProperty("kind");
    expect(historyOutcome(malformed)).not.toHaveProperty("kind");
  });

  it("restores recorded unfilled names even when only the response status was kept", () => {
    const [recorded, legacy, malformed] = cleanHistory([
      { ...entry(), unfilledPlaceholders: ["id"] }, entry(), { ...entry(), unfilledPlaceholders: ["id", 123] },
    ]);
    expect(historyOutcome(recorded)).toHaveProperty("unfilledPlaceholders", ["id"]);
    expect(historyOutcome(legacy)).not.toHaveProperty("unfilledPlaceholders");
    expect(historyOutcome(malformed)).not.toHaveProperty("unfilledPlaceholders");
  });
  it("shows the kept response", () => {
    const o = historyOutcome(entry({ response }));
    expect(o.ok && o.response.status).toBe(201);
  });
  it("shows the error of a failed send", () => {
    const o = historyOutcome(entry({ status: null, error: "refused", durationMs: 9 }));
    expect(o.ok).toBe(false);
    expect(!o.ok && o.error).toBe("refused");
  });
  it("still shows the status of an older entry with no response", () => {
    const h = entry({ status: 404 });
    const o = historyOutcome(h);
    expect(o.ok && o.response.status).toBe(404);
    expect(responseNotKept(h)).toBe(true);
  });
  it("gives a failed send with no error text a reason", () => {
    const o = historyOutcome(entry({ status: null }));
    expect(!o.ok && o.error).toMatch(/No response/);
  });
});

describe("historyLabel", () => {
  it("labels a confirmed preparation failure as not sent", () => {
    expect(historyLabel(entry({ status: null, notSent: true, durationMs: 0 }), now)).toBe("Not sent");
  });
  it("names the time and duration", () => {
    expect(historyLabel(entry({ response, durationMs: 142 }), now)).toBe("Sent 19m ago · 142 ms");
  });
  it("says when the response was not kept", () => {
    expect(historyLabel(entry(), now)).toBe("Sent 19m ago · response not kept");
  });
  it("says what the retention record says was left out", () => {
    const label = (bodyCut: boolean, binaryOmitted: boolean) => historyLabel(entry({ response, retention: { bodyCut, binaryOmitted } }), now);
    expect(label(true, false)).toBe("Sent 19m ago · body cut to 32 KB");
    expect(label(false, true)).toBe("Sent 19m ago · binary data not kept");
    expect(label(true, true)).toBe("Sent 19m ago · body cut to 32 KB · binary data not kept");
    expect(label(false, false)).toBe("Sent 19m ago");
  });
  it("trusts the retention record over the size", () => {
    const h = entry({ response: { ...response, sizeBytes: 40_000 }, retention: { bodyCut: false, binaryOmitted: false } });
    expect(historyLabel(h, now)).toBe("Sent 19m ago");
  });
  it("claims a cut on an older entry only when the kept body is full and shorter than what came back", () => {
    const label = (body: string, sizeBytes: number) => historyLabel(entry({ response: { ...response, body, sizeBytes } }), now);
    const full = "a".repeat(MAX_HISTORY_BODY);
    expect(label(full, 40_000)).toBe("Sent 19m ago · body cut to 32 KB");
    expect(label(full, MAX_HISTORY_BODY)).toBe("Sent 19m ago");
    expect(label("é".repeat(MAX_HISTORY_BODY), MAX_HISTORY_BODY * 2)).toBe("Sent 19m ago");
    expect(label("{}", 40_000)).toBe("Sent 19m ago");
  });
  it("does not mention retention once the response was dropped to fit", () => {
    expect(historyLabel(entry({ retention: { bodyCut: true, binaryOmitted: true } }), now)).toBe("Sent 19m ago · response not kept");
  });
});

describe("historyPreview", () => {
  const bytes = (t: string) => new TextEncoder().encode(t).length;
  const preview = (body: string, extra: object = {}) => historyPreview({ ...response, body, sizeBytes: bytes(body), ...extra });

  it("keeps a body of exactly 32 KiB whole", () => {
    const body = "a".repeat(MAX_HISTORY_BODY);
    expect(preview(body)).toEqual({ response: { ...response, body, sizeBytes: MAX_HISTORY_BODY }, retention: { bodyCut: false, binaryOmitted: false } });
  });
  it("counts UTF-8 bytes, not characters", () => {
    const out = preview("é".repeat(20_000));
    expect(out.response.body).toBe("é".repeat(16_384));
    expect(out.response.sizeBytes).toBe(40_000);
    expect(out.retention.bodyCut).toBe(true);
  });
  it("does not split a character at the limit", () => {
    const head = "a".repeat(MAX_HISTORY_BODY - 2);
    const out = preview(`${head}😀tail`);
    expect(out.response.body).toBe(head);
    expect(out.retention.bodyCut).toBe(true);
  });
  it("leaves out original bytes and records it", () => {
    const out = preview("PNG", { bodyBase64: "UE5H" });
    expect(out.response).not.toHaveProperty("bodyBase64");
    expect(out.response.body).toBe("PNG");
    expect(out.retention).toEqual({ bodyCut: false, binaryOmitted: true });
  });
});

describe("fitHistory", () => {
  const list = [entry({ id: "new", response }), entry({ id: "mid", response }), entry({ id: "old", response })];
  it("keeps the list when it fits", () => {
    expect(fitHistory(list, () => true)).toBe(list);
  });
  it("drops responses from the oldest entries first", () => {
    const fits = (h: HistoryEntry[]) => h.filter((x) => x.response).length <= 1;
    const out = fitHistory(list, fits)!;
    expect(out.map((h) => !!h.response)).toEqual([true, false, false]);
    expect(out.map((h) => h.id)).toEqual(["new", "mid", "old"]);
  });
  it("returns null when nothing fits", () => {
    expect(fitHistory(list, () => false)).toBeNull();
  });
});

describe("cleanHistory", () => {
  it("drops broken entries and keeps good ones", () => {
    const good = { id: "h1", method: "GET", url: "u", status: 200, sentAt: "2026-01-01T00:00:00Z", def: { id: "r", url: "u", method: "GET", params: [], headers: [] } };
    expect(cleanHistory(null)).toEqual([]);
    expect(cleanHistory({})).toEqual([]);
    const out = cleanHistory([null, 5, { id: "x" }, good, { ...good, id: "h2", response: "bad", status: "?" }]);
    expect(out.map((h) => h.id)).toEqual(["h1", "h2"]);
    expect(out[0].def.formBody).toHaveLength(1);
    expect(out[1].response).toBeUndefined();
    expect(out[1].status).toBeNull();
  });
  it("keeps a well-formed retention record and drops a broken one", () => {
    const retention = { bodyCut: true, binaryOmitted: false };
    const out = cleanHistory([entry({ retention }), { ...entry(), retention: "yes" }, { ...entry(), retention: { bodyCut: true } }]);
    expect(out.map((h) => h.retention)).toEqual([retention, undefined, undefined]);
  });
});
