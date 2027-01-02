import { describe, expect, it } from "vitest";
import type { ResponseResult } from "../types";
import { connectSuggestion } from "./builder";
import { listSourceOf } from "./chartSpec";
import { newBlock, newCall, newTool } from "./tools";
import { suggestViews, suggestionsForCall, TOP_SUGGESTIONS, type Suggestion } from "./suggest";
import type { CallResult } from "./types";

function response(body: string, contentType = "application/json", extra: Partial<ResponseResult> = {}): ResponseResult {
  return { status: 200, statusText: "OK", headers: contentType ? [["Content-Type", contentType]] : [], body, sizeBytes: body.length, durationMs: 5, ...extra };
}
const json = (v: unknown) => response(JSON.stringify(v));
const types = (s: Suggestion[]) => s.map((x) => x.type);
const of = (s: Suggestion[], type: Suggestion["type"]) => s.find((x) => x.type === type)!;

const orders = Array.from({ length: 42 }, (_, i) => ({
  id: 1000 + i,
  customerId: 7,
  createdAt: "2026-03-01T10:00:00Z",
  total: 19.5,
  paid: true,
  status: "open",
  note: "x",
  tags: ["a"],
  shipTo: { city: "Oslo" },
}));

describe("a list of records", () => {
  it("is a Table of up to 6 scalar columns, id and name first, with labels and formats guessed", () => {
    const t = of(suggestViews(json({ orders })), "table");
    expect(t.title).toBe("Orders");
    expect(t.why).toBe("List of 42 orders");
    expect(t.fields.map((f) => f.path)).toEqual(["$.id", "$.customerId", "$.createdAt", "$.total", "$.paid", "$.status"]);
    expect(t.fields.map((f) => f.label)).toEqual(["ID", "Customer ID", "Created at", "Total", "Paid", "Status"]);
    expect(t.fields.map((f) => f.format)).toEqual(["text", "text", "date", "money", "yes-no", "text"]);
    expect(t.list).toEqual({ path: "$.orders", size: 42 });
  });

  it("puts name-like columns right after id, ahead of the others", () => {
    const t = of(suggestViews(json([{ zip: "0150", name: "Ada", id: 1, city: "Oslo" }])), "table");
    expect(t.fields.map((f) => f.path)).toEqual(["$.id", "$.name", "$.zip", "$.city"]);
  });

  it("reads a top-level list, and the first list two levels down", () => {
    const top = of(suggestViews(json([{ id: 1, name: "a" }, { id: 2, name: "b" }])), "table");
    expect(top.title).toBe("Items");
    expect(top.why).toBe("List of 2 items");
    expect(top.list).toEqual({ path: "$", size: 2 });
    const deep = of(suggestViews(json({ data: { devices: [{ id: 1, model: "x" }] } })), "table");
    expect(deep.list).toEqual({ path: "$.data.devices", size: 1 });
    expect(deep.why).toBe("List of 1 device");
  });

  it("takes the columns from the first rows, and leaves out objects, lists and columns that are always empty", () => {
    const t = of(suggestViews(json([{ id: 1, gone: null, meta: { a: 1 } }, { id: 2, gone: null, extra: "late" }])), "table");
    expect(t.fields.map((f) => f.path)).toEqual(["$.id", "$.extra"]);
  });

  it("is not offered for a list of plain values or a list of records with nothing plain in them", () => {
    expect(types(suggestViews(json(["a", "b"])))).not.toContain("table");
    expect(types(suggestViews(json([{ a: { b: 1 } }])))).not.toContain("table");
  });

  it("reads CSV rows and XML as their parsed value", () => {
    const csv = suggestViews(response("id,name\n1,Ada\n2,Bo", "text/csv"));
    expect(of(csv, "table").why).toBe("List of 2 rows");
    expect(of(csv, "table").fields.map((f) => f.path)).toEqual(["$.id", "$.name"]);
    const xml = suggestViews(response("<orders><order><id>1</id><total>5</total></order><order><id>2</id><total>6</total></order></orders>", "application/xml"));
    expect(of(xml, "table").list?.size).toBe(2);
  });
});

