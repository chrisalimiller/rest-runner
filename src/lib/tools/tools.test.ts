import { beforeEach, describe, expect, it } from "vitest";
import { newRequest } from "../defaults";
import type { RequestDef } from "../types";
import { cleanTools, defaultIsWrite, hasToolErrors, loadTools, newBlock, newCall, newInput, newTool, saveTools, TOOLS_KEY, validateTool } from "./tools";
import type { Tool } from "./types";

function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

beforeEach(() => {
  globalThis.localStorage = fakeStorage();
});

function req(id: string, url = "https://x/{{id}}"): RequestDef {
  return { ...newRequest(), id, url };
}
const find = (...defs: RequestDef[]) => (id: string) => defs.find((d) => d.id === id) ?? null;

function sampleTool(): Tool {
  const tool = newTool("Subscriber lookup");
  tool.description = "Find a subscriber";
  tool.inputs = [{ ...newInput("subscriberId"), label: "Subscriber ID", default: "42" }, { ...newInput("region", "dropdown"), options: ["EU", "US"] }];
  const a = { ...newCall("r1", "Subscriber", "GET"), mappings: { id: { input: "subscriberId" } }, pickRow: { listPath: "$.items", labelPath: "name" } };
  const b = { ...newCall("r2", "Account", "GET"), mappings: { id: { call: { callId: a.id, path: "accountId" }, fixed: "0" } } };
  const w = newCall("r3", "Suspend", "POST");
  tool.calls = [a, b, w];
  tool.blocks = [
    newBlock("fields", 0, { title: "Subscriber", callId: a.id, fields: [{ path: "name", label: "Name", format: "text" }] }),
    newBlock("action", 0, { title: "Suspend", callId: w.id }),
    newBlock("note", 1, { text: "Careful" }),
  ];
  tool.settings = { environment: { kind: "locked", environmentId: "env1" }, runOnOpen: true, keepHistory: false };
  return tool;
}

describe("persistence", () => {
  it("round-trips a tool through localStorage", () => {
    const tool = sampleTool();
    expect(saveTools([tool])).toBe(true);
    expect(localStorage.getItem(TOOLS_KEY)).not.toBeNull();
    expect(loadTools()).toEqual([tool]);
  });

  it("loads nothing when nothing, broken JSON or the wrong shape is stored", () => {
    expect(loadTools()).toEqual([]);
    localStorage.setItem(TOOLS_KEY, "{bad");
    expect(loadTools()).toEqual([]);
    localStorage.setItem(TOOLS_KEY, JSON.stringify({ not: "a list" }));
    expect(loadTools()).toEqual([]);
  });

  it("starts a new tool keeping history, not running on open", () => {
    const t = newTool();
    expect(t.settings).toEqual({ environment: { kind: "follow" }, runOnOpen: false, keepHistory: true });
  });
});

describe("cleanTools", () => {
  it("fills in what an older or hand-edited tool lacks", () => {
    const [t] = cleanTools([{ id: "t1" }]);
    expect(t).toEqual({ id: "t1", name: "Tool", description: "", inputs: [], calls: [], blocks: [], settings: { environment: { kind: "locked", environmentId: null }, runOnOpen: false, keepHistory: true } });
  });

  it("keeps a valid refresh setting and drops anything else", () => {
    const refreshOf = (refresh: unknown) => cleanTools([{ id: "t", refresh }])[0].refresh;
    for (const everySeconds of [30, 60, 300, 900]) expect(refreshOf({ everySeconds })).toEqual({ everySeconds });
    for (const bad of [{ everySeconds: 45 }, { everySeconds: "30" }, { everySeconds: 0 }, {}, 30, "30", null, undefined, []]) expect(refreshOf(bad)).toBeUndefined();
    expect("refresh" in cleanTools([{ id: "t", refresh: { everySeconds: 7 } }])[0]).toBe(false);
  });

  it("drops entries that cannot be used and keeps ids unique", () => {
    const tools = cleanTools([null, 3, { name: "no id" }, { id: "a" }, { id: "a", name: "dup" }]);
    expect(tools.map((t) => t.id)).toEqual(["a"]);
    expect(cleanTools("nope")).toEqual([]);
  });

  it("cleans inputs, calls and blocks", () => {
    const [t] = cleanTools([
      {
        id: "t",
        inputs: [{ name: "a", kind: "weird" }, { name: "b", kind: "dropdown", options: ["x", 5] }, { kind: "text" }, "no"],
        calls: [
          { id: "c1", requestId: "r", write: "yes", mappings: { p: { input: "a" }, q: {}, r: "bad", s: { call: { callId: "", path: "x" } } } },
          { id: "c1" },
          { name: "no id" },
        ],
        blocks: [
          { id: "b1", type: "table", row: -4.5, fields: [{ path: "a", format: "nope" }, null] },
          { id: "b2", type: "unknown" },
          { id: "b3", type: "number" },
        ],
        settings: { keepHistory: "no", environmentId: 7 },
      },
    ]);
    expect(t.inputs).toEqual([
      { name: "a", label: "a", kind: "text" },
      { name: "b", label: "b", kind: "dropdown", options: ["x"] },
    ]);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toEqual({ id: "c1", name: "Call", requestId: "r", write: false, mappings: { p: { input: "a" } } });
    expect(t.blocks.map((b) => b.id)).toEqual(["b1", "b3"]);
    expect(t.blocks[0].row).toBe(0);
    expect(t.blocks[0].fields).toEqual([{ path: "a", label: "", format: "text" }]);
    expect(t.blocks[1].row).toBe(2);
    expect(t.settings).toEqual({ environment: { kind: "locked", environmentId: null }, runOnOpen: false, keepHistory: true });
  });
});

