import { describe, expect, it } from "vitest";
import { newRequest } from "../defaults";
import { newBlock, newCall, newTool } from "./tools";
import type { CallResult, ToolBlock, ToolCall } from "./types";
import {
  callView,
  canRetry,
  environmentNames,
  fieldRows,
  formatFieldValue,
  headerStatus,
  inputsSummary,
  jsonText,
  lookupAsText,
  NO_VALUE,
  numberView,
  parseColourMap,
  progressCounts,
  requestLine,
  rowDetail,
  rowHasDetail,
  runsOnEnter,
  sortKey,
  statusBadgeView,
  statusLabel,
  statusTone,
  tableSortKeys,
  tableView,
  visibleColumns,
} from "./view";

describe("headerStatus", () => {
  it("keeps timing and page count for successful and failed responses", () => {
    expect(headerStatus({ kind: "ok", status: 200, ms: 80, pages: 1 })).toEqual({ text: "1 page · 80 ms", tone: "faint", loud: false });
    expect(headerStatus({ kind: "http-error", status: 500, ms: 80, pages: 2 })?.text).toBe("2 pages · 80 ms");
    expect(headerStatus({ kind: "http-error", status: 200, graphqlErrors: ["Missing value"], ms: 80 })?.text).toBe("80 ms");
    expect(headerStatus({ kind: "http-error", status: 404 })).toBeNull();
  });

  it("still names redirects and network failures", () => {
    expect(headerStatus({ kind: "ok", status: 304, ms: 80 })?.text).toBe("304 · 80 ms");
    expect(headerStatus({ kind: "network-error", message: "Connection refused" })).toMatchObject({ tone: "bad", loud: true });
    expect(headerStatus({ kind: "idle" })).toBeNull();
  });
});

function done(callId: string, body: unknown, status = 200, extra: Partial<CallResult> = {}): CallResult {
  const text = JSON.stringify(body);
  return { callId, name: callId, state: "done", status, durationMs: 120, response: { status, statusText: "", headers: [], body: text, sizeBytes: text.length, durationMs: 120 }, ...extra };
}

const call: ToolCall = { ...newCall("r1", "Subscriber"), id: "c1" };

function block(type: ToolBlock["type"], extra: Partial<ToolBlock> = {}): ToolBlock {
  return newBlock(type, 0, { callId: "c1", ...extra });
}

describe("formatFieldValue", () => {
  it("shows a dash for nothing", () => {
    expect(formatFieldValue(undefined, "text")).toBe("—");
    expect(formatFieldValue(null, "number")).toBe("—");
    expect(formatFieldValue("", "date")).toBe("—");
  });
  it("formats text, objects and booleans plainly", () => {
    expect(formatFieldValue("abc", "text")).toBe("abc");
    expect(formatFieldValue(7, "text")).toBe("7");
    expect(formatFieldValue({ a: 1 }, "text")).toBe('{"a":1}');
  });
  it("formats numbers and money with grouping", () => {
    const nf = new Intl.NumberFormat();
    const parts = nf.formatToParts(1234567.5);
    const group = parts.find((p) => p.type === "group")?.value ?? "";
    const decimal = parts.find((p) => p.type === "decimal")?.value ?? ".";
    const digitMap = new Map(Array.from({ length: 10 }, (_, d) => [nf.format(d), String(d)]));
    const readNumber = (s: string) => {
      const mapped = Array.from(s, (ch) => digitMap.get(ch) ?? ch).join("");
      const [intPart, fracPart, ...rest] = mapped.split(decimal);
      if (rest.length > 0) return null;
      return {
        grouped: group !== "" && intPart.includes(group),
        int: group === "" ? intPart : intPart.replaceAll(group, ""),
        frac: fracPart,
      };
    };
    expect(readNumber(formatFieldValue(1234567.5, "number"))).toEqual({ grouped: true, int: "1234567", frac: "5" });
    expect(readNumber(formatFieldValue("1234567.5", "money"))).toEqual({ grouped: true, int: "1234567", frac: "50" });
    expect(readNumber(formatFieldValue(1.2345678, "number"))).toEqual({ grouped: false, int: "1", frac: "234568" });
    expect(readNumber(formatFieldValue(2.346, "money"))).toEqual({ grouped: false, int: "2", frac: "35" });
    expect(readNumber(formatFieldValue(3, "money"))).toEqual({ grouped: false, int: "3", frac: "00" });
  });
  it("leaves a non-number as it is", () => {
    expect(formatFieldValue("n/a", "number")).toBe("n/a");
    expect(formatFieldValue("soon", "money")).toBe("soon");
  });
  it("formats dates, with the time only when there is one", () => {
    const dateOnly = formatFieldValue("2021-03-14", "date");
    expect(dateOnly).toContain("2021");
    expect(dateOnly).not.toMatch(/\d:\d\d/);
    expect(formatFieldValue("2021-03-14T10:30:00Z", "date")).toMatch(/\d:\d\d/);
    expect(formatFieldValue("yesterday", "date")).toBe("yesterday");
    expect(formatFieldValue(1_700_000_000, "date")).toContain("2023");
  });
  it("formats yes and no", () => {
    expect(formatFieldValue(true, "yes-no")).toBe("Yes");
    expect(formatFieldValue(false, "yes-no")).toBe("No");
    expect(formatFieldValue("Y", "yes-no")).toBe("Yes");
    expect(formatFieldValue("false", "yes-no")).toBe("No");
    expect(formatFieldValue(1, "yes-no")).toBe("Yes");
    expect(formatFieldValue("maybe", "yes-no")).toBe("maybe");
  });
});