describe("a list over time", () => {
  const daily = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, day: `2026-12-${String(i + 1).padStart(2, "0")}`, requests: 100 + i * 7, errors: i % 4, host: "a" }));

  it("is a line chart when the items have a date and numbers: the date is x, the numbers are the series, ids and text are not", () => {
    const c = of(suggestViews(json({ days: daily })), "chart");
    expect(c.chart).toEqual({
      kind: "line",
      source: {
        kind: "list",
        x: { path: "$.day", label: "Day", format: "date" },
        y: [{ path: "$.requests", label: "Requests", format: "number" }, { path: "$.errors", label: "Errors", format: "number" }],
      },
    });
    expect(c.title).toBe("Days by day");
    expect(c.why).toBe("12 points over day");
    expect(c.fields).toEqual([]);
    expect(c.list).toEqual({ path: "$.days", size: 12 });
  });

  it("comes after the table of the same list, and a table is still offered", () => {
    expect(types(suggestViews(json({ days: daily })))).toEqual(["table", "chart"]);
  });

  it("reads epoch seconds under a date-like key, and a number named like a position, as x", () => {
    const epoch = Array.from({ length: 4 }, (_, i) => ({ createdAt: 1_700_000_000 + i * 60, load: i }));
    expect(listSourceOf(of(suggestViews(json(epoch)), "chart").chart).x).toMatchObject({ path: "$.createdAt", format: "date" });
    const years = [{ year: 2020, sales: 5 }, { year: 2021, sales: 7 }, { year: 2022, sales: 6 }];
    expect(listSourceOf(of(suggestViews(json(years)), "chart").chart).x.path).toBe("$.year");
  });

  it("is not offered with fewer than three points, with no numbers, with an x that does not run one way or is one value, or for plain lists", () => {
    const few = daily.slice(0, 2);
    expect(types(suggestViews(json(few)))).not.toContain("chart");
    expect(types(suggestViews(json(daily.map(({ day, host }) => ({ day, host })))))).not.toContain("chart");
    const shuffled = [daily[3], daily[0], daily[7], daily[1]];
    expect(types(suggestViews(json(shuffled)))).not.toContain("chart");
    expect(types(suggestViews(json(orders)))).not.toContain("chart");
    expect(types(suggestViews(json([1, 2, 3, 4])))).not.toContain("chart");
  });

  it("makes a connected chart block with no fields", () => {
    const t = newTool();
    const call = newCall("r1", "Daily", "GET");
    t.calls = [call];
    const c = of(suggestViews(json(daily)), "chart");
    const { block } = connectSuggestion(t, call.id, c);
    expect(block).toMatchObject({ type: "chart", callId: call.id, fields: [], chart: c.chart });
  });
});

describe("one record", () => {
  const customer = { id: 9, name: "Ada", email: "a@b.c", active: true, balance: 12.5, joined: "2025-01-02", plan: { name: "Pro" }, lines: [1, 2], status: "active", a: 1, b: 2, c: 3, d: 4 };

  it("is Fields of up to 8 scalar fields, id and name first", () => {
    const f = of(suggestViews(json(customer)), "fields");
    expect(f.fields).toHaveLength(8);
    expect(f.fields.slice(0, 2).map((x) => x.path)).toEqual(["$.id", "$.name"]);
    expect(f.fields.map((x) => x.path)).not.toContain("$.plan");
    expect(f.fields.find((x) => x.path === "$.balance")).toMatchObject({ label: "Balance", format: "money" });
    expect(f.fields.find((x) => x.path === "$.active")).toMatchObject({ label: "Active", format: "yes-no" });
    expect(f.why).toBe("One record with 11 fields");
  });

  it("goes down through a wrapper that holds only the record (GraphQL data, a single key)", () => {
    const f = of(suggestViews(json({ data: { customer: { id: 1, name: "Ada" } } })), "fields");
    expect(f.fields.map((x) => x.path)).toEqual(["$.data.customer.id", "$.data.customer.name"]);
    expect(f.title).toBe("Customer");
  });

  it("needs two plain fields: one is a Number or Status or nothing", () => {
    expect(types(suggestViews(json({ id: 1 })))).not.toContain("fields");
  });

  it("does not format an id or a count as money", () => {
    const f = of(suggestViews(json({ id: 12345, total_count: 3000, total: 5, a: 1 })), "fields");
    const fmt = Object.fromEntries(f.fields.map((x) => [x.path, x.format]));
    expect(fmt).toMatchObject({ "$.id": "text", "$.total_count": "number", "$.total": "money" });
  });

  it("reads a number under a date-like key as a date", () => {
    const f = of(suggestViews(json({ id: 1, updated_at: 1767225600, other: "x" })), "fields");
    expect(f.fields.find((x) => x.path === "$.updated_at")?.format).toBe("date");
  });
});

