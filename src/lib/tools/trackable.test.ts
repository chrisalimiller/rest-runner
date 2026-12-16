import { describe, expect, it } from "vitest";
import { blockTakesTrack, canAlert, fieldCanTrack, setFieldHistory } from "./trackable";
import { newBlock } from "./tools";
import type { BlockField, ToolBlock } from "./types";

const f = (extra: Partial<BlockField> = {}): BlockField => ({ path: "$.a", label: "A", format: "number", ...extra });
const block = (fields: BlockField[], type: ToolBlock["type"] = "number"): ToolBlock => newBlock(type, 0, { id: "b", fields });

describe("which values may keep history", () => {
  it("a Number, Fields or Table block may; no other block does", () => {
    expect(["number", "fields", "table"].every((t) => blockTakesTrack(t as ToolBlock["type"]))).toBe(true);
    expect(["status", "json", "text", "image", "note", "input", "action"].some((t) => blockTakesTrack(t as ToolBlock["type"]))).toBe(false);
  });

  it("a quantity may, a date, a flag or a link may not", () => {
    for (const format of ["text", "number", "money", "percent", "bytes", "duration"] as const) expect(fieldCanTrack("fields", f({ format }))).toBe(true);
    for (const format of ["date", "relative", "yes-no", "link"] as const) expect(fieldCanTrack("fields", f({ format }))).toBe(false);
  });

  it("a count of a list may, a table or joined text from a list may not, nor a column of another call", () => {
    expect(fieldCanTrack("fields", f({ list: { listId: "l", item: { kind: "count" } } }))).toBe(true);
    expect(fieldCanTrack("fields", f({ list: { listId: "l", item: { kind: "index", index: 0 } } }))).toBe(true);
    expect(fieldCanTrack("fields", f({ list: { listId: "l", item: { kind: "all", join: "," } } }))).toBe(false);
    expect(fieldCanTrack("fields", f({ list: { listId: "l", item: { kind: "rows", columns: [] } } }))).toBe(false);
    expect(fieldCanTrack("table", f({ callId: "c2" }))).toBe(false);
  });
});

describe("canAlert", () => {
  it("is true for a critical or warning rule only", () => {
    expect(canAlert([{ tone: "good" }, { tone: "warning" }])).toBe(true);
    expect(canAlert([{ tone: "critical" }])).toBe(true);
    expect(canAlert([{ tone: "good" }, { tone: "info" }, { tone: "muted" }])).toBe(false);
    expect(canAlert([])).toBe(false);
    expect(canAlert(undefined)).toBe(false);
  });
});

describe("setFieldHistory", () => {
  it("turns history and an alert on, and off, leaving no key behind", () => {
    const on = setFieldHistory(block([f()]), 0, { track: true, alert: true });
    expect(on.fields[0]).toMatchObject({ track: true, alert: true });
    const off = setFieldHistory(on, 0, { track: false, alert: false });
    expect(off.fields[0]).toEqual(f());
    expect(off.fields[0]).not.toHaveProperty("track");
    expect(off.fields[0]).not.toHaveProperty("alert");
  });

  it("turning history off turns the alert off with it, and an alert needs history", () => {
    const on = setFieldHistory(block([f()]), 0, { track: true, alert: true });
    expect(setFieldHistory(on, 0, { track: false, alert: true }).fields[0]).toEqual(f());
    expect(setFieldHistory(block([f()]), 0, { track: false, alert: true }).fields[0]).toEqual(f());
    expect(setFieldHistory(on, 0, { track: true, alert: false }).fields[0]).toEqual(f({ track: true }));
  });

  it("changes only the field asked for", () => {
    const b = block([f({ path: "$.a" }), f({ path: "$.b" })], "fields");
    const next = setFieldHistory(b, 1, { track: true, alert: false });
    expect(next.fields[0]).toBe(b.fields[0]);
    expect(next.fields[1].track).toBe(true);
  });

  it("gives the same block back when nothing changes, or the index is wrong", () => {
    const b = block([f({ track: true })]);
    expect(setFieldHistory(b, 0, { track: true, alert: false })).toBe(b);
    expect(setFieldHistory(block([f()]), 0, { track: false, alert: false }).fields[0]).toEqual(f());
    expect(setFieldHistory(b, 5, { track: false, alert: false })).toBe(b);
  });

  it("will not turn history on where the field may not keep one, and turns it off there", () => {
    const date = block([f({ format: "date" })], "fields");
    expect(setFieldHistory(date, 0, { track: true, alert: false })).toBe(date);
    const stale = block([f({ format: "date", track: true, alert: true })], "fields");
    expect(setFieldHistory(stale, 0, { track: true, alert: true }).fields[0]).toEqual(f({ format: "date" }));
  });
});