describe("requestLine", () => {
  const def = (url: string, method: "GET" | "POST" = "GET") => ({ ...newRequest(), url, method });
  it("keeps the method and the path with its placeholders", () => {
    expect(requestLine(def("https://api.example.com/subscribers/{{subscriberId}}"))).toEqual({ method: "GET", path: "/subscribers/{{subscriberId}}" });
  });
  it("drops a base address kept in a variable", () => {
    expect(requestLine(def("{{baseUrl}}/accounts/{{accountId}}/usage", "POST"))).toEqual({ method: "POST", path: "/accounts/{{accountId}}/usage" });
  });
  it("handles a bare host and a missing request", () => {
    expect(requestLine(def("https://example.com"))?.path).toBe("/");
    expect(requestLine(null)).toBeNull();
  });
});

describe("callView", () => {
  const view = (result: CallResult | undefined, sending = false, lookingUp = false) => callView({ result, sending, lookingUp });
  it("tells idle, waiting and running apart before a result", () => {
    expect(view(undefined).kind).toBe("idle");
    expect(view(undefined, false, true).kind).toBe("waiting");
    expect(view(undefined, true, true).kind).toBe("running");
  });
  it("is ok for 2xx and 3xx, http-error for 4xx and 5xx", () => {
    expect(view(done("c1", {}, 200))).toMatchObject({ kind: "ok", status: 200 });
    expect(view(done("c1", {}, 302)).kind).toBe("ok");
    expect(view(done("c1", {}, 404))).toMatchObject({ kind: "http-error", status: 404 });
    expect(view(done("c1", {}, 503)).kind).toBe("http-error");
  });
  it("shows skipped messages, missing requests, network errors and stops", () => {
    expect(view({ callId: "c1", name: "x", state: "skipped", reason: "needs-value", message: "Needs accountId from Subscriber" })).toEqual({ kind: "skipped", message: "Needs accountId from Subscriber", missingRequest: false });
    expect(view({ callId: "c1", name: "x", state: "skipped", reason: "missing-request", message: "Request missing" })).toMatchObject({ missingRequest: true });
    expect(view({ callId: "c1", name: "x", state: "network-error", error: "connection refused" })).toEqual({ kind: "network-error", message: "connection refused" });
    expect(view({ callId: "c1", name: "x", state: "stopped" }).kind).toBe("stopped");
  });
  it("labels, colours and offers Retry only for failures worth retrying", () => {
    const ok = view(done("c1", {}, 200));
    const bad = view(done("c1", {}, 500));
    expect(statusLabel(ok)).toBe("200 · 120 ms");
    expect(statusTone(ok)).toBe("ok");
    expect(statusTone(bad)).toBe("bad");
    expect(canRetry(bad)).toBe(true);
    expect(canRetry(view({ callId: "c1", name: "x", state: "network-error", error: "x" }))).toBe(true);
    expect(canRetry(ok)).toBe(false);
    expect(canRetry(view({ callId: "c1", name: "x", state: "skipped", message: "m" }))).toBe(false);
    expect(statusLabel(view(undefined, true, true))).toBe("Running");
    expect(statusLabel(view({ callId: "c1", name: "x", state: "stopped" }))).toBe("Stopped");
    expect(statusLabel(view({ callId: "c1", name: "x", state: "skipped", reason: "missing-request" }))).toBe("Request missing");
  });
});