describe("a number", () => {
  it("is a Number block when the response is one number", () => {
    const n = of(suggestViews(json(42)), "number");
    expect(n.fields).toEqual([{ path: "$", label: "Value", format: "number" }]);
    expect(n.why).toBe("A single number: 42");
  });

  it("picks a total or count field, total first", () => {
    const n = of(suggestViews(json({ items: [{ id: 1 }], count: 3, total: 40 })), "number");
    expect(n.fields).toEqual([{ path: "$.total", label: "Total", format: "money" }]);
    expect(of(suggestViews(json({ x: "y", count: 3 })), "number").fields[0]).toMatchObject({ path: "$.count", format: "number" });
  });

  it("is not offered when there is no number to headline", () => {
    expect(types(suggestViews(json({ name: "a", age: 3 })))).not.toContain("number");
  });
});

describe("a status", () => {
  it("is a Status block for a status, state or health text", () => {
    const s = of(suggestViews(json({ id: 1, order_status: "shipped" })), "status");
    expect(s.fields).toEqual([{ path: "$.order_status", label: "Order status", format: "text" }]);
    expect(s.why).toBe("Status “shipped”");
    expect(of(suggestViews(json({ health: "ok" })), "status").fields[0].path).toBe("$.health");
  });

  it("ignores a status that is a number or empty", () => {
    expect(types(suggestViews(json({ status: 200 })))).not.toContain("status");
    expect(types(suggestViews(json({ status: "" })))).not.toContain("status");
  });
});

describe("text, HTML and images", () => {
  it("is a Text block for a text or HTML response", () => {
    const t = suggestViews(response("hello there", "text/plain"));
    expect(types(t)).toEqual(["text"]);
    expect(t[0].why).toBe("A text response");
    const h = suggestViews(response("<!doctype html><html><body>Hi</body></html>", "text/html"));
    expect(types(h)).toEqual(["text"]);
    expect(h[0].why).toBe("An HTML page");
  });

  it("is an Image block for an image, including an SVG, and nothing else", () => {
    const png = suggestViews(response("x", "image/png", { bodyBase64: "iVBORw0KGgo=" as never }));
    expect(types(png)).toEqual(["image"]);
    expect(png[0].why).toBe("An image (image/png)");
    expect(types(suggestViews(response('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>', "image/svg+xml")))).toEqual(["image"]);
  });

  it("has nothing for an empty or binary response", () => {
    expect(suggestViews(response("", ""))).toEqual([]);
    expect(suggestViews(response("\u0000\u0001", "application/octet-stream"))).toEqual([]);
  });
});

describe("a parsed value with its kind", () => {
  it("suggests from the value as the response would give it", () => {
    expect(types(suggestViews([{ id: 1, name: "a" }], "json"))).toEqual(["table"]);
    expect(types(suggestViews([{ id: 1, name: "a" }], "csv"))).toEqual(["table"]);
    expect(types(suggestViews("some text", "text"))).toEqual(["text"]);
    expect(suggestViews(null, "empty")).toEqual([]);
  });
});

