import { describe, expect, it } from "vitest";
import { newEnvironment, type Environment } from "../environments";
import { newRequest } from "../defaults";
import type { RequestDef, ResponseResult } from "../types";
import { renameBlock, updateField } from "./builder";
import { applyTopSuggestion, fillBlankTool, isBlankTool, toolFromRequest, viewStillShown } from "./fromRequest";
import { newBlock, newInput, newTool, validateTool } from "./tools";
import type { CallResult } from "./types";

const request = (patch: Partial<RequestDef> = {}): RequestDef => ({ ...newRequest(), id: "r1", name: "Get order", method: "GET", url: "{{baseUrl}}/orders/{{orderId}}", ...patch });

function env(vars: Record<string, string>, disabled: string[] = []): Environment {
  const e = newEnvironment("Dev");
  e.vars = Object.entries(vars).map(([key, value], i) => ({ id: `v${i}`, key, value, enabled: !disabled.includes(key) }));
  return e;
}

const found = (def: RequestDef) => (id: string) => (id === def.id ? def : null);

describe("toolFromRequest", () => {
  it("names the tool after the request and adds the request as its one call", () => {
    const made = toolFromRequest(request(), null);
    expect(made.tool.name).toBe("Get order");
    expect(made.tool.calls).toHaveLength(1);
    expect(made.tool.calls[0]).toMatchObject({ id: made.callId, name: "Get order", requestId: "r1", write: false });
    expect(made.tool.blocks).toEqual([]);
  });

  it("makes a text input of the same name for each placeholder no environment variable answers, mapped to it", () => {
    const made = toolFromRequest(request(), null);
    expect(made.inputs).toEqual(["baseUrl", "orderId"]);
    expect(made.tool.inputs).toEqual([
      { name: "baseUrl", label: "Base url", kind: "text" },
      { name: "orderId", label: "Order id", kind: "text" },
    ]);
    expect(made.tool.calls[0].mappings).toEqual({ baseUrl: { input: "baseUrl" }, orderId: { input: "orderId" } });
  });

  it("leaves a placeholder the environment answers as an environment value, and makes a tool that follows the app", () => {
    const dev = env({ baseUrl: "https://api.test" });
    const made = toolFromRequest(request(), dev);
    expect(made.inputs).toEqual(["orderId"]);
    expect(made.tool.calls[0].mappings).toEqual({ orderId: { input: "orderId" } });
    expect(made.tool.settings.environment).toEqual({ kind: "follow" });
  });

  it("counts a disabled variable, and a variable of another name, as not answering", () => {
    const dev = env({ baseUrl: "https://api.test", orderId: "7" }, ["orderId"]);
    expect(toolFromRequest(request(), dev).inputs).toEqual(["orderId"]);
    expect(toolFromRequest(request(), env({ other: "1" })).inputs).toEqual(["baseUrl", "orderId"]);
  });

  it("reads placeholders from headers, the query, the body and auth, once each", () => {
    const def = request({
      url: "https://x.test/a?x={{one}}",
      method: "POST",
      headers: [{ id: "h", key: "X-Trace", value: "{{two}}", enabled: true }],
      bodyMode: "json",
      body: '{"a":"{{three}}","again":"{{one}}"}',
      auth: { type: "bearer", token: "{{token}}" },
    });
    expect(toolFromRequest(def, null).inputs).toEqual(["one", "two", "three", "token"]);
  });

  it("humanizes the label of a camelCase, snake_case and kebab-case name", () => {
    const def = request({ url: "https://x.test/{{accountId}}/{{auto_pay}}/{{first-name}}" });
    expect(toolFromRequest(def, null).tool.inputs.map((i) => i.label)).toEqual(["Account id", "Auto pay", "First name"]);
  });

  it("needs no inputs, so the sample can run at once, when the environment answers everything", () => {
    const def = request({ url: "{{baseUrl}}/orders" });
    expect(toolFromRequest(def, null).runsAtOnce).toBe(false);
    const made = toolFromRequest(def, env({ baseUrl: "https://api.test" }));
    expect(made.inputs).toEqual([]);
    expect(made.runsAtOnce).toBe(true);
    expect(made.tool.calls[0].mappings).toEqual({});
  });

  it("makes a write request an Action button, which is never sent from Build, so its sample does not run at once", () => {
    const made = toolFromRequest(request({ method: "POST", url: "https://x.test/orders" }), null);
    expect(made.tool.calls[0].write).toBe(true);
    expect(made.tool.blocks).toHaveLength(1);
    expect(made.tool.blocks[0]).toMatchObject({ type: "action", callId: made.callId });
    expect(made.runsAtOnce).toBe(false);
  });

  it("keeps an example's id on the call when the request comes from an example", () => {
    expect(toolFromRequest(request({ name: "Get order – Example 1" }), null, "ex-9").tool.calls[0].requestId).toBe("ex-9");
  });

  it("is a tool with no problems, and a new one each time", () => {
    const def = request();
    const a = toolFromRequest(def, null);
    expect(validateTool(a.tool, found(def))).toEqual([]);
    const b = toolFromRequest(def, null);
    expect(b.tool.id).not.toBe(a.tool.id);
    expect(b.callId).not.toBe(a.callId);
  });

  it("falls back to a default name for an unnamed request", () => {
    expect(toolFromRequest(request({ name: "  " }), null).tool.name).toBe("New tool");
  });
});

