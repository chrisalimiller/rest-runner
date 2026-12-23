import { describe, expect, it } from "vitest";
import { runBatch, type BatchItemResult, type SendFn } from "./batch";
import { newRequest } from "./defaults";
import { requestToCurl } from "./curl";
import { toCsvReport, toHtmlReport } from "./report";
import { combineScripts, hasScripts, scriptNotes, sendWithScripts } from "./requestScripts";
import { buildRun } from "./run";
import type { ScriptContext } from "./testing/sandbox";
import { inlineScriptRunner } from "./testing/scriptTestHelper";
import type { PreparedRequest, RequestDef, SendOutcome } from "./types";

function fakeServer(body = "{}", status = 200) {
  const sent: PreparedRequest[] = [];
  const send: SendFn = async (req) => {
    sent.push(req);
    return {
      ok: true,
      request: req,
      sentAt: new Date().toISOString(),
      response: { status, statusText: "", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 3 },
    } satisfies SendOutcome;
  };
  return { send, sent };
}

function req(extra: Partial<RequestDef>): RequestDef {
  return { ...newRequest(), url: "https://{{host}}/items", ...extra };
}

const base = { env: { host: "api.test" }, data: {}, vars: {}, iteration: 0, scripts: inlineScriptRunner };

describe("sendWithScripts", () => {
  it.each([
    ["URL", { url: "https://api.test/{{bad}}" }],
    ["headers", { headers: [{ id: "h", key: "{{bad}}", value: "plain", enabled: true }] }],
    ["headers", { headers: [{ id: "h", key: "X-Name", value: "{{bad}}", enabled: true }] }],
    ["text body", { method: "POST", bodyMode: "text", body: "{{bad}}" }],
    ["JSON body", { method: "POST", bodyMode: "json", body: '{"name":"{{bad}}"}' }],
    ["GraphQL body", { method: "POST", bodyMode: "graphql", body: '{ person(name: "{{bad}}") { id } }' }],
    ["GraphQL variables", { method: "POST", bodyMode: "graphql", body: "{ person { id } }", graphqlVariables: '{"name":"{{bad}}"}' }],
    ["auth", { auth: { type: "bearer", token: "{{bad}}" } }],
    ["auth", { auth: { type: "basic", username: "user", password: "{{bad}}" } }],
    ["auth", { auth: { type: "apikey", key: "{{bad}}", value: "key", addTo: "header" } }],
  ] satisfies [string, Partial<RequestDef>][] )("rejects invalid Unicode in %s before Send or cURL", async (part, fields) => {
    const server = fakeServer();
    const env = { ...base.env, bad: "synthetic-sensitive-value\ud800" };
    const def = req(fields);
    const result = await sendWithScripts({ ...base, env, def, send: server.send });
    expect(result).toMatchObject({ sent: false, outcome: { ok: false, kind: "invalid" } });
    expect(server.sent).toEqual([]);
    const outcome = result!.outcome;
    if (outcome.ok) throw new Error("Expected a preparation failure");
    expect(outcome.error).toContain(part);
    expect(outcome.error).not.toContain("synthetic-sensitive-value");
    for (const shell of ["bash", "cmd"] as const) {
      expect(requestToCurl(def, env, shell)).toMatchObject({ command: "", notes: [outcome.error] });
    }
  });

  it("records names inserted by a variable, even when the second name also has a value", async () => {
    const def = req({
      method: "POST", url: "{{base}}/people", bodyMode: "graphql",
      body: '# {{ignored}}\n{ person(name: "{{name}}") { id } }',
    });
    const env = { base: "https://api.test/{{tenant}}", tenant: "present", name: "{{person}}" };
    const result = await sendWithScripts({ ...base, env, def, send: fakeServer().send });
    expect(result?.outcome).toMatchObject({
      ok: true, request: { url: "https://api.test/{{tenant}}/people" }, unfilledPlaceholders: ["tenant", "person"],
    });
  });

  it("returns an invalid outcome before calling the sender when preparation fails", async () => {
    const server = fakeServer();
    const def = req({ method: "POST", bodyMode: "graphql", graphqlVariables: "[]" });
    const result = await sendWithScripts({ ...base, def, send: server.send });
    expect(result).toMatchObject({ sent: false, outcome: { ok: false, kind: "invalid", error: "GraphQL variables must be a JSON object." } });
    expect(server.sent).toEqual([]);
  });

  it("fails the send with a readable reason when the pre-request script or the sender rejects", async () => {
    const server = fakeServer();
    const rejected = async () => { throw new Error("synthetic-sensitive-value"); };
    const pre = await sendWithScripts({ ...base, def: req({ preScript: "pre" }), send: server.send, scripts: rejected });
    expect(pre).toMatchObject({ sent: false, scriptFailed: true, preScript: { error: "The script could not run." }, outcome: { ok: false } });
    expect(JSON.stringify(pre)).not.toContain("synthetic-sensitive-value");
    expect(server.sent).toEqual([]);
    const send = await sendWithScripts({ ...base, def: req({}), send: rejected });
    expect(send).toMatchObject({ sent: true, outcome: { ok: false, kind: "connection", error: "synthetic-sensitive-value" } });
  });

  it("keeps the response when the post-response script crashes", async () => {
    const result = await sendWithScripts({ ...base, def: req({ postScript: "post" }), send: fakeServer().send, scripts: async () => { throw new Error("x"); } });
    expect(result).toMatchObject({ sent: true, scriptFailed: true, outcome: { ok: true }, postScript: { error: "The script could not run." } });
  });

  it("keeps a response that arrived before Stop, and does not call the unfinished script a failure", async () => {
    const controller = new AbortController();
    const stopped = async (_code: string, ctx: ScriptContext) => {
      controller.abort();
      return { tests: [], logs: [], vars: ctx.vars, error: "Stopped before it finished", stopped: true as const, durationMs: 1 };
    };
    const result = await sendWithScripts({ ...base, def: req({ postScript: "post" }), send: fakeServer().send, scripts: stopped, signal: controller.signal });
    expect(result).toMatchObject({ sent: true, scriptFailed: false, outcome: { ok: true }, postScript: { stopped: true } });
    expect(scriptNotes(result!, true, true)).toEqual(["Stopped before the post-response script finished, so its checks and variables are missing. Not counted as a failure."]);
  });

  it("keeps a response when Stop is pressed as it arrives", async () => {
    const controller = new AbortController();
    const server = fakeServer();
    const send: typeof server.send = async (r, signal) => { const o = await server.send(r, signal); controller.abort(); return o; };
    expect(await sendWithScripts({ ...base, def: req({}), send, signal: controller.signal })).toMatchObject({ sent: true, outcome: { ok: true } });
  });

  it("keeps a time limit that ran out before Stop, but not a send that Stop cut off", async () => {
    for (const [kind, kept] of [["timeout", true], ["cancelled", false]] as const) {
      const controller = new AbortController();
      const send = async (request: PreparedRequest) => {
        controller.abort();
        return { ok: false as const, request, sentAt: "2026-01-01T00:00:00.000Z", kind, error: kind, durationMs: 1 };
      };
      const result = await sendWithScripts({ ...base, def: req({}), send, signal: controller.signal });
      expect(result?.outcome).toEqual(kept ? expect.objectContaining({ kind }) : undefined);
    }
  });

  it("returns null when Stop interrupts a script runner", async () => {
    const server = fakeServer();
    const controller = new AbortController();
    const scripts = async () => {
      controller.abort();
      throw new Error("stopped");
    };
    expect(await sendWithScripts({ ...base, def: req({ preScript: "pre" }), send: server.send, scripts, signal: controller.signal })).toBeNull();
    expect(server.sent).toEqual([]);
  });

  it("records the missing names at dispatch, including encoded fields and excluding ignored auth", async () => {
    const server = fakeServer();
    const def = req({
      params: [{ id: "q", key: "q", value: "{{filled}} {{missing}} {{missing}}", enabled: true }],
      headers: [{ id: "auth", key: "Authorization", value: "Custom", enabled: true }],
      auth: { type: "bearer", token: "{{ignored}}" },
      preScript: 'rr.vars.set("filled", "")',
      postScript: 'rr.vars.set("missing", "now available")',
    });
    const result = await sendWithScripts({ ...base, def, send: server.send });
    expect(result?.outcome).toMatchObject({ ok: true, unfilledPlaceholders: ["missing"] });
  });
  it("fills placeholders from variables the pre-request script sets", async () => {
    const server = fakeServer();
    const def = req({ url: "https://{{host}}/items/{{id}}", preScript: `rr.vars.set("id", "42"); console.log("pre ran")` });
    const r = await sendWithScripts({ ...base, def, send: server.send });
    expect(server.sent[0].url).toBe("https://api.test/items/42");
    expect(r?.sent).toBe(true);
    expect(r?.preScript?.logs).toEqual(["pre ran"]);
    expect(r?.vars).toEqual({ id: "42" });
    expect(r?.scriptFailed).toBe(false);
  });

  it("does not send when the pre-request script throws", async () => {
    const server = fakeServer();
    const def = req({ preScript: `throw new Error("nope")` });
    const r = await sendWithScripts({ ...base, def, send: server.send });
    expect(server.sent).toHaveLength(0);
    expect(r?.sent).toBe(false);
    expect(r?.outcome.ok).toBe(false);
    const o = r!.outcome;
    expect(o.ok ? "" : o.error).toMatch(/pre-request script failed.*nope/);
    expect(r?.scriptFailed).toBe(true);
  });

  it("gives the post-response script the response and keeps the variables it sets", async () => {
    const server = fakeServer('{"token":"abc"}');
    const def = req({
      postScript: `rr.vars.set("token", rr.response.json().token);
rr.test("is 200", () => rr.expect(rr.response.status).toBe(200));
rr.test("is 201", () => rr.expect(rr.response.status).toBe(201));`,
    });
    const r = await sendWithScripts({ ...base, def, vars: { keep: "1" }, send: server.send });
    expect(r?.vars).toEqual({ keep: "1", token: "abc" });
    expect(r?.postScript?.tests.map((t) => t.passed)).toEqual([true, false]);
    expect(r?.scriptFailed).toBe(true);
  });

  it("does not send when the pre-request script still uses pm.*", async () => {
    const server = fakeServer();
    const def = req({ preScript: `pm.environment.set("a", 1);` });
    const r = await sendWithScripts({ ...base, def, send: server.send });
    expect(server.sent).toHaveLength(0);
    expect(r?.sent).toBe(false);
    const o = r!.outcome;
    expect(o.ok ? "" : o.error).toMatch(/Not sent: the pre-request script failed \(This script still uses Postman pm\.\* calls/);
  });

  it("counts a post-response script that still uses pm.* as a failure", async () => {
    const server = fakeServer();
    const def = req({ postScript: `pm.test("a", () => {});` });
    const r = await sendWithScripts({ ...base, def, send: server.send });
    expect(r?.sent).toBe(true);
    expect(r?.postScript?.error).toMatch(/Postman pm\.\* calls/);
    expect(r?.scriptFailed).toBe(true);
  });

  it("behaves like a plain send when the request has no scripts", async () => {
    const server = fakeServer();
    const def = req({});
    expect(hasScripts(def)).toBe(false);
    const r = await sendWithScripts({ ...base, def, send: server.send });
    expect(r?.preScript).toBeUndefined();
    expect(r?.postScript).toBeUndefined();
    expect(server.sent[0].url).toBe("https://api.test/items");
  });
});

describe("sendWithScripts variable changes", () => {
  it("returns the pre-request changes followed by the post-response changes", async () => {
    const def = req({
      preScript: `rr.vars.set("same", "1"); rr.vars.unset("missing");`,
      postScript: `rr.vars.set("token", "abc"); rr.vars.unset("same");`,
    });
    const r = await sendWithScripts({ ...base, def, vars: { same: "1", keep: "k" }, send: fakeServer().send });
    expect(r?.changes).toEqual([
      { op: "set", name: "same", value: "1" },
      { op: "unset", name: "missing" },
      { op: "set", name: "token", value: "abc" },
      { op: "unset", name: "same" },
    ]);
    expect(r?.vars).toEqual({ keep: "k", token: "abc" });
  });

  it("returns the changes of a failed pre-request script", async () => {
    const def = req({ preScript: `rr.vars.set("a", "1"); throw new Error("nope")` });
    const r = await sendWithScripts({ ...base, def, send: fakeServer().send });
    expect(r?.sent).toBe(false);
    expect(r?.changes).toEqual([{ op: "set", name: "a", value: "1" }]);
  });

  it("leaves the change list out of the script output that history and runs keep", async () => {
    const def = req({ preScript: `rr.vars.set("a", "1")`, postScript: `rr.vars.set("b", "2")` });
    const r = await sendWithScripts({ ...base, def, send: fakeServer().send });
    expect(r?.preScript).not.toHaveProperty("changes");
    expect(r?.postScript).not.toHaveProperty("changes");
  });

  it("returns no changes for a request without scripts", async () => {
    const r = await sendWithScripts({ ...base, def: req({}), vars: { a: "1" }, send: fakeServer().send });
    expect(r?.changes).toEqual([]);
  });
});

describe("combineScripts", () => {
  it("runs both parts in their own blocks so names do not clash", () => {
    expect(combineScripts("", "b()")).toBe("b()");
    expect(combineScripts("a()", undefined)).toBe("a()");
    expect(combineScripts("a()", "", "c()")).toBe("{\na()\n}\n{\nc()\n}");
    const both = combineScripts("const x = 1;", "const x = 2;");
    expect(() => new Function(both)).not.toThrow();
  });
});

describe("batch runs with scripts", () => {
  const opts = { concurrency: 2, delayMs: 0, stopOnFailure: false, httpErrorsFail: true };

  it("runs the scripts once per row, each row with its own copy of the variables", async () => {
    const server = fakeServer();
    const def = req({
      url: "https://{{host}}/u/{{id}}?n={{n}}",
      preScript: `rr.vars.set("n", rr.data.id + "-" + rr.iteration); rr.vars.set("count", Number(rr.vars.get("count") || 0) + 1)`,
      postScript: `rr.test("ok", () => rr.expect(rr.data.id).not.toBe("2"))`,
    });
    const results: BatchItemResult[] = [];
    await runBatch(def, [{ id: "1" }, { id: "2" }, { id: "3" }], opts, server.send, (r) => results.push(r), new AbortController().signal, { host: "api.test" }, {
      runner: inlineScriptRunner,
      vars: { count: "10", id: "999" },
    });
    expect(server.sent.map((s) => s.url).sort()).toEqual(["https://api.test/u/1?n=1-0", "https://api.test/u/2?n=2-1", "https://api.test/u/3?n=3-2"]);
    const sorted = [...results].sort((a, b) => a.index - b.index);
    expect(sorted.map((r) => r.scriptVars?.count)).toEqual(["11", "11", "11"]);
    expect(sorted.map((r) => r.failed)).toEqual([false, true, false]);

    const run = buildRun({
      id: "r",
      request: def,
      csvName: "rows.csv",
      columns: ["id"],
      totalRows: 3,
      options: opts,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      end: "completed",
      results,
      missingPlaceholders: [],
    });
    expect(run.entries[1].notes.join(" ")).toMatch(/1 of 1 script tests failed: ok/);
    expect(run.log.some((l) => /scripts ran for each row/.test(l.message))).toBe(true);
    expect(run.log.some((l) => /failing tests on 1 row/.test(l.message))).toBe(true);
    const csv = toCsvReport(run);
    expect(csv.split("\r\n")[0]).toContain("script_tests,script_log");
    expect(csv).toContain("FAIL ok");
    expect(toHtmlReport(run)).toContain("Post-response script");
  });

  it("marks a row not sent when its pre-request script fails", async () => {
    const server = fakeServer();
    const def = req({ preScript: `if (rr.data.id === "2") throw new Error("bad row")` });
    const results: BatchItemResult[] = [];
    await runBatch(def, [{ id: "1" }, { id: "2" }], opts, server.send, (r) => results.push(r), new AbortController().signal, { host: "api.test" }, {
      runner: inlineScriptRunner,
    });
    expect(server.sent).toHaveLength(1);
    const bad = results.find((r) => r.index === 1)!;
    expect(bad.sent).toBe(false);
    expect(bad.failed).toBe(true);
    const run = buildRun({
      id: "r",
      request: def,
      csvName: "rows.csv",
      columns: ["id"],
      totalRows: 2,
      options: opts,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      end: "completed",
      results,
      missingPlaceholders: [],
    });
    expect(run.entries[1].notes).toEqual(["Pre-request script failed, so the request was not sent: bad row"]);
  });
});