describe("ranking", () => {
  it("lists the best fit first: a list before its total, a record before its status", () => {
    expect(types(suggestViews(json({ items: [{ id: 1, name: "a" }], total: 4, status: "ok" })))).toEqual(["table", "status", "number"]);
    expect(types(suggestViews(json({ id: 1, name: "a", status: "ok", total: 3 })))).toEqual(["fields", "status", "number"]);
  });

  it("falls back to the plain JSON block when no rule fits a response that is data", () => {
    const s = suggestViews(json(["a", "b"]));
    expect(types(s)).toEqual(["json"]);
    expect(s[0].fields).toEqual([]);
    expect(suggestViews(json({ x: 1 }))[0].type).toBe("json");
  });

  it("ranks an image alone, and a list with a date and numbers as table then chart ahead of status and number", () => {
    const days = Array.from({ length: 4 }, (_, i) => ({ day: `2026-12-0${i + 1}`, count: i + 1 }));
    expect(types(suggestViews(json({ days, status: "ok", total: 10 })))).toEqual(["table", "chart", "status", "number"]);
    expect(types(suggestViews(response("x", "image/png", { bodyBase64: "iVBORw0KGgo=" as never })))).toEqual(["image"]);
  });
});

describe("suggestionsForCall (the top few for one call's sample)", () => {
  const call = newCall("r1", "Orders", "GET");
  const done = (body: string, contentType = "application/json"): CallResult => ({ callId: call.id, name: "Orders", state: "done", status: 200, response: response(body, contentType) });
  const rich = JSON.stringify({ items: [{ id: 1, name: "a" }], total: 4, status: "ok", id: 5, name: "n", other: 1 });

  it("gives the top three", () => {
    expect(TOP_SUGGESTIONS).toBe(3);
    expect(suggestionsForCall(call, done(rich)).length).toBeLessThanOrEqual(3);
  });

  it("moves the type already chosen to the front, so it survives the cut", () => {
    const s = suggestionsForCall(call, done(rich), "number");
    expect(s[0].type).toBe("number");
    expect(s).toHaveLength(3);
  });

  it("has none before the sample ran, for a failed call, a write call or a pick-a-row call", () => {
    expect(suggestionsForCall(call, undefined)).toEqual([]);
    expect(suggestionsForCall(call, { callId: call.id, name: "x", state: "network-error", error: "no" })).toEqual([]);
    expect(suggestionsForCall({ ...call, write: true }, done(rich))).toEqual([]);
    expect(suggestionsForCall({ ...call, pickRow: { listPath: "$.items", labelPath: "" } }, done(rich))).toEqual([]);
  });
});

describe("connectSuggestion (a block made from a suggestion)", () => {
  const call = newCall("r1", "Orders", "GET");
  const tool = { ...newTool("t"), calls: [call] };
  const table = of(suggestViews(json({ orders })), "table");

  it("adds a block, last, connected to the call with the suggested title and fields", () => {
    const first = newBlock("note", 0, { text: "hi" });
    const { tool: next, block } = connectSuggestion({ ...tool, blocks: [first] }, call.id, table);
    expect(next.blocks.map((b) => b.id)).toEqual([first.id, block.id]);
    expect(block).toMatchObject({ type: "table", title: "Orders", callId: call.id, row: 1 });
    expect(block.fields).toEqual(table.fields);
    expect(block.fields[0]).not.toBe(table.fields[0]);
  });

  it("turns a blank block into the suggestion, keeping its id and place and dropping settings of its old type", () => {
    const blank = newBlock("text", 0, { pattern: "x", text: "unit" });
    const other = newBlock("note", 1, { text: "n" });
    const { tool: next, block } = connectSuggestion({ ...tool, blocks: [blank, other] }, call.id, table, blank.id);
    expect(next.blocks.map((b) => b.id)).toEqual([blank.id, other.id]);
    expect(block).toEqual({ id: blank.id, row: 0, type: "table", title: "Orders", callId: call.id, fields: table.fields });
  });

  it("adds a new block when the block asked for is gone", () => {
    const { tool: next } = connectSuggestion(tool, call.id, table, "missing");
    expect(next.blocks).toHaveLength(1);
  });
});