describe("cleanTools: paginate", () => {
  const clean = (paginate: unknown, extra: object = {}) => cleanTools([{ id: "t", calls: [{ id: "c", paginate, ...extra }] }])[0].calls[0].paginate;
  it("keeps a valid setting of every style, as typed", () => {
    for (const p of [
      { kind: "next-link", path: "@header.link", itemsPath: "$.data" },
      { kind: "cursor", cursorPath: "$.next", param: "after", itemsPath: "", maxPages: 3 },
      { kind: "page", param: "page", start: 0, size: 20, itemsPath: "$.items" },
      { kind: "offset", param: "offset", size: 25, sizeParam: "limit", itemsPath: "$" },
      { kind: "page", param: "p", start: 1, itemsPath: "$" },
    ]) expect(clean(p)).toEqual(p);
  });
  it("caps maxPages at 50 and drops one that is not a number of at least 1", () => {
    expect(clean({ kind: "page", param: "p", start: 1, itemsPath: "$", maxPages: 500 })).toMatchObject({ maxPages: 50 });
    expect(clean({ kind: "page", param: "p", start: 1, itemsPath: "$", maxPages: 7.9 })).toMatchObject({ maxPages: 7 });
    for (const maxPages of [0, -2, "5", null]) expect(clean({ kind: "page", param: "p", start: 1, itemsPath: "$", maxPages })).not.toHaveProperty("maxPages");
  });
  it("drops a setting that is missing something its style needs, or is not one", () => {
    for (const p of [
      null,
      "page",
      { kind: "unknown", itemsPath: "$" },
      { kind: "next-link", path: "", itemsPath: "$" },
      { kind: "next-link", path: "$.next" },
      { kind: "cursor", cursorPath: "$.c", itemsPath: "$" },
      { kind: "page", param: "", start: 1, itemsPath: "$" },
      { kind: "page", param: "p", start: -1, itemsPath: "$" },
      { kind: "page", param: "p", start: 1.5, itemsPath: "$" },
      { kind: "page", param: "p", start: 1, size: 0, itemsPath: "$" },
      { kind: "offset", param: "o", size: 0, itemsPath: "$" },
      { kind: "offset", param: "o", size: 10, sizeParam: "", itemsPath: "$" },
    ]) expect(clean(p)).toBeUndefined();
  });
  it("leaves a write call sending once", () => {
    expect(clean({ kind: "page", param: "p", start: 1, itemsPath: "$" }, { write: true })).toBeUndefined();
  });
});

describe("defaultIsWrite", () => {
  it("flags POST, PUT, PATCH and DELETE as write calls", () => {
    expect(["GET", "HEAD", "OPTIONS"].map((m) => defaultIsWrite(m as never))).toEqual([false, false, false]);
    expect(["POST", "PUT", "PATCH", "DELETE"].map((m) => defaultIsWrite(m as never))).toEqual([true, true, true, true]);
    expect(newCall("r", "x", "DELETE").write).toBe(true);
    expect(newCall("r", "x", "GET").write).toBe(false);
  });
});

