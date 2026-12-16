import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { newRequest } from "../defaults";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import { dependentCalls, effectiveInputs, inputChoices, lookupValues, runEachItem, runLookup, runLookupCall, runWriteCall, ToolNotRunnableError, valueResolver, type LookupContext } from "./engine";
import { callDependencies, orderCalls } from "./order";
import { inputScope } from "./metrics";
import { newCall, newTool, validateTool } from "./tools";
import type { CallResult, PlaceholderMapping, Tool, ToolCall, ToolInput } from "./types";

function server(reply: (req: PreparedRequest) => unknown) {
  const sent: PreparedRequest[] = [];
  const send: SendFn = async (req) => {
    sent.push(req);
    const body = JSON.stringify(reply(req));
    return { ok: true, request: req, sentAt: new Date().toISOString(), response: { status: 200, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: 1 } } satisfies SendOutcome;
  };
  return { send, urls: () => sent.map((s) => s.url) };
}

function finder(urls: Record<string, string>) {
  const defs = new Map<string, RequestDef>();
  for (const [id, url] of Object.entries(urls)) defs.set(id, { ...newRequest(), id, name: id, url });
  return (id: string) => defs.get(id) ?? null;
}

const call = (id: string, requestId: string, mappings: Record<string, PlaceholderMapping> = {}, extra: Partial<ToolCall> = {}): ToolCall => ({ ...newCall(requestId, id.toUpperCase()), id, mappings, ...extra });
const ctx = (find: LookupContext["findRequest"], send: SendFn): LookupContext => ({ findRequest: find, envVars: {}, send, scripts: inlineScriptRunner });
const result = (run: { results: CallResult[] }, id: string) => run.results.find((r) => r.callId === id)!;

const days: ToolInput = { name: "days", label: "Days", kind: "number", min: 1, max: 90, default: "7" };
const range: ToolInput = { name: "dates", label: "Dates", kind: "date-range" };
const dry: ToolInput = { name: "dry", label: "Dry run", kind: "toggle", onText: "yes", offText: "no" };
const accounts: ToolInput = { name: "acct", label: "Account", kind: "select-from-call", source: { callId: "list", listPath: "$.accounts", labelPath: "name", valuePath: "id" } };

