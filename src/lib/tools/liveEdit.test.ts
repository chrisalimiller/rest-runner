import { describe, expect, it } from "vitest";
import {
  addActionButton,
  addAnswerField,
  addBlockForNonJson,
  classifyAnswer,
  DEFAULT_VISIBLE_CHILDREN,
  missingFieldRefs,
  moveCall,
  replaceCallRequest,
  setTurnRedRule,
  turnRedRule,
  usedPathsByCall,
  visibleAnswerRows,
  type AnswerRow,
} from "./liveEdit";
import { sampleTool } from "./sample";
import { RULE_OPS, type CallResult, type FormatRule, type RuleOp, type ToolCall } from "./types";

function doneResult(callId: string, body: unknown, status = 200, contentType = "application/json"): CallResult {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    callId,
    name: callId,
    state: "done",
    status,
    durationMs: 12,
    response: {
      status,
      statusText: status === 200 ? "OK" : "Error",
      headers: [["content-type", contentType]],
      body: text,
      sizeBytes: text.length,
      durationMs: 12,
    },
  };
}

describe("call order & request replacement", () => {
  it("moves a call up and down within tool.calls without mutating", () => {
    const t = sampleTool();
    const first = t.calls[0].id;
    const second = t.calls[1].id;
    expect(moveCall(t, first, "up")).toBe(t);
    const down = moveCall(t, first, "down");
    expect(down.calls[0].id).toBe(second);
    expect(down.calls[1].id).toBe(first);
    const back = moveCall(down, first, "up");
    expect(back.calls[0].id).toBe(first);
  });

  it("replaces a call's missing requestId while preserving its name and mappings", () => {
    const t = sampleTool();
    const next = replaceCallRequest(t, "c-account", { id: "new-req", name: "Ignored", method: "GET" });
    const call = next.calls.find((c) => c.id === "c-account")!;
    expect(call.requestId).toBe("new-req");
    expect(call.name).toBe("Account");
    expect(call.mappings).toEqual(t.calls.find((c) => c.id === "c-account")!.mappings);
  });
});

describe("classifyAnswer", () => {
  const call: ToolCall = { id: "c1", name: "Sub", requestId: "r1", mappings: {}, write: false };

  it("identifies missing request, write call, running, not-run, failed, non-JSON and JSON", () => {
    expect(classifyAnswer(call, undefined, false, false)).toEqual({ kind: "missing-request" });
    expect(classifyAnswer({ ...call, write: true }, undefined, true, false)).toEqual({ kind: "write" });
    expect(classifyAnswer(call, undefined, true, true)).toEqual({ kind: "running" });
    expect(classifyAnswer(call, undefined, true, false)).toEqual({ kind: "not-run" });

    const net = classifyAnswer(call, { callId: "c1", name: "Sub", state: "network-error", error: "Connection refused" }, true, false);
    expect(net).toEqual({ kind: "failed", message: "Connection refused" });

    const http404 = classifyAnswer(call, doneResult("c1", { error: "nope" }, 404), true, false);
    expect(http404).toMatchObject({ kind: "failed", status: 404 });

    const txt = classifyAnswer(call, doneResult("c1", "<html>hello</html>", 200, "text/html"), true, false);
    expect(txt).toMatchObject({ kind: "non-json", media: "text" });

    const empty = classifyAnswer(call, doneResult("c1", "   ", 200, "application/json"), true, false);
    expect(empty).toMatchObject({ kind: "non-json", media: "empty" });

    const ok = classifyAnswer(call, doneResult("c1", { name: "Ada" }), true, false);
    expect(ok).toEqual({ kind: "json", value: { name: "Ada" }, status: 200 });
  });
});