describe("validateTool", () => {
  it("accepts a sound tool", () => {
    const tool = sampleTool();
    expect(validateTool(tool, find(req("r1"), req("r2"), req("r3")))).toEqual([]);
  });

  it("reports a loop as an error", () => {
    const tool = sampleTool();
    tool.calls[0].mappings.id = { call: { callId: tool.calls[1].id, path: "x" } };
    const problems = validateTool(tool, find(req("r1"), req("r2"), req("r3")));
    expect(problems.find((p) => p.code === "cycle")?.level).toBe("error");
    expect(hasToolErrors(problems)).toBe(true);
  });

  it("warns about a missing request, removed call or input, and crowded rows", () => {
    const tool = sampleTool();
    tool.calls[1].mappings.id = { call: { callId: "gone", path: "x" }, input: "nope" };
    tool.blocks.push(newBlock("note", 0), newBlock("note", 0), newBlock("json", 1, { callId: "gone" }));
    const problems = validateTool(tool, find(req("r1"), req("r3")));
    const codes = problems.map((p) => p.code).sort();
    expect(codes).toEqual(["missing-request", "too-many-in-row", "unknown-block-call", "unknown-call", "unknown-input"]);
    expect(hasToolErrors(problems)).toBe(false);
  });

  it("errors on two inputs with the same name", () => {
    const tool = sampleTool();
    tool.inputs.push(newInput("subscriberId"));
    expect(hasToolErrors(validateTool(tool, find(req("r1"), req("r2"), req("r3"))))).toBe(true);
  });
});

describe("cleanTools: list transforms", () => {
  const list = (extra: object) => ({ id: "l", name: "Orders", path: "$.orders", labelPath: "", choose: { kind: "none" }, ...extra });
  const lists = (transforms: unknown) => cleanTools([{ id: "t", calls: [{ id: "c", lists: [list({ transforms })] }] }])[0].calls[0].lists![0];

  it("keeps valid steps in order and drops the ones that cannot run", () => {
    const kept = lists([
      { kind: "where", path: "$.status", op: "eq", value: "failed" },
      { kind: "where", path: "$.status", op: "like", value: "x" },
      { kind: "sort", path: "$.amount", dir: "sideways" },
      { kind: "compute", name: "x", expr: "(1" },
      { kind: "sort", path: "$.amount", dir: "desc" },
      { kind: "limit", count: 5 },
    ]);
    expect(kept.transforms).toEqual([
      { kind: "where", path: "$.status", op: "eq", value: "failed" },
      { kind: "sort", path: "$.amount", dir: "desc" },
      { kind: "limit", count: 5 },
    ]);
  });

  it("leaves the list without the field when no step is valid or none is given", () => {
    expect("transforms" in lists([{ kind: "pivot" }])).toBe(false);
    expect("transforms" in lists("nope")).toBe(false);
    expect("transforms" in lists(undefined)).toBe(false);
  });

  it("does not turn an unknown comparison into eq (a rule's `where` still does, as before)", () => {
    expect(lists([{ kind: "where", path: "$.a", op: "bogus", value: "1" }]).transforms).toBeUndefined();
    const rule = cleanTools([{ id: "t", calls: [{ id: "c", lists: [list({ choose: { kind: "where", field: "$.a", op: "bogus", value: { fixed: "1" } } })] }] }])[0].calls[0].lists![0];
    expect(rule.choose).toMatchObject({ kind: "where", op: "eq" });
  });
});