describe("rich inputs in a lookup", () => {
  it("fills placeholders from a number, the two ends of a range, a switch and derived values", async () => {
    const find = finder({ r: "https://x/q?n={{days}}&a={{dates.from}}&b={{dates.to}}&dry={{dry}}&since={{since}}&label={{label}}" });
    const tool: Tool = {
      ...newTool("T"),
      inputs: [days, range, dry],
      derived: [
        { name: "since", expr: "daysAgo(days)" },
        { name: "label", expr: 'format(dates.to, "MMM yyyy")' },
      ],
      calls: [call("c", "r", { days: { input: "days" }, "dates.from": { input: "dates.from" }, "dates.to": { input: "dates.to" }, dry: { input: "dry" }, since: { input: "since" }, label: { input: "label" } })],
    };
    const s = server(() => ({}));
    const run = await runLookup(tool, { dates: "2026-03-01/2026-03-31", dry: "true", days: "30" }, ctx(find, s.send));
    const url = new URL(s.urls()[0]);
    expect(url.searchParams.get("n")).toBe("30");
    expect(url.searchParams.get("a")).toBe("2026-03-01");
    expect(url.searchParams.get("b")).toBe("2026-03-31");
    expect(url.searchParams.get("dry")).toBe("yes");
    expect(url.searchParams.get("since")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(url.searchParams.get("label")).toBe("Mar 2026");
    expect(result(run, "c").state).toBe("done");
    // What is saved with the lookup is what was typed or defaulted, not the worked-out values.
    expect(run.inputs).toEqual({ days: "30", dates: "2026-03-01/2026-03-31", dry: "true" });
  });

  it("uses the defaults of empty inputs", async () => {
    const find = finder({ r: "https://x/q?n={{days}}&dry={{dry}}" });
    const tool: Tool = { ...newTool("T"), inputs: [days, dry], calls: [call("c", "r", { days: { input: "days" }, dry: { input: "dry" } })] };
    const s = server(() => ({}));
    await runLookup(tool, {}, ctx(find, s.send));
    expect(s.urls()[0]).toBe("https://x/q?n=7&dry=no");
  });

  it("refuses to start when a value is not good, with the reason, and sends nothing", async () => {
    const find = finder({ r: "https://x/q?n={{days}}" });
    const tool: Tool = { ...newTool("T"), inputs: [days, range], calls: [call("c", "r", { days: { input: "days" } })] };
    const s = server(() => ({}));
    await expect(runLookup(tool, { days: "abc" }, ctx(find, s.send))).rejects.toThrow(new ToolNotRunnableError("Days needs a number."));
    await expect(runLookup(tool, { days: "500" }, ctx(find, s.send))).rejects.toThrow("Days must be 90 or less.");
    await expect(runLookup(tool, { dates: "2026-03-31/2026-03-01" }, ctx(find, s.send))).rejects.toThrow("the first date must not be after the second");
    expect(s.urls()).toEqual([]);
  });

  it("refuses to start when a derived value cannot be worked out, and names it", async () => {
    const find = finder({ r: "https://x/q" });
    const tool: Tool = { ...newTool("T"), inputs: [{ name: "n", label: "N", kind: "number" }], derived: [{ name: "since", expr: "daysAgo(n)" }], calls: [call("c", "r")] };
    await expect(runLookup(tool, {}, ctx(find, server(() => ({})).send))).rejects.toThrow(/^Derived value since: /);
  });

  it("a write call, a retry and a per-item retry skip with the reason instead of sending a bad value", async () => {
    const find = finder({ r: "https://x/q?n={{days}}" });
    const tool: Tool = { ...newTool("T"), inputs: [days], calls: [call("c", "r", { days: { input: "days" } }), call("w", "r", { days: { input: "days" } }, { write: true })] };
    const s = server(() => ({}));
    const w = await runWriteCall(tool, "w", { days: "x" }, ctx(find, s.send));
    expect(w).toMatchObject({ state: "skipped", reason: "invalid", message: "Days needs a number." });
    const r = await runLookupCall(tool, "c", { days: "x" }, ctx(find, s.send));
    expect(r).toMatchObject({ state: "skipped", reason: "invalid" });
    expect(s.urls()).toEqual([]);
    const ok = await runLookupCall(tool, "c", { days: "5" }, ctx(find, s.send));
    expect(ok.state).toBe("done");
    expect(s.urls()).toEqual(["https://x/q?n=5"]);
  });

  it("a write call reads the same derived values and range parts", async () => {
    const find = finder({ w: "https://x/w?from={{dates.from}}&since={{since}}" });
    const tool: Tool = { ...newTool("T"), inputs: [range], derived: [{ name: "since", expr: "startOfMonth(dates.from)" }], calls: [call("w", "w", { "dates.from": { input: "dates.from" }, since: { input: "since" } }, { write: true })] };
    const s = server(() => ({}));
    await runWriteCall(tool, "w", { dates: "2026-05-17/2026-06-01" }, ctx(find, s.send));
    expect(s.urls()).toEqual(["https://x/w?from=2026-05-17&since=2026-05-01"]);
  });

  it("per-item retries guard the same way", async () => {
    const tool: Tool = { ...newTool("T"), inputs: [days], calls: [call("c", "r", {}, { lists: [] })] };
    await expect(runEachItem(tool, "c", 0, { days: "x" }, ctx(finder({ r: "https://x" }), server(() => ({})).send))).rejects.toBeInstanceOf(ToolNotRunnableError);
  });
});

describe("an input filled from a call", () => {
  const find = finder({ list: "https://x/accounts", detail: "https://x/acct/{{id}}", other: "https://x/other" });
  const listBody = { accounts: [{ id: "A1", name: "Alpha" }, { id: "B2", name: "Beta" }] };
  const tool = (): Tool => ({ ...newTool("T"), inputs: [accounts], calls: [call("detail", "detail", { id: { input: "acct" } }), call("list", "list"), call("other", "other")] });

  it("runs the call that gives the choices first, and uses the first choice when none was picked", async () => {
    const s = server((req) => (req.url.endsWith("/accounts") ? listBody : {}));
    const run = await runLookup(tool(), {}, ctx(find, s.send));
    expect(s.urls().indexOf("https://x/accounts")).toBeLessThan(s.urls().indexOf("https://x/acct/A1"));
    expect(s.urls()).toContain("https://x/acct/A1");
    expect(result(run, "detail").state).toBe("done");
    // The saved lookup holds the choice that was used, so its history is the one of that account.
    expect(run.inputs).toEqual({ acct: "A1" });
  });

  it("uses the choice that was picked, while it is still offered", async () => {
    const s = server((req) => (req.url.endsWith("/accounts") ? listBody : {}));
    const run = await runLookup(tool(), { acct: "B2" }, ctx(find, s.send));
    expect(s.urls()).toContain("https://x/acct/B2");
    expect(run.inputs).toEqual({ acct: "B2" });
    const again = server((req) => (req.url.endsWith("/accounts") ? { accounts: [{ id: "C3", name: "Gamma" }] } : {}));
    const run2 = await runLookup(tool(), { acct: "B2" }, ctx(find, again.send));
    expect(again.urls()).toContain("https://x/acct/C3");
    expect(run2.inputs).toEqual({ acct: "C3" });
  });

  it("skips the calls that need it when the source call fails or has no choices", async () => {
    const empty = server(() => ({ accounts: [] }));
    const run = await runLookup(tool(), {}, ctx(find, empty.send));
    expect(result(run, "detail")).toMatchObject({ state: "skipped", reason: "needs-value", message: "Needs Account: LIST gave no choices" });
    expect(empty.urls()).toEqual(["https://x/accounts", "https://x/other"]);
    const failing: SendFn = async (req) => ({ ok: false, request: req, sentAt: "", error: "down", durationMs: 1 });
    const run2 = await runLookup(tool(), {}, ctx(find, failing));
    expect(result(run2, "detail")).toMatchObject({ state: "skipped", message: "Needs Account: LIST gave no choices" });
  });

  it("does not make the unrelated calls wait", () => {
    const t = tool();
    const byId = new Map(t.calls.map((c) => [c.id, c]));
    expect(callDependencies(t.calls[0], null, byId, t.inputs)).toEqual(["list"]);
    expect(callDependencies(t.calls[0], null, byId)).toEqual([]);
    expect(callDependencies(t.calls[2], null, byId, t.inputs)).toEqual([]);
    const order = orderCalls(t.calls, null as never, t.inputs);
    expect(order.ok && order.levels.map((l) => l.map((c) => c.id))).toEqual([["list", "other"], ["detail"]]);
    expect(dependentCalls(t, "list", find).map((c) => c.id)).toEqual(["detail"]);
  });

  it("is a loop when the call that reads the input is the call that gives its choices", () => {
    const t: Tool = { ...newTool("T"), inputs: [accounts], calls: [call("list", "list", { id: { input: "acct" } })] };
    const problems = validateTool(t, finder({ list: "https://x/accounts/{{id}}" }));
    expect(problems.find((p) => p.code === "cycle")?.level).toBe("error");
  });

  it("reads the choices from a finished call, and none before", () => {
    const t = tool();
    expect(inputChoices(accounts, {})).toBeNull();
    const done = { callId: "list", name: "L", state: "done", status: 200, response: { status: 200, statusText: "", headers: [], body: JSON.stringify(listBody), sizeBytes: 1, durationMs: 1 } } as CallResult;
    expect(inputChoices(accounts, { list: done })).toEqual([{ value: "A1", label: "Alpha" }, { value: "B2", label: "Beta" }]);
    expect(inputChoices(accounts, new Map([["list", done]]))).toHaveLength(2);
    expect(inputChoices(accounts, { list: { ...done, state: "network-error" } })).toBeNull();
    expect(inputChoices(days, { list: done })).toBeNull();
    expect(lookupValues(t, {}, { list: done })).toEqual({ acct: "A1" });
    expect(lookupValues(t, { acct: "B2" }, { list: done })).toEqual({ acct: "B2" });
    expect(effectiveInputs(t, {}, {})).toEqual({ acct: "" });
    expect(effectiveInputs(t, {}, { list: done })).toEqual({ acct: "A1" });
  });

  it("is a 'where' value too: a list rule that compares with the input waits for the source", () => {
    const t = tool();
    const rule: PlaceholderMapping = { call: { callId: "other", path: "x", list: { listId: "l", item: { kind: "where", field: "id", op: "eq", value: { input: "acct" } } } } };
    const c = call("x", "other", { v: rule });
    const byId = new Map([...t.calls, c].map((k) => [k.id, k]));
    expect(callDependencies(c, null, byId, t.inputs).sort()).toEqual(["list", "other"]);
  });

  it("a mapping with a fallback still waits, and a resolver sees the picked value", () => {
    const t = tool();
    const done = { callId: "list", name: "L", state: "done", response: { status: 200, statusText: "", headers: [], body: JSON.stringify(listBody), sizeBytes: 1, durationMs: 1 } } as CallResult;
    expect(valueResolver(t, {}, { list: done })({ input: "acct" })).toBe("A1");
    expect(valueResolver(t, {}, {})({ input: "acct", fixed: "F" })).toBe("F");
  });
});

describe("validateTool with the new inputs", () => {
  const find = finder({ r: "https://x" });

  it("flags a derived value that cannot work, and an input filled from a missing request", () => {
    const t: Tool = {
      ...newTool("T"),
      inputs: [range, { ...accounts, source: { ...accounts.source, callId: "" } }, { ...accounts, name: "acct2", source: { ...accounts.source, callId: "gone" } }],
      derived: [{ name: "x", expr: "nope + 1" }],
      calls: [call("c", "r")],
    };
    const messages = validateTool(t, find).filter((p) => p.level === "error").map((p) => p.message);
    expect(messages).toContain("Account: choose the request that gives its choices.");
    expect(messages).toContain("Account reads its choices from a request that was removed.");
    expect(messages).toContain("Derived value x: nope is not an input or an earlier derived value.");
  });

  it("accepts a mapping to a part of a range or to a derived value, and warns about the range itself", () => {
    const t: Tool = {
      ...newTool("T"),
      inputs: [range],
      derived: [{ name: "since", expr: "today()" }],
      calls: [call("c", "r", { a: { input: "dates.from" }, b: { input: "since" }, c: { input: "dates" }, d: { input: "ghost" } })],
    };
    const warnings = validateTool(t, find).filter((p) => p.code === "unknown-input").map((p) => p.message);
    expect(warnings).toEqual(["C: {{c}} uses dates, which holds two dates. Use dates.from or dates.to.", "C: {{d}} uses input ghost, which does not exist."]);
  });
});

describe("the history key (inputScope) with every kind", () => {
  const tool = (inputs: ToolInput[]): Tool => ({ ...newTool("T"), inputs });

  it("is stable for a range and a switch: the same values give the same key, different ones differ", () => {
    const t = tool([range, dry, days]);
    const a = inputScope(t, { dates: "2026-03-01/2026-03-31", dry: "true", days: "30" });
    expect(a).toBe(inputScope(t, { dates: "2026-03-01/2026-03-31", dry: "true", days: "30" }));
    expect(a).not.toBe(inputScope(t, { dates: "2026-03-01/2026-03-30", dry: "true", days: "30" }));
    expect(a).not.toBe(inputScope(t, { dates: "2026-03-01/2026-03-31", dry: "false", days: "30" }));
    expect(a).not.toBe(inputScope(t, { dates: "2026-03-01/2026-03-31", dry: "true", days: "31" }));
    expect(a).toMatch(/^[0-9a-z]+$/);
  });

  it("an empty field and its default are the same key", () => {
    const t = tool([days, dry]);
    expect(inputScope(t, {})).toBe(inputScope(t, { days: "7", dry: "false" }));
  });

  it("does not move with the derived values, which change with the day", () => {
    const plain = tool([days]);
    const withDerived: Tool = { ...plain, derived: [{ name: "since", expr: "daysAgo(days)" }] };
    expect(inputScope(withDerived, { days: "3" })).toBe(inputScope(plain, { days: "3" }));
  });

  it("an input filled from a call gives the key of the choice that was used", () => {
    const t = tool([accounts]);
    expect(inputScope(t, effectiveInputs(t, {}, {}))).toBe(inputScope(t, {}));
    const done = { callId: "list", name: "L", state: "done", response: { status: 200, statusText: "", headers: [], body: JSON.stringify({ accounts: [{ id: "A1", name: "A" }] }), sizeBytes: 1, durationMs: 1 } } as CallResult;
    expect(inputScope(t, effectiveInputs(t, {}, { list: done }))).toBe(inputScope(t, { acct: "A1" }));
    expect(inputScope(t, effectiveInputs(t, {}, { list: done }))).not.toBe(inputScope(t, {}));
  });

  it("a tool with only old kinds gets the key it always did", () => {
    // Pinned from before this change: two old-kind inputs, hashed as [[name, value]].
    const t = tool([{ name: "subscriberId", label: "S", kind: "text" }, { name: "region", label: "R", kind: "dropdown", options: ["EU"] }]);
    expect(inputScope(t, { subscriberId: "100", region: "EU" })).toBe("1torq4p22id");
  });
});