describe("fillBlankTool", () => {
  it("puts the request into the open blank tool: same id, takes the request's name, keeps what it had", () => {
    const blank = { ...newTool(), description: "Mine", inputs: [newInput("region")], settings: { environment: { kind: "locked" as const, environmentId: "e1" }, runOnOpen: true, keepHistory: false } };
    const made = fillBlankTool(blank, toolFromRequest(request(), null));
    expect(made.tool.id).toBe(blank.id);
    expect(made.tool.name).toBe("Get order");
    expect(made.tool.description).toBe("Mine");
    expect(made.tool.settings).toEqual(blank.settings);
    expect(made.tool.inputs.map((i) => i.name)).toEqual(["baseUrl", "orderId", "region"]);
    expect(made.tool.calls).toHaveLength(1);
  });

  it("leaves a following tool following, with inputs for what the environment it was read against lacks", () => {
    const dev = env({ baseUrl: "https://api.test" });
    const made = fillBlankTool(newTool(), toolFromRequest(request(), dev));
    expect(made.tool.settings.environment).toEqual({ kind: "follow" });
    expect(made.inputs).toEqual(["orderId"]);
  });

  it("keeps a name the person already gave", () => {
    expect(fillBlankTool({ ...newTool("Orders lookup") }, toolFromRequest(request(), null)).tool.name).toBe("Orders lookup");
  });

  it("does not make the same input twice", () => {
    const blank = { ...newTool(), inputs: [newInput("orderId")] };
    const names = fillBlankTool(blank, toolFromRequest(request(), null)).tool.inputs.map((i) => i.name);
    expect(names.filter((n) => n === "orderId")).toHaveLength(1);
  });

  it("knows a blank tool: no calls and no blocks", () => {
    expect(isBlankTool(newTool())).toBe(true);
    expect(isBlankTool(toolFromRequest(request(), null).tool)).toBe(false);
  });
});

describe("applyTopSuggestion", () => {
  const response = (v: unknown): ResponseResult => ({ status: 200, statusText: "OK", headers: [["Content-Type", "application/json"]], body: JSON.stringify(v), sizeBytes: 10, durationMs: 5 });
  const done = (callId: string, v: unknown): CallResult => ({ callId, name: "Get order", state: "done", status: 200, response: response(v) });
  const made = toolFromRequest(request({ url: "https://x.test/orders" }), null);

  it("puts the best view that fits the answer on the page, connected to the call, and keeps the others to offer", () => {
    const applied = applyTopSuggestion(made.tool, made.callId, done(made.callId, { id: 1, name: "Ada", status: "open", total: 9.5 }))!;
    expect(applied.views[0].type).toBe("fields");
    expect(applied.views.length).toBeGreaterThan(1);
    const block = applied.tool.blocks.find((b) => b.id === applied.blockId)!;
    expect(block).toMatchObject({ type: "fields", callId: made.callId });
    expect(block.fields.map((f) => f.path)).toEqual(applied.views[0].fields.map((f) => f.path));
    expect(applied.tool.blocks).toHaveLength(1);
  });

  it("makes a table for a list of records", () => {
    const applied = applyTopSuggestion(made.tool, made.callId, done(made.callId, [{ id: 1, name: "a" }, { id: 2, name: "b" }]))!;
    expect(applied.tool.blocks[0]).toMatchObject({ type: "table", callId: made.callId });
  });

  it("does nothing without an answer, for a failed answer, when a block already shows the call, or for a call that is gone", () => {
    expect(applyTopSuggestion(made.tool, made.callId, undefined)).toBeNull();
    expect(applyTopSuggestion(made.tool, made.callId, { callId: made.callId, name: "x", state: "network-error", error: "no" })).toBeNull();
    const first = applyTopSuggestion(made.tool, made.callId, done(made.callId, { id: 1, name: "Ada" }))!;
    expect(applyTopSuggestion(first.tool, made.callId, done(made.callId, { id: 1, name: "Ada" }))).toBeNull();
    expect(applyTopSuggestion(made.tool, "nope", done("nope", { id: 1, name: "Ada" }))).toBeNull();
  });

  it("does not suggest for a write call", () => {
    const write = toolFromRequest(request({ method: "POST", url: "https://x.test/orders" }), null);
    const noBlocks = { ...write.tool, blocks: [] };
    expect(applyTopSuggestion(noBlocks, write.callId, done(write.callId, { id: 1, name: "Ada" }))).toBeNull();
  });

  it("stops offering a swap once the block was edited or deleted", () => {
    const applied = applyTopSuggestion(made.tool, made.callId, done(made.callId, { id: 1, name: "Ada" }))!;
    const block = applied.tool.blocks[0];
    expect(viewStillShown(block, applied.views[0])).toBe(true);
    expect(viewStillShown(renameBlock(block, "Mine"), applied.views[0])).toBe(false);
    expect(viewStillShown(updateField(block, 0, { label: "Number" }), applied.views[0])).toBe(false);
    expect(viewStillShown(undefined, applied.views[0])).toBe(false);
  });

  it("sees a chart that was edited as no longer the suggestion", () => {
    const chart = { kind: "line" as const, source: { kind: "list" as const, x: { path: "$.t", label: "T", format: "date" as const }, y: [{ path: "$.v", label: "V", format: "number" as const }] } };
    const view = { type: "chart" as const, title: "V by t", why: "", fields: [], list: { path: "$.data", size: 3 }, chart };
    const block = newBlock("chart", 0, { title: "V by t", chart });
    expect(viewStillShown(block, view as never)).toBe(true);
    expect(viewStillShown({ ...block, chart: { ...chart, kind: "bar" as const } }, view as never)).toBe(false);
    expect(viewStillShown({ ...block, chart: { ...chart, source: { ...chart.source, y: [] } } }, view as never)).toBe(false);
  });
});