describe("visibleAnswerRows", () => {
  it("lists top-level fields with masked previews and on-page marks, folding nested containers by default", () => {
    const data = {
      name: "Ada Lovelace",
      token: "secret-1234",
      account: { id: "A-77", region: "UK North" },
      invoices: [{ number: "INV-1", amount: 40 }],
    };
    const used = new Set(["$.name"]);
    const mask = (s: string) => s.replace("secret-1234", "••••••••");
    const { items } = visibleAnswerRows(data, used, new Set(), new Map(), "", mask);
    const rows = items.filter((r): r is AnswerRow => r.kind !== "more");
    expect(rows.map((r) => [r.key, r.kind, r.used, r.preview])).toEqual([
      ["name", "primitive", true, '"Ada Lovelace"'],
      ["token", "primitive", false, '"••••••••"'],
      ["account", "object", false, "{2 fields}"],
      ["invoices", "array", false, "[1 item]"],
    ]);

    // Expanding $.account reveals its children at depth 1.
    const expanded = visibleAnswerRows(data, used, new Set(["$.account"]), new Map(), "", mask).items.filter((r): r is AnswerRow => r.kind !== "more");
    expect(expanded.map((r) => [r.path, r.depth])).toEqual([
      ["$.name", 0],
      ["$.token", 0],
      ["$.account", 0],
      ["$.account.id", 1],
      ["$.account.region", 1],
      ["$.invoices", 0],
    ]);
  });

  it("filters nested fields by key or value", () => {
    const data = { user: { profile: { region: "UK North", city: "London" } } };
    const { items } = visibleAnswerRows(data, new Set(), new Set(), new Map(), "north");
    expect(items).toHaveLength(1);
    expect((items[0] as AnswerRow).path).toBe("$.user.profile.region");
  });

  it("handles a 1 MB JSON answer well under 300 ms via lazy folding and windowing", () => {
    const bigItems = Array.from({ length: 4000 }, (_, i) => ({
      id: `item-${i}`,
      name: `Subscriber record number ${i} with extra payload text for size`,
      region: "UK North",
      balance: i * 1.25,
      notes: "x".repeat(160),
    }));
    const raw = JSON.stringify({ meta: { total: 4000, region: "EU" }, items: bigItems });
    expect(raw.length).toBeGreaterThan(1_000_000);

    const t0 = performance.now();
    const parsed = classifyAnswer(
      { id: "c1", name: "Big", requestId: "r1", mappings: {}, write: false },
      doneResult("c1", raw),
      true,
      false,
    );
    expect(parsed.kind).toBe("json");
    const first = visibleAnswerRows((parsed as Extract<typeof parsed, { kind: "json" }>).value, new Set(), new Set(["$.items"]), new Map(), "");
    const elapsed = performance.now() - t0;

    expect(elapsed).toBeLessThan(200);
    // 2 top-level keys + 50 windowed items + 1 "more" row
    expect(first.items).toHaveLength(2 + DEFAULT_VISIBLE_CHILDREN + 1);
    expect(first.items[first.items.length - 1]).toEqual({
      kind: "more",
      parentPath: "$.items",
      depth: 1,
      remaining: 4000 - DEFAULT_VISIBLE_CHILDREN,
    });
  });
});

describe("adding fields, objects, lists and detecting missing fields", () => {
  const results: Record<string, CallResult> = {
    "c-subscriber": doneResult("c-subscriber", {
      id: "100234",
      name: "Ada Lovelace",
      joined: "2021-03-14",
      autoPay: true,
      account: { id: "A-77", planId: "P-5", region: "UK North" },
    }),
    "c-invoices": doneResult("c-invoices", {
      invoices: [
        { number: "INV-1", amount: 40, paid: true },
        { number: "INV-2", amount: 55, paid: false },
      ],
    }),
  };

  it("adds a primitive to the selected Fields block of the same call", () => {
    const t = sampleTool();
    const res = addAnswerField(t, { callId: "c-subscriber", path: "$.id", kind: "primitive" }, { selectedBlockId: "b-subscriber", results });
    expect(res.blockId).toBe("b-subscriber");
    const block = res.tool.blocks.find((b) => b.id === "b-subscriber")!;
    expect(block.fields.map((f) => f.path)).toContain("$.id");
  });

  it("creates a new block when no compatible block is selected or dropped onto a slot", () => {
    const t = sampleTool();
    const res = addAnswerField(
      t,
      { callId: "c-subscriber", path: "$.account.region", kind: "primitive" },
      { drop: { kind: "slot", target: { kind: "new-row", index: 0 } }, results },
    );
    const added = res.tool.blocks.find((b) => b.id === res.blockId)!;
    expect(added.type).toBe("fields");
    expect(added.fields[0].path).toBe("$.account.region");
    expect(added.row).toBe(0);
  });

  it("adds a nested object as a Fields block populated with its scalar children", () => {
    const t = sampleTool();
    const res = addAnswerField(t, { callId: "c-subscriber", path: "$.account", kind: "object" }, { results });
    const added = res.tool.blocks.find((b) => b.id === res.blockId)!;
    expect(added.type).toBe("fields");
    expect(added.title).toBe("Account");
    expect(added.fields.map((f) => f.path)).toEqual(["$.account.id", "$.account.planId", "$.account.region"]);
  });

  it("adds a list as a Table block and registers its list on the call", () => {
    const t = sampleTool();
    const res = addAnswerField(t, { callId: "c-invoices", path: "$.invoices", kind: "array" }, { results });
    const added = res.tool.blocks.find((b) => b.id === res.blockId)!;
    expect(added.type).toBe("table");
    expect(added.listId).toBeTruthy();
    expect(added.fields.map((f) => f.path)).toEqual(["$.number", "$.amount", "$.paid"]);
    const call = res.tool.calls.find((c) => c.id === "c-invoices")!;
    expect(call.lists?.some((l) => l.id === added.listId && l.path === "$.invoices")).toBe(true);
  });

  it("adds non-JSON blocks and Action buttons", () => {
    const t = sampleTool();
    const txt = addBlockForNonJson(t, "c-subscriber", "text");
    expect(txt.tool.blocks.find((b) => b.id === txt.blockId)?.type).toBe("text");
    const act = addActionButton(t);
    const actionBlock = act.tool.blocks.find((b) => b.id === act.blockId)!;
    expect(actionBlock.type).toBe("action");
    expect(actionBlock.callId).toBe("c-suspend");
  });

  it("tracks used paths and detects fields no longer in the current answer", () => {
    const t = sampleTool();
    const used = usedPathsByCall(t);
    expect(used.get("c-subscriber")?.has("$.name")).toBe(true);
    expect(used.get("c-subscriber")?.has("$.id")).toBe(false);

    const changedResults: Record<string, CallResult> = {
      "c-subscriber": doneResult("c-subscriber", { name: "Ada Lovelace", autoPay: true }),
    };
    const missing = missingFieldRefs(t, changedResults);
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({ blockId: "b-subscriber", callId: "c-subscriber", path: "$.joined" });
  });
});