describe("callView: pages", () => {
  const response = { status: 200, statusText: "OK", headers: [], body: "{}", sizeBytes: 2, durationMs: 5 };
  it("carries the page count of a paginated call into its status", () => {
    const v = callView({ result: { callId: "a", name: "A", state: "done", status: 200, durationMs: 90, response, pageRun: { pages: 4 } }, sending: false, lookingUp: false });
    expect(v).toEqual({ kind: "ok", status: 200, ms: 90, pages: 4 });
    expect(statusLabel(v)).toBe("200 · 4 pages · 90 ms");
    expect(callView({ result: { callId: "a", name: "A", state: "done", status: 200, response }, sending: false, lookingUp: false })).not.toHaveProperty("pages");
  });
});

describe("block views", () => {
  const body = { name: "Ada", balance: 40, active: true, account: { id: "A-77" }, status: "suspended", items: [{ n: "INV-1", amt: 40 }, { n: "INV-2", amt: 5.5 }] };
  const result = done("c1", body);

  it("fields: label and formatted value per field", () => {
    const b = block("fields", { fields: [{ path: "$.name", label: "Name", format: "text" }, { path: "$.active", label: "Active", format: "yes-no" }, { path: "$.missing", label: "Gone", format: "text" }] });
    expect(fieldRows(b, call, result)).toEqual([
      { label: "Name", value: "Ada" },
      { label: "Active", value: "Yes" },
      { label: "Gone", value: "—", empty: { kind: "path-missing", step: "missing", at: "$" } },
    ]);
  });

  it("table: one row per list item, columns from the picked fields", () => {
    const b = block("table", { fields: [{ path: "$.n", label: "Invoice", format: "text" }, { path: "$.amt", label: "Amount", format: "money" }] });
    const t = tableView(b, call, result);
    expect(t.columns).toEqual(["Invoice", "Amount"]);
    expect(t.rows.map((r) => r[0])).toEqual(["INV-1", "INV-2"]);
    expect(t.rows[1][1]).toMatch(/5[.,]50$/);
    expect(t.pickedIndex).toBeNull();
  });

  it("table: reads a response that is the list, and a pick-a-row list path", () => {
    const b = block("table", { fields: [{ path: "$.id", label: "Id", format: "text" }] });
    expect(tableView(b, call, done("c1", [{ id: 1 }, { id: 2 }, { id: 3 }])).rows).toHaveLength(3);
    const pick: ToolCall = { ...call, pickRow: { listPath: "$.devices", labelPath: "" } };
    const r = done("c1", { devices: [{ id: "a" }, { id: "b" }] }, 200, { picked: { index: 1 } });
    const t = tableView(b, pick, r);
    expect(t.rows).toEqual([["a"], ["b"]]);
    expect(t.pickedIndex).toBe(1);
  });

  it("fields read the picked row of a pick-a-row call", () => {
    const pick: ToolCall = { ...call, pickRow: { listPath: "$.devices", labelPath: "" } };
    const r = done("c1", { devices: [{ id: "a" }, { id: "b" }] }, 200, { picked: { index: 1 } });
    expect(fieldRows(block("fields", { fields: [{ path: "$.id", label: "Id", format: "text" }] }), pick, r)[0].value).toBe("b");
  });

  it("number: the big value and its unit", () => {
    const b = block("number", { fields: [{ path: "$.balance", label: "Balance", format: "money" }], text: " USD " });
    const n = numberView(b, call, result);
    expect(n.value).toMatch(/40[.,]00$/);
    expect(n.unit).toBe("USD");
    expect(numberView(block("number"), call, result).value).toBe("—");
  });

  it("status: maps the value to a colour, ignoring case, and defaults to grey", () => {
    const b = block("status", { fields: [{ path: "$.status", label: "S", format: "text" }], text: "Active = green\nsuspended = red\nbogus = purple" });
    expect(statusBadgeView(b, call, result)).toEqual({ text: "suspended", colour: "red" });
    expect(statusBadgeView(b, call, done("c1", { status: "ACTIVE" }))).toEqual({ text: "ACTIVE", colour: "green" });
    expect(statusBadgeView(b, call, done("c1", { status: "other" })).colour).toBe("grey");
    expect(parseColourMap("a = blue\nnonsense\n= red")).toEqual({ a: "blue" });
  });

  it("json: the whole response pretty-printed, or one path", () => {
    expect(jsonText(block("json"), call, result)).toBe(JSON.stringify(body, null, 2));
    expect(jsonText(block("json", { fields: [{ path: "$.account", label: "", format: "text" }] }), call, result)).toBe(JSON.stringify({ id: "A-77" }, null, 2));
    expect(jsonText(block("json", { fields: [{ path: "$.nope", label: "", format: "text" }] }), call, result)).toBe("");
  });
});

