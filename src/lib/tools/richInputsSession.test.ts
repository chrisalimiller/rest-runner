import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { newRequest } from "../defaults";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { RequestDef, SendOutcome } from "../types";
import { inputScope } from "./metrics";
import { ToolSession, type LookupDeps } from "./session";
import { newBlock, newCall, newTool } from "./tools";
import type { Tool, ToolInput } from "./types";

const defs = new Map<string, RequestDef>([
  ["rl", { ...newRequest(), id: "rl", name: "rl", url: "https://x/accounts" }],
  ["rd", { ...newRequest(), id: "rd", name: "rd", url: "https://x/acct/{{id}}?n={{days}}" }],
]);

function deps(extra: Partial<LookupDeps> = {}): { deps: LookupDeps; urls: string[] } {
  const urls: string[] = [];
  const send: SendFn = async (req) => {
    urls.push(req.url);
    const body = JSON.stringify(req.url.endsWith("/accounts") ? { accounts: [{ id: "A1", name: "Alpha" }, { id: "B2", name: "Beta" }] } : { ok: true });
    return { ok: true, request: req, sentAt: new Date().toISOString(), response: { status: 200, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: 1 } } satisfies SendOutcome;
  };
  return { deps: { findRequest: (id) => defs.get(id) ?? null, envVars: {}, send, scripts: inlineScriptRunner, save: async () => true, ...extra }, urls };
}

const days: ToolInput = { name: "days", label: "Days", kind: "number", max: 90, default: "7" };
const acct: ToolInput = { name: "acct", label: "Account", kind: "select-from-call", source: { callId: "list", listPath: "$.accounts", labelPath: "name", valuePath: "id" } };

function tool(): Tool {
  return {
    ...newTool("T"),
    inputs: [acct, days],
    calls: [{ ...newCall("rl", "List"), id: "list" }, { ...newCall("rd", "Detail"), id: "detail", mappings: { id: { input: "acct" }, days: { input: "days" } } }],
    blocks: [newBlock("fields", 0, { callId: "detail" })],
  };
}

describe("ToolSession with the new inputs", () => {
  it("a value that is not good stops the lookup with the reason, and nothing is sent", async () => {
    const s = new ToolSession("t");
    const d = deps();
    expect(await s.lookup(tool(), d.deps, { days: "lots" })).toBeNull();
    expect(s.getState().error).toBe("Look up can't start: Days needs a number.");
    expect(s.getState().running).toBe(false);
    expect(d.urls).toEqual([]);
  });

  it("saves the lookup with the choice it used, so history and the metric key follow the account", async () => {
    const s = new ToolSession("t");
    const d = deps();
    const t = tool();
    const record = await s.lookup(t, d.deps, {});
    expect(record!.inputs).toEqual({ acct: "A1", days: "7" });
    expect(d.urls).toContain("https://x/acct/A1?n=7");
    expect(Object.values(s.getState().stamps)[0].inputs).toEqual({ acct: "A1", days: "7" });
    const second = await s.lookup(t, d.deps, { acct: "B2" });
    expect(second!.inputs).toEqual({ acct: "B2", days: "7" });
    expect(inputScope(t, record!.inputs)).not.toBe(inputScope(t, second!.inputs));
  });

  it("a record's inputs are the ones scope hashes, however the lookup was started", async () => {
    const s = new ToolSession("t");
    const d = deps();
    const t = tool();
    const first = await s.lookup(t, d.deps, {});
    const again = await s.lookup(t, d.deps, { acct: "A1" });
    expect(inputScope(t, first!.inputs)).toBe(inputScope(t, again!.inputs));
  });

  it("a retry of one call reads the choice from the answers on screen", async () => {
    const s = new ToolSession("t");
    const d = deps();
    const t = tool();
    await s.lookup(t, d.deps, { acct: "B2" });
    s.setInput("acct", "B2");
    d.urls.length = 0;
    await s.retryCall(t, "detail", d.deps);
    expect(d.urls).toEqual(["https://x/acct/B2?n=7"]);
    expect(Object.values(s.getState().stamps).find((x) => x.inputs.acct === "B2")).toBeTruthy();
  });
});
