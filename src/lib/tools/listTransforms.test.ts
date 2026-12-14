import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { newRequest } from "../defaults";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import { readCallValue, runLookup } from "./engine";
import { chooseItem, listItems, listNote, readList, readListValue, type ListSource } from "./lists";
import { emptyMessage } from "./responseValue";
import { newBlock, newCall, newTool } from "./tools";
import type { CallResult, ListItemChoice, PlaceholderMapping, Tool, ToolCall, ToolList, Transform } from "./types";
import { fieldRows, tableView } from "./view";

const orders = [
  { id: "o1", region: "EU", status: "failed", amount: 10 },
  { id: "o2", region: "US", status: "paid", amount: 25 },
  { id: "o3", region: "EU", status: "paid", amount: 40 },
  { id: "o4", region: "US", status: "failed", amount: 5 },
  { id: "o5", region: "EU", status: "failed", amount: 20 },
];
const body = { orders };

const failed: Transform = { kind: "where", path: "$.status", op: "eq", value: "failed" };
const list = (transforms?: Transform[], extra: Partial<ToolList> = {}): ToolList => ({ id: "orders", name: "Orders", path: "$.orders", labelPath: "$.id", choose: { kind: "none" }, ...(transforms ? { transforms } : {}), ...extra });
const call = (l: ToolList, extra: Partial<ToolCall> = {}): ToolCall => ({ ...newCall("orders", "Orders"), id: "c", lists: [l], ...extra });
const source = (l: ToolList, extra: Partial<ListSource> = {}): ListSource => ({ call: call(l), json: body, resolve: () => null, ...extra });
const done = (json: unknown): CallResult => {
  const text = JSON.stringify(json);
  return { callId: "c", name: "Orders", state: "done", status: 200, response: { status: 200, statusText: "", headers: [["content-type", "application/json"]], body: text, sizeBytes: text.length, durationMs: 1 } };
};
const ids = (items: unknown[]) => items.map((i) => (i as { id: string }).id);

describe("a list reads its items through its transforms", () => {
  it("without transforms, the items are the response's own array", () => {
    expect(listItems(source(list()), "orders")).toBe(body.orders);
    expect(listItems(source(list([])), "orders")).toBe(body.orders);
  });

  it("applies the steps in order", () => {
    const l = list([failed, { kind: "sort", path: "$.amount", dir: "desc" }, { kind: "limit", count: 2 }]);
    expect(ids(listItems(source(l), "orders"))).toEqual(["o5", "o1"]);
    // Order matters: limiting first keeps only the first two orders.
    const other = list([{ kind: "limit", count: 2 }, failed]);
    expect(ids(listItems(source(other), "orders"))).toEqual(["o1"]);
  });

  it("a step that cannot run is a reason that names the step, and the list reads as empty", () => {
    const l = list([failed, { kind: "compute", name: "x", expr: "(1" }]);
    const s = source(l);
    const r = readList(s, "orders");
    expect(r).toMatchObject({ ok: false, kind: "bad-transform", message: expect.stringMatching(/^Orders: Step 2 \(compute\): Missing \)/) });
    expect(listItems(s, "orders")).toEqual([]);
    expect(listNote(s, "orders")).toMatch(/Step 2 \(compute\)/);
  });

  it("an item rule works on the transformed list", () => {
    const l = list([failed, { kind: "sort", path: "$.amount", dir: "asc" }]);
    const last = chooseItem(source(l), "orders", { kind: "index", index: -1 });
    expect(last).toMatchObject({ ok: true, index: 2, item: { id: "o5" } });
    const picked = chooseItem(source(l, { picks: { orders: { index: 1 } } }), "orders", { kind: "ask" });
    expect(picked).toMatchObject({ ok: true, item: { id: "o1" } });
    expect(chooseItem(source(l, { resolve: (v) => v.fixed ?? null }), "orders", { kind: "where", field: "$.id", op: "eq", value: { fixed: "o2" } })).toMatchObject({ ok: false, kind: "no-match" });
  });

  it("a list inside a list reads from the parent's transformed items", () => {
    const parent = list([failed, { kind: "sort", path: "$.amount", dir: "desc" }], { choose: { kind: "index", index: 0 } });
    const inner: ToolList = { id: "lines", name: "Lines", path: "$.lines", parentListId: "orders", labelPath: "$.sku", choose: { kind: "none" } };
    const json = { orders: orders.map((o) => ({ ...o, lines: [{ sku: `${o.id}-a` }] })) };
    const c: ToolCall = { ...newCall("orders", "Orders"), id: "c", lists: [parent, inner] };
    expect(listItems({ call: c, json, resolve: () => null }, "lines")).toEqual([{ sku: "o5-a" }]);
  });
});