describe("the whole lookup", () => {
  const tool = newTool("Sub");
  tool.calls = [{ ...call }, { ...newCall("r2", "Account"), id: "c2" }, { ...newCall("r3", "Suspend", "POST"), id: "c3" }];

  it("counts done and running calls, leaving write calls out", () => {
    expect(progressCounts(tool, { c1: done("c1", {}) }, ["c2"])).toEqual({ done: 1, running: 1, total: 2 });
    expect(progressCounts(tool, {}, [])).toEqual({ done: 0, running: 0, total: 2 });
  });

  it("copies everything as text", () => {
    const findRequest = (id: string) => (id === "r1" ? { ...newRequest(), url: "https://x.test/subscribers/{{id}}" } : null);
    const text = lookupAsText(tool, { c1: done("c1", { a: 1 }), c2: { callId: "c2", name: "Account", state: "skipped", message: "Needs accountId from Subscriber" } }, findRequest);
    expect(text).toContain("Sub");
    expect(text).toContain("Subscriber (GET /subscribers/{{id}}) · 200 · 120 ms");
    expect(text).toContain('"a": 1');
    expect(text).toContain("Account · Skipped\nNeeds accountId from Subscriber");
  });

  it("summarises inputs and names the environment variables the tool still needs", () => {
    expect(inputsSummary({ a: "1", b: "", c: "x" })).toBe("a: 1 · c: x");
    const t = newTool("T");
    t.calls = [{ ...newCall("r1", "A"), id: "a", mappings: { id: { input: "id" } } }];
    const find = () => ({ ...newRequest(), url: "{{baseUrl}}/s/{{id}}" });
    expect(environmentNames(t, find)).toEqual(["baseUrl"]);
  });
});

describe("runsOnEnter", () => {
  it("runs on a plain Enter", () => {
    expect(runsOnEnter({ key: "Enter" })).toBe(true);
  });
  it("does not run on other keys, with Shift or Alt, or while composing text", () => {
    expect(runsOnEnter({ key: "a" })).toBe(false);
    expect(runsOnEnter({ key: "Enter", shiftKey: true })).toBe(false);
    expect(runsOnEnter({ key: "Enter", altKey: true })).toBe(false);
    expect(runsOnEnter({ key: "Enter", isComposing: true })).toBe(false);
  });
});