describe("colour rules and formats when loading", () => {
  const withField = (type: string, field: Record<string, unknown>) => [{ id: "t", blocks: [{ id: "b", type, fields: [{ path: "$.a", label: "A", format: "text", ...field }] }] }];
  const fieldOf = (input: unknown) => cleanTools(input)[0].blocks[0].fields[0];

  it("keeps valid rules in order on a Fields, Table and Number block", () => {
    const rules = [{ when: { op: "gt", value: "90" }, tone: "critical" }, { when: { op: "empty" }, tone: "muted" }];
    for (const type of ["fields", "table", "number"]) expect(fieldOf(withField(type, { rules })).rules).toEqual(rules);
  });

  it("drops the rules that cannot be used and keeps the rest", () => {
    const rules = [{ when: { op: "gt", value: "90" }, tone: "critical" }, { when: { op: "between", value: "1" }, tone: "good" }, { when: { op: "gt" }, tone: "good" }, { when: { op: "eq", value: "x" }, tone: "pink" }, "junk"];
    expect(fieldOf(withField("fields", { rules })).rules).toEqual([rules[0]]);
  });

  it("leaves no rules key when none are usable, or when the value is not a list", () => {
    expect(fieldOf(withField("fields", { rules: [{ when: { op: "nope" }, tone: "good" }] }))).not.toHaveProperty("rules");
    expect(fieldOf(withField("fields", { rules: "red" }))).not.toHaveProperty("rules");
    expect(fieldOf(withField("fields", {}))).not.toHaveProperty("rules");
  });

  it("drops the rules of a block that does not colour values", () => {
    for (const type of ["status", "json", "input"]) expect(fieldOf(withField(type, { rules: [{ when: { op: "empty" }, tone: "muted" }] }))).not.toHaveProperty("rules");
  });

  it("keeps the new formats and reads an unknown one as text", () => {
    for (const format of ["percent", "bytes", "duration", "relative", "link"]) expect(fieldOf(withField("fields", { format })).format).toBe(format);
    expect(fieldOf(withField("fields", { format: "hologram" })).format).toBe("text");
  });

  it("an unknown format of a column in a Fields block's table reads as text, a new one stays", () => {
    const rows = (format: string) => ({ list: { listId: "l", item: { kind: "rows", columns: [{ path: "a", label: "A", format }] } } });
    const columnFormat = (format: string) => {
      const item = fieldOf(withField("fields", rows(format))).list?.item;
      return item?.kind === "rows" ? item.columns[0].format : undefined;
    };
    expect(columnFormat("bytes")).toBe("bytes");
    expect(columnFormat("hologram")).toBe("text");
  });

  it("round-trips through storage", () => {
    const tool = cleanTools(withField("number", { format: "percent", rules: [{ when: { op: "lt", value: "0.5" }, tone: "warning" }] }))[0];
    expect(saveTools([tool])).toBe(true);
    expect(loadTools()).toEqual([tool]);
  });
});

describe("history and alerts when loading", () => {
  const withField = (type: string, field: Record<string, unknown>) => [{ id: "t", blocks: [{ id: "b", type, fields: [{ path: "$.a", label: "A", format: "number", ...field }] }] }];
  const fieldOf = (input: unknown) => cleanTools(input)[0].blocks[0].fields[0];

  it("keeps track and alert on a Number, Fields and Table field", () => {
    for (const type of ["number", "fields", "table"]) expect(fieldOf(withField(type, { track: true, alert: true }))).toMatchObject({ track: true, alert: true });
  });

  it("leaves no key behind for off, for anything but true, or for a block that has no history", () => {
    expect(fieldOf(withField("number", { track: false, alert: true }))).not.toHaveProperty("track");
    expect(fieldOf(withField("number", { track: "yes" }))).not.toHaveProperty("track");
    expect(fieldOf(withField("number", {}))).not.toHaveProperty("track");
    expect(fieldOf(withField("number", { track: true }))).not.toHaveProperty("alert");
    for (const type of ["status", "json", "input"]) expect(fieldOf(withField(type, { track: true, alert: true }))).not.toHaveProperty("track");
  });

  it("an alert without a history is dropped: there is nothing to compare with", () => {
    expect(fieldOf(withField("number", { alert: true }))).not.toHaveProperty("alert");
  });

  it("drops track where the value is not a quantity or several values at once", () => {
    for (const format of ["date", "relative", "yes-no", "link"]) expect(fieldOf(withField("fields", { format, track: true }))).not.toHaveProperty("track");
    for (const format of ["text", "number", "money", "percent", "bytes", "duration"]) expect(fieldOf(withField("fields", { format, track: true }))).toHaveProperty("track", true);
    const list = (kind: string) => ({ list: { listId: "l", item: kind === "rows" ? { kind, columns: [{ path: "a", label: "A", format: "text" }] } : { kind, join: ", " } }, track: true });
    expect(fieldOf(withField("fields", list("rows")))).not.toHaveProperty("track");
    expect(fieldOf(withField("fields", list("all")))).not.toHaveProperty("track");
    expect(fieldOf(withField("fields", { list: { listId: "l", item: { kind: "count" } }, track: true }))).toHaveProperty("track", true);
  });

  it("drops track on a column that reads another call once per item", () => {
    expect(fieldOf(withField("table", { callId: "c2", track: true }))).not.toHaveProperty("track");
  });

  it("round-trips through storage", () => {
    const tool = cleanTools(withField("number", { track: true, alert: true }))[0];
    expect(saveTools([tool])).toBe(true);
    expect(loadTools()).toEqual([tool]);
  });
});