describe("what blocks and values read from a transformed list", () => {
  it("a count and an all-joined value use the filtered items", () => {
    const l = list([failed]);
    expect(readListValue(source(l), "", { listId: "orders", item: { kind: "count" } })).toEqual({ ok: true, value: 3 });
    expect(readListValue(source(l), "$.id", { listId: "orders", item: { kind: "all", join: "," } })).toEqual({ ok: true, value: "o1,o4,o5" });
  });

  it("a group with no `by` gives a number block one item to read: a count or a sum", () => {
    const l = list([failed, { kind: "group", by: "", aggregates: [{ name: "failed", fn: "count" }, { name: "lost", fn: "sum", path: "$.amount" }] }], { choose: { kind: "index", index: 0 } });
    const c = call(l);
    const r = done(body);
    const read = (path: string) => readCallValue(c, r, path, { listId: "orders" });
    expect(read("$.failed")).toEqual({ ok: true, value: 3 });
    expect(read("$.lost")).toEqual({ ok: true, value: 35 });
    const number = newBlock("number", 0, { callId: "c", fields: [{ path: "$.failed", label: "Failed", format: "number", list: { listId: "orders" } }] });
    expect(fieldRows(number, c, r)).toEqual([{ label: "Failed", value: "3" }]);
  });

  it("a table shows the grouped rows, sorted", () => {
    const l = list([{ kind: "group", by: "$.region", aggregates: [{ name: "total", fn: "sum", path: "$.amount" }] }, { kind: "sort", path: "$.total", dir: "desc" }]);
    const c = call(l);
    const table = newBlock("table", 0, {
      callId: "c",
      listId: "orders",
      fields: [
        { path: "$.key", label: "Region", format: "text" },
        { path: "$.total", label: "Total", format: "number" },
      ],
    });
    expect(tableView(table, c, done(body)).rows).toEqual([
      ["EU", "70"],
      ["US", "30"],
    ]);
  });

  it("a table on a list whose steps cannot run says why", () => {
    const l = list([{ kind: "where", path: "$.a[", op: "eq", value: "1" }]);
    const table = newBlock("table", 0, { callId: "c", listId: "orders", fields: [{ path: "$.id", label: "Id", format: "text" }] });
    const view = tableView(table, call(l), done(body));
    expect(view.rows).toEqual([]);
    expect(view.note).toMatch(/Step 1 \(filter\)/);
  });

  it("the reason is an EmptyReason with a message people can read", () => {
    const r = readCallValue(call(list([{ kind: "limit", count: -1 }])), done(body), "$.id", { listId: "orders", item: { kind: "index", index: 0 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(emptyMessage(r.reason)).toMatch(/Orders: Step 1 \(limit\)/);
  });
});

const find = (id: string): RequestDef | null => ({ ...newRequest(), id, name: id, url: id === "orders" ? "https://api/orders" : "https://api/order/{{id}}" });

function server() {
  const urls: string[] = [];
  const send: SendFn = async (req: PreparedRequest) => {
    urls.push(req.url);
    const text = JSON.stringify(req.url === "https://api/orders" ? body : { ok: true });
    return { request: req, sentAt: "2026-01-01T00:00:00.000Z", ok: true, response: { status: 200, statusText: "", headers: [], body: text, sizeBytes: text.length, durationMs: 1 } } satisfies SendOutcome;
  };
  return { send, urls };
}

const m = (path: string, item: ListItemChoice): PlaceholderMapping => ({ call: { callId: "c", path, list: { listId: "orders", item } } });
const lookup = (tool: Tool, s: { send: SendFn }) => runLookup(tool, {}, { findRequest: find, envVars: {}, send: s.send, scripts: inlineScriptRunner });

describe("a lookup sees the transformed list", () => {
  const sorted = list([failed, { kind: "sort", path: "$.amount", dir: "desc" }]);

  it("a mapping reads the item the transformed list hands on", async () => {
    const tool = { ...newTool("T"), calls: [call({ ...sorted, choose: { kind: "index", index: 0 } }), { ...newCall("order", "Order"), id: "o", mappings: { id: m("$.id", { kind: "index", index: 0 }) } }] };
    const s = server();
    await lookup(tool, s);
    expect(s.urls).toEqual(["https://api/orders", "https://api/order/o5"]);
  });

  it("a per-item call runs for the filtered items only, in their new order", async () => {
    const tool = { ...newTool("T"), calls: [call(sorted), { ...newCall("order", "Order"), id: "o", mappings: { id: m("$.id", { kind: "each" }) } }] };
    const s = server();
    const out = await lookup(tool, s);
    expect(s.urls.slice(1).sort()).toEqual(["https://api/order/o1", "https://api/order/o4", "https://api/order/o5"]);
    const o = out.results.find((r) => r.callId === "o")!;
    expect(o.eachTotal).toBe(3);
    expect(o.each?.map((e) => e.key)).toEqual(["o5", "o1", "o4"]);
  });

  it("the row picked in a table is a row of the transformed list", async () => {
    const tool = { ...newTool("T"), calls: [call({ ...sorted, choose: { kind: "ask" } }), { ...newCall("order", "Order"), id: "o", mappings: { id: m("$.id", { kind: "ask" }) } }] };
    const s = server();
    const out = await runLookup(tool, {}, { findRequest: find, envVars: {}, send: s.send, scripts: inlineScriptRunner, pickItem: async ({ items }) => (expect(ids(items)).toEqual(["o5", "o1", "o4"]), 1) });
    expect(s.urls[1]).toBe("https://api/order/o1");
    expect(out.results.find((r) => r.callId === "c")?.picks?.orders).toMatchObject({ index: 1, key: "o1" });
  });
});