describe("rowDetail", () => {
  it("lists the fields not already in a column, and arrays as small tables", () => {
    const d = rowDetail({ model: "A", colour: "red", n: 3, ok: null, features: [{ name: "5G", on: true }, { name: "NFC" }], tags: ["x", "y"], meta: { a: 1 } }, ["$.model"], { features: "Features" });
    expect(d.pairs).toEqual([
      { label: "colour", value: "red" },
      { label: "n", value: "3" },
      { label: "ok", value: "—" },
      { label: "meta", value: '{"a":1}' },
    ]);
    expect(d.tables[0]).toEqual({ name: "Features", columns: ["name", "on"], rows: [["5G", "true"], ["NFC", "—"]], more: 0 });
    expect(d.tables[1]).toMatchObject({ name: "tags", columns: ["Value"], rows: [["x"], ["y"]] });
  });

  it("cuts long inner lists", () => {
    const d = rowDetail({ items: Array.from({ length: 25 }, (_, i) => ({ id: i })) }, []);
    expect(d.tables[0].rows).toHaveLength(20);
    expect(d.tables[0].more).toBe(5);
  });
});

describe("callView with GraphQL errors", () => {
  it("is an http-error with the messages even for a 200", () => {
    const v = callView({ result: done("c1", {}, 200, { graphqlErrors: ["Nope"] }), sending: false, lookingUp: false });
    expect(v).toMatchObject({ kind: "http-error", status: 200, graphqlErrors: ["Nope"] });
    expect(statusLabel(v)).toBe("GraphQL errors · 120 ms");
  });
});

describe("a table with hidden columns", () => {
  const cols = [
    { path: "$.name", label: "Name", format: "text" as const },
    { path: "$.amt", label: "Amount", format: "money" as const, hidden: true as const },
    { path: "$.when", label: "When", format: "date" as const },
  ];
  const r = done("c1", [
    { name: "a", amt: "1200", when: "2024-03-05" },
    { name: "b", amt: 5, when: "2024-01-02" },
  ]);

  it("leaves out the hidden column, in its place in the order", () => {
    const t = tableView(block("table", { fields: cols }), call, r);
    expect(t.columns).toEqual(["Name", "When"]);
    expect(t.rows.every((row) => row.length === 2)).toBe(true);
  });

  it("shows every column when all are hidden, so a table never has none", () => {
    const allHidden = cols.map((c) => ({ ...c, hidden: true as const }));
    expect(visibleColumns(block("table", { fields: allHidden }))).toHaveLength(3);
    expect(tableView(block("table", { fields: allHidden }), call, r).columns).toEqual(["Name", "Amount", "When"]);
  });

  it("follows the order of the fields", () => {
    const t = tableView(block("table", { fields: [cols[2], cols[0]] }), call, r);
    expect(t.columns).toEqual(["When", "Name"]);
    expect(t.rows[0][1]).toBe("a");
  });

  it("gives an expanded row the value of a hidden column", () => {
    const t = tableView(block("table", { fields: cols, expandable: true }), call, r);
    expect(t.details?.[0].pairs.map((p) => p.label)).toEqual(["amt"]);
  });

  it("asked for lazily, gives the same details row by row and no list of them", () => {
    const b = block("table", { fields: cols, expandable: true });
    const eager = tableView(b, call, r);
    const lazy = tableView(b, call, r, undefined, undefined, { lazyDetails: true });
    expect(lazy.details).toBeUndefined();
    expect({ ...lazy, lazyDetails: undefined }).toEqual({ ...eager, details: undefined });
    eager.details!.forEach((d, i) => {
      expect(lazy.lazyDetails!.get(i)).toEqual(d);
      expect(lazy.lazyDetails!.has(i)).toBe(d.pairs.length + d.tables.length > 0);
    });
  });

  it("gives sort keys for the visible columns only, from the values and not the shown text", () => {
    const b = block("table", { fields: cols });
    const keys = tableSortKeys(b, call, r);
    expect(keys).toEqual([
      ["a", new Date(2024, 2, 5).getTime()],
      ["b", new Date(2024, 0, 2).getTime()],
    ]);
    expect(keys[0]).toHaveLength(tableView(b, call, r).columns.length);
    const money = tableSortKeys(block("table", { fields: [cols[1]].map((c) => ({ ...c, hidden: undefined })) }), call, r);
    expect(money).toEqual([[1200], [5]]);
  });
});