describe("Turn red quick rule helper", () => {
  it("reads, updates and removes the critical rule without losing other rules", () => {
    const warn: FormatRule = { when: { op: "lt", value: "10" }, tone: "warning" };
    expect(turnRedRule([warn])).toEqual({ op: "", value: "" });

    const withRed = setTurnRedRule([warn], { op: "lt", value: "0" });
    expect(withRed).toEqual([{ tone: "critical", when: { op: "lt", value: "0" } }, warn]);
    expect(turnRedRule(withRed)).toEqual({ op: "lt", value: "0" });

    const updated = setTurnRedRule(withRed, { op: "gt", value: "100" });
    expect(updated).toEqual([{ tone: "critical", when: { op: "gt", value: "100" } }, warn]);

    const cleared = setTurnRedRule(updated, { op: "", value: "" });
    expect(cleared).toEqual([warn]);
  });
});

describe("Turn red shows a rule as it is", () => {
  const red = (op: RuleOp, value?: string): FormatRule => ({ tone: "critical", when: value === undefined ? { op } : { op, value } });
  const short: FormatRule[] = [
    red("lt", "5"),
    red("lte", "5"),
    red("gt", "5"),
    red("gte", "5"),
    red("eq", "paid"),
    red("ne", "paid"),
    red("contains", "fail"),
    red("empty"),
  ];

  it.each(short)("$when.op is read and written back unchanged", (rule) => {
    const state = turnRedRule([rule]);
    expect(state.op).toBe(rule.when.op);
    expect(setTurnRedRule([rule], state)).toEqual([rule]);
  });

  it.each(short.filter((r) => r.when.value !== undefined))("$when.op keeps its op when only the value changes", (rule) => {
    const next = setTurnRedRule([rule], { ...turnRedRule([rule]), value: "9" });
    expect(next).toEqual([red(rule.when.op, "9")]);
  });

  it("leaves a rule it has no words for alone", () => {
    const rule = red("not-empty");
    expect(turnRedRule([rule])).toEqual({ op: "other", value: "" });
    expect(setTurnRedRule([rule], turnRedRule([rule]))).toEqual([rule]);
  });

  it("has words or says so for every op", () => {
    for (const op of RULE_OPS) expect(turnRedRule([red(op, "1")]).op).toBe(op === "not-empty" ? "other" : op);
  });

  it("changes the first red rule only and keeps the second", () => {
    const warn: FormatRule = { tone: "warning", when: { op: "lt", value: "10" } };
    const rules = [warn, red("lte", "0"), red("gte", "100")];
    expect(setTurnRedRule(rules, { op: "lte", value: "1" })).toEqual([warn, red("lte", "1"), red("gte", "100")]);
    expect(setTurnRedRule(rules, { op: "", value: "" })).toEqual([warn, red("gte", "100")]);
  });
});