describe("formatFieldValue: percent, bytes, duration, time ago and link", () => {
  const now = Date.UTC(2026, 11, 14, 12, 0, 0);

  it("formats a number or numeric text, and shows anything else as it is", () => {
    expect(formatFieldValue(0.42, "percent")).toBe("42%");
    expect(formatFieldValue("42", "percent")).toBe("42%");
    expect(formatFieldValue(1536, "bytes")).toBe("1.5 KB");
    expect(formatFieldValue(1234, "duration")).toBe("1.2 s");
    expect(formatFieldValue("n/a", "percent")).toBe("n/a");
    expect(formatFieldValue("n/a", "bytes")).toBe("n/a");
    expect(formatFieldValue(true, "duration")).toBe("true");
  });

  it("shows a dash for nothing, whatever the format", () => {
    for (const f of ["percent", "bytes", "duration", "relative", "link"] as const) {
      expect(formatFieldValue(undefined, f)).toBe(NO_VALUE);
      expect(formatFieldValue(null, f)).toBe(NO_VALUE);
      expect(formatFieldValue("", f)).toBe(NO_VALUE);
    }
  });

  it("counts a date from the moment it is given", () => {
    expect(formatFieldValue("2026-12-14T09:00:00Z", "relative", now)).toBe("3 h ago");
    expect(formatFieldValue(new Date(now + 2 * 86_400_000).toISOString(), "relative", now)).toBe("in 2 days");
    expect(formatFieldValue(Math.floor(now / 1000) - 600, "relative", now)).toBe("10 min ago");
    expect(formatFieldValue("last week", "relative", now)).toBe("last week");
  });

  it("shows a link as its address", () => {
    expect(formatFieldValue("https://example.com/x", "link")).toBe("https://example.com/x");
    expect(formatFieldValue("javascript:alert(1)", "link")).toBe("javascript:alert(1)");
  });

  it("sorts time ago by the moment, not the words", () => {
    expect(sortKey("2026-12-14T09:00:00Z", "relative")).toBe(Date.parse("2026-12-14T09:00:00Z"));
  });
});

describe("colour rules and links in block content", () => {
  const rules = [{ when: { op: "gt" as const, value: "90" }, tone: "critical" as const }, { when: { op: "gt" as const, value: "70" }, tone: "warning" as const }, { when: { op: "lte" as const, value: "70" }, tone: "good" as const }];

  it("a Fields value takes the tone of the first matching rule, from the raw value", () => {
    const b = block("fields", { fields: [{ path: "$.cpu", label: "CPU", format: "percent", rules }, { path: "$.plain", label: "Plain", format: "text" }] });
    const [cpu, plain] = fieldRows(b, call, done("c1", { cpu: 95, plain: 95 }));
    expect(cpu).toMatchObject({ value: "95%", mark: { tone: "critical" } });
    expect(plain).not.toHaveProperty("mark");
    expect(fieldRows(b, call, done("c1", { cpu: 0.5 }))[0].mark).toEqual({ tone: "good" });
    expect(fieldRows(b, call, done("c1", { cpu: 80 }))[0].mark).toEqual({ tone: "warning" });
  });

  it("a value no rule matches has no mark", () => {
    const b = block("fields", { fields: [{ path: "$.n", label: "N", format: "number", rules: [{ when: { op: "gt", value: "10" }, tone: "critical" }] }] });
    expect(fieldRows(b, call, done("c1", { n: 3 }))[0]).not.toHaveProperty("mark");
  });

  it("a null value can match an empty rule, and still shows a dash", () => {
    const b = block("fields", { fields: [{ path: "$.n", label: "N", format: "text", rules: [{ when: { op: "empty" }, tone: "muted" }] }] });
    expect(fieldRows(b, call, done("c1", { n: null }))[0]).toMatchObject({ value: "—", mark: { tone: "muted" } });
  });

  it("a value that is not in the response gets no tone, only its reason", () => {
    const b = block("fields", { fields: [{ path: "$.gone", label: "Gone", format: "text", rules: [{ when: { op: "empty" }, tone: "muted" }] }] });
    const [row] = fieldRows(b, call, done("c1", { other: 1 }));
    expect(row.empty).toBeDefined();
    expect(row).not.toHaveProperty("mark");
  });

  it("a link value carries its address, and only an http or https one", () => {
    const b = block("fields", { fields: [{ path: "$.a", label: "A", format: "link" }, { path: "$.b", label: "B", format: "link" }, { path: "$.c", label: "C", format: "text" }] });
    const [a, bad, text] = fieldRows(b, call, done("c1", { a: "https://example.com/x", b: "javascript:alert(1)", c: "https://example.com" }));
    expect(a).toMatchObject({ value: "https://example.com/x", mark: { href: "https://example.com/x" } });
    expect(bad).toMatchObject({ value: "javascript:alert(1)" });
    expect(bad).not.toHaveProperty("mark");
    expect(text).not.toHaveProperty("mark");
  });

  it("a Table marks the cells it colours and leaves the rest null, and has no marks at all without rules", () => {
    const fields = [{ path: "$.name", label: "Name", format: "text" as const }, { path: "$.used", label: "Used", format: "percent" as const, rules }];
    const r = done("c1", [{ name: "a", used: 95 }, { name: "b", used: 50 }]);
    const t = tableView(block("table", { fields }), call, r);
    expect(t.rows).toEqual([["a", "95%"], ["b", "50%"]]);
    expect(t.marks).toEqual([[null, { tone: "critical" }], [null, { tone: "good" }]]);
    expect(tableView(block("table", { fields: fields.map(({ rules: _r, ...f }) => f) }), call, r)).not.toHaveProperty("marks");
  });

  it("a Table cell from a per-item call is marked too, and a failed one is not", () => {
    const each = (index: number, body: unknown, status = 200) => ({ index, state: "done" as const, status, response: { status, statusText: "", headers: [], body: JSON.stringify(body), sizeBytes: 1, durationMs: 1 } });
    const list = { id: "l", name: "Devices", path: "$.d", labelPath: "", choose: { kind: "none" as const } };
    const src = { ...call, lists: [list] };
    const b = block("table", { listId: "l", fields: [{ path: "$.id", label: "Id", format: "text" }, { path: "$.score", label: "Score", format: "number", callId: "c2", rules }] });
    const results = { c1: done("c1", { d: [{ id: 1 }, { id: 2 }] }), c2: { ...done("c2", {}), each: [each(0, { score: 99 }), each(1, {}, 500)] } };
    const t = tableView(b, src, results.c1, undefined, results);
    expect(t.rows[0][1]).toBe("99");
    expect(t.marks?.[0]).toEqual([null, { tone: "critical" }]);
    expect(t.marks?.[1]).toEqual([null, null]);
  });

  it("a Number takes a tone from its value", () => {
    const b = block("number", { fields: [{ path: "$.free", label: "Free", format: "bytes", rules: [{ when: { op: "lt", value: "1024" }, tone: "critical" }] }] });
    expect(numberView(b, call, done("c1", { free: 512 }))).toMatchObject({ value: "512 B", tone: "critical" });
    expect(numberView(b, call, done("c1", { free: 4096 }))).toMatchObject({ value: "4 KB" });
    expect(numberView(b, call, done("c1", { free: 4096 }))).not.toHaveProperty("tone");
  });
});

describe("rowHasDetail", () => {
  const items: unknown[] = [undefined, null, 0, "", false, "x", 7, [], [1, 2], {}, { name: "a" }, { name: "a", amt: 2 }, { $: 1 }, { name: "a", tags: [] }, { name: "a", lines: [{ sku: "s" }] }, { name: "a", nested: { deep: 1 } }];
  // For each set of columns, the positions in `items` that leave nothing to show.
  it.each([
    [[], [0, 9]],
    [["$.name"], [0, 9, 10]],
    [["name", "$.amt"], [0, 9, 10, 11]],
    [["$.lines[0].sku"], [0, 9]],
    [["$"], [0, 9]],
  ])("with columns %j says which items have something to show", (columns, without) => {
    expect(items.flatMap((item, i) => (rowHasDetail(item, columns) ? [] : [i]))).toEqual(without);
  });
});
